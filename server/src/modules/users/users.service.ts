import bcrypt from 'bcrypt';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool.js';
import { badRequest, forbidden, notFound } from '../../lib/http-error.js';
import { dateString, kyivToday, pagedQuery, pageQuerySchema, sqlWhere, updateById } from '../../lib/sql.js';
import type { UserRole } from '../../lib/tokens.js';
import { passwordSchema, phoneSchema } from '../../lib/validators.js';

const driverProfileSchema = z.object({
  licenseNumber: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-ZА-ЯІЇЄ]{3}\d{6}$/, 'License number must look like AAA123456'),
  // A driver with an expired licence may not drive, so such a date is not accepted
  licenseExpiry: dateString.refine((d) => d >= kyivToday(), 'Driver license has expired'),
});

export const userCreateSchema = z
  .object({
    email: z.email().trim().toLowerCase(),
    phone: phoneSchema.nullish(),
    password: passwordSchema,
    firstName: z.string().trim().min(2).max(100),
    lastName: z.string().trim().min(2).max(100),
    role: z.enum(['manager', 'driver']),
    driver: driverProfileSchema.optional(),
  })
  .refine((u) => u.role !== 'driver' || u.driver, { message: 'Driver profile is required', path: ['driver'] });

export const userUpdateSchema = z.object({
  phone: phoneSchema.nullish(),
  firstName: z.string().trim().min(2).max(100).optional(),
  lastName: z.string().trim().min(2).max(100).optional(),
  isActive: z.boolean().optional(),
  password: passwordSchema.optional(),
  // Reset by a manager when the user lost the phone with the authenticator app
  twoFactorEnabled: z.literal(false).optional(),
  driver: driverProfileSchema.partial().optional(),
});

export const userListSchema = pageQuerySchema.extend({
  role: z.enum(['admin', 'manager', 'driver']).optional(),
  isActive: z.stringbool().optional(),
});

type Actor = { id: string; role: UserRole };

const SELECT = `u.id, u.email, u.phone, u.first_name AS "firstName", u.last_name AS "lastName",
  u.role, u.is_active AS "isActive", (u.totp_enabled OR u.email_2fa_enabled) AS "twoFactorEnabled", u.created_at AS "createdAt",
  dp.license_number AS "licenseNumber", dp.license_expiry AS "licenseExpiry",
  (SELECT COUNT(*)::int FROM trips t WHERE t.driver_id = u.id AND t.status = 'in_progress') > 0 AS "onTrip"`;
const FROM = 'users u LEFT JOIN driver_profiles dp ON dp.user_id = u.id';

/** Admin manages managers and drivers, manager manages drivers only. */
function assertCanManage(actor: Actor, targetRole: UserRole) {
  const allowed: Record<UserRole, UserRole[]> = { admin: ['manager', 'driver'], manager: ['driver'], driver: [] };
  if (!allowed[actor.role].includes(targetRole)) throw forbidden(`You can't manage users with role ${targetRole}`);
}

export async function listUsers(actor: Actor, q: z.infer<typeof userListSchema>) {
  const where = sqlWhere();
  if (actor.role === 'manager') where.and(`u.role = 'driver'`);
  if (q.role) where.and(`u.role = ${where.param(q.role)}`);
  if (q.isActive !== undefined) where.and(`u.is_active = ${where.param(q.isActive)}`);
  if (q.search) {
    const s = where.param(`%${q.search}%`);
    where.and(`(u.first_name ILIKE ${s} OR u.last_name ILIKE ${s} OR u.email ILIKE ${s} OR u.phone ILIKE ${s})`);
  }
  return pagedQuery({ select: SELECT, from: FROM, where, orderBy: 'u.last_name, u.first_name', page: q.page, pageSize: q.pageSize });
}

export async function getUser(id: number) {
  const [user] = await query<{ role: UserRole }>(`SELECT ${SELECT} FROM ${FROM} WHERE u.id = $1`, [id]);
  if (!user) throw notFound('User not found');
  return user;
}

export async function createUser(actor: Actor, data: z.infer<typeof userCreateSchema>) {
  assertCanManage(actor, data.role);
  const passwordHash = await bcrypt.hash(data.password, 12);
  const id = await withTransaction(async (db) => {
    const [{ id }] = await query<{ id: number }>(
      `INSERT INTO users (email, phone, password_hash, first_name, last_name, role)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [data.email, data.phone ?? null, passwordHash, data.firstName, data.lastName, data.role],
      db
    );
    if (data.role === 'driver' && data.driver) {
      await query(
        'INSERT INTO driver_profiles (user_id, license_number, license_expiry) VALUES ($1, $2, $3)',
        [id, data.driver.licenseNumber, data.driver.licenseExpiry],
        db
      );
    }
    return id;
  });
  return getUser(id);
}

export async function updateUser(actor: Actor, id: number, data: z.infer<typeof userUpdateSchema>) {
  const target = await getUser(id);
  if (String(id) === actor.id && data.isActive === false) throw badRequest("You can't deactivate yourself");
  if (String(id) !== actor.id) assertCanManage(actor, target.role);

  await withTransaction(async (db) => {
    const { driver, password, twoFactorEnabled, ...fields } = data;
    const userFields: Record<string, unknown> = { ...fields };
    if (password) userFields.passwordHash = await bcrypt.hash(password, 12);
    if (Object.values(userFields).some((v) => v !== undefined)) {
      await updateById(
        'users',
        id,
        { ...userFields, updatedAt: new Date() },
        {
          phone: 'phone',
          firstName: 'first_name',
          lastName: 'last_name',
          isActive: 'is_active',
          passwordHash: 'password_hash',
          updatedAt: 'updated_at',
        },
        db
      );
    }
    if (driver && target.role === 'driver') {
      await query(
        `UPDATE driver_profiles SET
           license_number = COALESCE($2, license_number),
           license_expiry = COALESCE($3, license_expiry)
         WHERE user_id = $1`,
        [id, driver.licenseNumber ?? null, driver.licenseExpiry ?? null],
        db
      );
    }
    if (twoFactorEnabled === false) {
      await query('UPDATE users SET totp_enabled = false, totp_secret = NULL, totp_last_step = NULL, email_2fa_enabled = false, updated_at = now() WHERE id = $1', [id], db);
    }
    // Deactivation or password change ends all sessions of the user
    if (data.isActive === false || password) await query('DELETE FROM sessions WHERE user_id = $1', [id], db);
  });
  return getUser(id);
}
