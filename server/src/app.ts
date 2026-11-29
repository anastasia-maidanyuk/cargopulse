import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { env } from './config/env.js';
import { query } from './db/pool.js';
import { HttpError } from './lib/http-error.js';
import { alertsRouter } from './modules/alerts/alerts.router.js';
import { authRouter } from './modules/auth/auth.router.js';
import { clientsRouter } from './modules/clients/clients.router.js';
import { dashboardRouter } from './modules/dashboard/dashboard.router.js';
import { documentsRouter } from './modules/documents/documents.router.js';
import { notificationsRouter } from './modules/notifications/notifications.router.js';
import { ordersRouter } from './modules/orders/orders.router.js';
import { outagesRouter } from './modules/outages/outages.router.js';
import { pointsRouter } from './modules/points/points.router.js';
import { proofsRouter } from './modules/proofs/proofs.router.js';
import { reportsRouter } from './modules/reports/reports.router.js';
import { routesRouter } from './modules/routes/routes.router.js';
import { telegramRouter } from './modules/telegram/telegram.router.js';
import { tripsRouter } from './modules/trips/trips.router.js';
import { usersRouter } from './modules/users/users.router.js';
import { vehiclesRouter } from './modules/vehicles/vehicles.router.js';

// PostgreSQL error codes that are caused by client input rather than server bugs
const PG_ERRORS: Record<string, { status: number; message: string }> = {
  '23505': { status: 409, message: 'Record with such value already exists' },
  '23503': { status: 409, message: 'Record is used by other data or references a missing record' },
  '23001': { status: 409, message: 'Record is used by other data' },
  '23514': { status: 400, message: 'Value violates a data constraint' },
  '22P02': { status: 400, message: 'Invalid value format' },
};

export function createApp() {
  const app = express();
  // Requests come through the Next.js proxy (same host or Docker network), so the client IP for
  // login rate limiting is taken from X-Forwarded-For set by that proxy
  app.set('trust proxy', 'loopback, uniquelocal');

  app.use(cors({ origin: env.CLIENT_URL, credentials: true }));
  app.use(express.json());
  app.use(cookieParser());

  app.get('/api/health', async (_req, res) => {
    await query('SELECT 1');
    res.json({ status: 'ok', db: 'up' });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/clients', clientsRouter);
  app.use('/api/points', pointsRouter);
  app.use('/api/vehicles', vehiclesRouter);
  app.use('/api/routes', routesRouter);
  app.use('/api/orders', ordersRouter);
  app.use('/api/trips', tripsRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/alerts', alertsRouter);
  app.use('/api/outages', outagesRouter);
  app.use('/api/telegram', telegramRouter);
  app.use('/api', documentsRouter);
  app.use('/api', proofsRouter);

  app.use((_req, res) => {
    res.status(404).json({ message: 'Not found' });
  });

  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof ZodError) {
      res.status(400).json({
        message: 'Validation failed',
        errors: err.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
      });
      return;
    }
    if (err instanceof HttpError) {
      res.status(err.status).json({ message: err.message });
      return;
    }
    if (err?.name === 'MulterError') {
      const message = err.code === 'LIMIT_FILE_SIZE' ? 'File is too large (max 10 MB)' : err.message;
      res.status(400).json({ message });
      return;
    }
    if (typeof err?.code === 'string' && PG_ERRORS[err.code]) {
      const { status, message } = PG_ERRORS[err.code];
      res.status(status).json({ message, constraint: err.constraint });
      return;
    }
    // Errors from express.json(), e.g. malformed JSON body
    if (typeof err?.status === 'number' && err.status >= 400 && err.status < 500) {
      res.status(err.status).json({ message: err.message });
      return;
    }
    console.error(err);
    res.status(500).json({ message: 'Internal server error' });
  };
  app.use(errorHandler);

  return app;
}
