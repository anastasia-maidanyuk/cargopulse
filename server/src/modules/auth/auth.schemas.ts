import { z } from 'zod';
import { passwordSchema } from '../../lib/validators.js';

export const loginSchema = z.object({
  email: z.email().trim().toLowerCase(),
  password: z.string().min(1).max(200),
});

const totpCode = z.string().trim().regex(/^\d{6}$/, 'Code must contain 6 digits');

export const codeSchema = z.object({ code: totpCode });

export const mfaVerifySchema = z.object({
  mfaToken: z.string().min(1),
  code: totpCode,
});

export const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: passwordSchema,
});

export type LoginInput = z.infer<typeof loginSchema>;

export const mfaTokenSchema = z.object({ mfaToken: z.string().min(1) });

export const passwordConfirmSchema = z.object({ password: z.string().min(1).max(200) });
