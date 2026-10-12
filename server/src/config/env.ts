import 'dotenv/config';
import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    PORT: z.coerce.number().default(4000),
    DATABASE_URL: z.url(),
    JWT_SECRET: z.string().min(32),
    CLIENT_URL: z.url().default('http://localhost:3000'),
    // Depot (warehouse) where every trip starts and ends; defaults to Kyiv centre
    DEPOT_LAT: z.coerce.number().min(-90).max(90).default(50.4501),
    DEPOT_LNG: z.coerce.number().min(-180).max(180).default(30.5234),
    DEPOT_ADDRESS: z.string().default('м. Київ, вул. Складська, 1'),
    // Carrier details printed on waybills and trip sheets
    COMPANY_NAME: z.string().default('ТОВ «КаргоПульс»'),
    COMPANY_EDRPOU: z.string().default('00000000'),
    COMPANY_ADDRESS: z.string().default('м. Київ'),
    // File storage: local folder or S3-compatible bucket
    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    STORAGE_DIR: z.string().default('storage'),
    S3_BUCKET: z.string().optional(),
    S3_REGION: z.string().default('us-east-1'),
    S3_ENDPOINT: z.url().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    // Gemini model used to check photos of signed waybills; without a key every photo goes to manual review
    GEMINI_API_KEY: z.string().optional(),
    GEMINI_MODEL: z.string().default('gemini-3.8-flash'),
    SEED_ADMIN_EMAIL: z.email().optional(),
    SEED_ADMIN_PASSWORD: z.string().min(8).optional(),
  })
  .refine((e) => e.STORAGE_DRIVER !== 's3' || (e.S3_BUCKET && e.S3_ACCESS_KEY_ID && e.S3_SECRET_ACCESS_KEY), {
    message: 'S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are required when STORAGE_DRIVER=s3',
  });

export const env = envSchema.parse(process.env);
