import { Router } from 'express';
import { authenticate, requireRole } from '../../middleware/auth.js';
import * as service from './dashboard.service.js';

/** Dispatcher's home page: today's trips on the map, problems to act on and key figures. */
export const dashboardRouter = Router();
dashboardRouter.use(authenticate, requireRole('admin', 'manager'));

dashboardRouter.get('/', async (req, res) => {
  res.json(await service.getDashboard(req.user!));
});
