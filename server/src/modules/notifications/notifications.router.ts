import { Router } from 'express';
import { parseId } from '../../lib/sql.js';
import { authenticate } from '../../middleware/auth.js';
import * as service from './notifications.service.js';

export const notificationsRouter = Router();
notificationsRouter.use(authenticate);

notificationsRouter.get('/', async (req, res) => {
  res.json(await service.listNotifications(req.user!.id));
});

notificationsRouter.get('/stream', (req, res) => {
  service.subscribe(req.user!.id, res);
});

notificationsRouter.patch('/read-all', async (req, res) => {
  await service.markAllRead(req.user!.id);
  res.status(204).end();
});

notificationsRouter.patch('/:id/read', async (req, res) => {
  await service.markRead(req.user!.id, parseId(req.params.id));
  res.status(204).end();
});
