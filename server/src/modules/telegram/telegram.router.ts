import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import * as service from './telegram.service.js';

/** Linking the user's Telegram chat, where the bot sends notifications and drivers work with their trip. */
export const telegramRouter = Router();
telegramRouter.use(authenticate);

telegramRouter.get('/', async (req, res) => {
  res.json(await service.getStatus(req.user!.id));
});

telegramRouter.post('/link', async (req, res) => {
  res.json(await service.createLink(req.user!.id));
});

telegramRouter.delete('/link', async (req, res) => {
  res.json(await service.unlink(req.user!.id));
});
