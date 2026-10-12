import bcrypt from 'bcrypt';
import { env } from '../config/env.js';
import { pool } from './pool.js';

async function seed() {
  const email = env.SEED_ADMIN_EMAIL;
  const password = env.SEED_ADMIN_PASSWORD;
  if (!email || !password) {
    throw new Error('Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD in .env');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const { rowCount } = await pool.query(
    `INSERT INTO users (email, password_hash, first_name, last_name, role)
     VALUES ($1, $2, 'Адміністратор', 'CargoPulse', 'admin')
     ON CONFLICT (email) DO NOTHING`,
    [email, passwordHash]
  );
  console.log(rowCount ? `Admin ${email} created` : `Admin ${email} already exists`);
}

seed()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
