import 'dotenv/config';
import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    PORT: z.coerce.number().default(4000),
    DATABASE_URL: z.url(),
    JWT_SECRET: z.string().min(32),
    // Key for AES-256-GCM encryption of TOTP secrets (any string of 32+ characters, hashed to 256 bits)
    TOTP_ENCRYPTION_KEY: z.string().min(32),
    TOTP_ISSUER: z.string().default('CargoPulse'),
    // Outgoing mail (login codes). Without SMTP_HOST letters are saved to STORAGE_DIR/mail in development
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().default(587),
    SMTP_SECURE: z.stringbool().default(false),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    MAIL_FROM: z.string().default('CargoPulse <no-reply@cargopulse.local>'),
    // Or letters through the HTTP API of Brevo, for hosts that block SMTP ports (the free plan of Render);
    // the address in MAIL_FROM must be a verified sender in Brevo. Takes priority over SMTP when set
    BREVO_API_KEY: z.string().optional(),
    // Coordinates of delivery points from their address (OpenStreetMap Nominatim); "none" asks for them by hand
    GEOCODING_PROVIDER: z.enum(['nominatim', 'none']).default('nominatim'),
    GEOCODER_URL: z.url().default('https://nominatim.openstreetmap.org/search'),
    BREVO_API_URL: z.url().default('https://api.brevo.com/v3/smtp/email'),
    CLIENT_URL: z.url().default('http://localhost:3000'),
    // Depot (warehouse) where every trip starts and ends; defaults to Kyiv centre
    DEPOT_LAT: z.coerce.number().min(-90).max(90).default(50.4501),
    DEPOT_LNG: z.coerce.number().min(-180).max(180).default(30.5234),
    DEPOT_ADDRESS: z.string().default('м. Київ, вул. Складська, 1'),
    // Road distances and travel times: OSRM (public demo server by default, can be self-hosted) or straight lines
    ROUTING_PROVIDER: z.enum(['osrm', 'haversine']).default('osrm'),
    OSRM_URL: z.url().default('https://router.project-osrm.org'),
    // Unloading time at each stop, used for estimated arrival times
    SERVICE_MINUTES_PER_STOP: z.coerce.number().int().min(0).max(240).default(15),
    // Carrier details printed on waybills and trip sheets
    COMPANY_NAME: z.string().default('ТОВ «КаргоПульс»'),
    COMPANY_EDRPOU: z.string().default('00000000'),
    COMPANY_ADDRESS: z.string().default('м. Київ'),
    // File storage: local folder or S3-compatible bucket
    STORAGE_DRIVER: z.enum(['local', 's3', 'database']).default('local'),
    STORAGE_DIR: z.string().default('storage'),
    S3_BUCKET: z.string().optional(),
    S3_REGION: z.string().default('us-east-1'),
    S3_ENDPOINT: z.url().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    // Gemini model used to check photos of signed waybills; without a key every photo goes to manual review
    GEMINI_API_KEY: z.string().optional(),
    GEMINI_MODEL: z.string().default('gemini-3.5-flash'),
    // Used when the main model is overloaded or unavailable
    GEMINI_FALLBACK_MODEL: z.string().default('gemini-flash-latest'),
    // Air-raid alerts from alerts.in.ua; without a token alerts are switched on manually (demo mode)
    ALERTS_API_TOKEN: z.string().optional(),
    ALERTS_API_URL: z.url().default('https://api.alerts.in.ua/v1'),
    ALERTS_POLL_SECONDS: z.coerce.number().int().min(15).max(3600).default(30),
    // Region of the depot, so alerts there are also reported
    DEPOT_REGION: z.string().default('м. Київ'),
    // Telegram bot for drivers; without a token the bot is off
    TELEGRAM_BOT_TOKEN: z.string().optional(),
    TELEGRAM_BOT_USERNAME: z.string().optional(),
    TELEGRAM_API_URL: z.url().default('https://api.telegram.org'),
    SEED_ADMIN_EMAIL: z.email().optional(),
    SEED_ADMIN_PASSWORD: z.string().min(8).optional(),
  })
  .refine((e) => e.STORAGE_DRIVER !== 's3' || (e.S3_BUCKET && e.S3_ACCESS_KEY_ID && e.S3_SECRET_ACCESS_KEY), {
    message: 'S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are required when STORAGE_DRIVER=s3',
  });

export const env = envSchema.parse(process.env);
