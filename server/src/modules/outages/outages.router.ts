import { Router } from 'express';
import { authenticate, requireRole } from '../../middleware/auth.js';
import * as service from './outages.service.js';

/** Power outage schedule by outage group, entered by dispatchers from the power company's announcements. */
export const outagesRouter = Router();
outagesRouter.use(authenticate, requireRole('admin', 'manager'));

outagesRouter.get('/', async (req, res) => {
  const { date } = service.outageDaySchema.parse(req.query);
  res.json(await service.getSchedule(date));
});

outagesRouter.put('/', async (req, res) => {
  const { date, group, hours } = service.outageUpdateSchema.parse(req.body);
  res.json(await service.setGroupHours(date, group, hours));
});

outagesRouter.post('/copy', async (req, res) => {
  const { from, to } = service.outageCopySchema.parse(req.body);
  res.json(await service.copySchedule(from, to));
});
