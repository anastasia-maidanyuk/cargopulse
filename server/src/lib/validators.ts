import { z } from 'zod';

export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+380\d{9}$/, 'Phone must be in format +380XXXXXXXXX');

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(100)
  .regex(/[A-Za-zА-Яа-яІіЇїЄєҐґ]/, 'Password must contain a letter')
  .regex(/\d/, 'Password must contain a digit');

export const positiveNumber = z.coerce.number().positive();
