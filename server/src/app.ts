import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { env } from './config/env.js';
import { query } from './db/pool.js';
import { HttpError } from './lib/http-error.js';
import { authRouter } from './modules/auth/auth.router.js';

export function createApp() {
  const app = express();

  app.use(cors({ origin: env.CLIENT_URL, credentials: true }));
  app.use(express.json());
  app.use(cookieParser());

  app.get('/api/health', async (_req, res) => {
    await query('SELECT 1');
    res.json({ status: 'ok', db: 'up' });
  });

  app.use('/api/auth', authRouter);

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
