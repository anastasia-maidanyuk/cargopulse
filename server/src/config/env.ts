import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.url(),
  JWT_SECRET: z.string().min(32),
  CLIENT_URL: z.url().default('http://localhost:3000'),
  // Depot (warehouse) where every trip starts and ends; defaults to Kyiv centre
  DEPOT_LAT: z.coerce.number().min(-90).max(90).default(50.4501),
  DEPOT_LNG: z.coerce.number().min(-180).max(180).default(30.5234),
  SEED_ADMIN_EMAIL: z.email().optional(),
  SEED_ADMIN_PASSWORD: z.string().min(8).optional(),
});

export const env = envSchema.parse(process.env);
