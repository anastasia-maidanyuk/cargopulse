# CargoPulse

Information system for a logistics company with regular deliveries: orders, routes with stop-order optimisation,
automatic trips, waybills and trip sheets in PDF, waybill photo checks by a language model, live notifications,
reports, air-raid alerts and power outage schedules, two-factor authentication and a Telegram bot for drivers.

- `server` — API: Node.js 24, Express 5, PostgreSQL, TypeScript
- `web` — web app: Next.js 16, React, Mantine; it proxies `/api/*` to the API, so cookies stay first-party

## Local development

Requirements: Node.js 24 and PostgreSQL 16 or newer.

```bash
cd server
cp .env.example .env          # set DATABASE_URL, JWT_SECRET, TOTP_ENCRYPTION_KEY, SEED_ADMIN_*
npm install
npm run db:migrate
npm run db:seed               # creates the administrator from SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD
npm run db:demo               # optional: demo company with three months of history
npm run dev                   # API on http://localhost:4000

cd ../web
npm install
npm run dev                   # web app on http://localhost:3000
```

Checks:

```bash
cd server && npm run test:e2e        # end-to-end API scenario on a temporary database
cd server && npm run research:load   # response times on ~100 000 orders
cd web && npm run lint && npm run i18n:check
```

## Docker Compose

```bash
cp .env.docker.example .env.docker   # fill in the secrets
docker compose up -d --build         # http://localhost:3000
```

## Render

`render.yaml` describes the service and the database for the free plan.

1. In the Render dashboard choose **New → Blueprint** and connect this repository.
2. Fill in the values Render asks for: `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` (at least 8 characters), and,
   if needed, `BREVO_API_KEY` with `MAIL_FROM`, `GEMINI_API_KEY`, `ALERTS_API_TOKEN`, `TELEGRAM_BOT_TOKEN`,
   `TELEGRAM_BOT_USERNAME`. The free plan blocks SMTP ports, so two-factor codes are sent through the
   [Brevo](https://www.brevo.com) HTTP API (300 letters a day for free): create an API key in Brevo, verify the
   sender address, and set `MAIL_FROM` to `CargoPulse <that address>`.
3. Render builds the `app` stage of the Dockerfile: the API and the web app run in one container, migrations are
   applied and the administrator is created on start. The app is served at `https://<service>.onrender.com`.

Demo data can be loaded from a local machine into the Render database. Copy the **External Database URL** of
`cargopulse-db` and run (outside Render the database accepts only TLS connections, hence `sslmode=require`):

```bash
cd server
DATABASE_URL="<External Database URL>?sslmode=require" STORAGE_DRIVER=database npm run db:demo -- --reset
```

The demo users get the password from `DEMO_DRIVER_PASSWORD` in `server/.env`.

Limits of the free plan:

- the service sleeps after 15 minutes without requests; the first request then takes about a minute, and the
  Telegram bot and the alert feed work only while the service is awake;
- the free database expires 30 days after creation;
- there is no persistent disk, so files are stored in the database (`STORAGE_DRIVER=database`);
- a Telegram bot token receives updates in one place only: use a separate bot for the deployed app;
- routes use the public OSRM demo server, which is meant for light use.
