import { Router } from 'express';
import { authenticate, requireRole } from '../../middleware/auth.js';
import * as service from './alerts.service.js';

/** Air-raid alerts in the regions where the company delivers. */
export const alertsRouter = Router();
alertsRouter.use(authenticate);

alertsRouter.get('/', async (_req, res) => {
  res.json(await service.getAlerts());
});

alertsRouter.post('/manual', requireRole('admin', 'manager'), async (req, res) => {
  const { region, active } = service.manualAlertSchema.parse(req.body);
  res.json(await service.setManualAlert(region, active));
});
