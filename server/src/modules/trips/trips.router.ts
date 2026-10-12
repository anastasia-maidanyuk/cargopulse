import { Router } from 'express';
import { parseId } from '../../lib/sql.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import * as service from './trips.service.js';

export const tripsRouter = Router();
tripsRouter.use(authenticate);

tripsRouter.get('/', async (req, res) => {
  res.json(await service.listTrips(req.user!, service.tripListSchema.parse(req.query)));
});

tripsRouter.post('/generate', requireRole('admin', 'manager'), async (req, res) => {
  res.status(201).json(await service.generateTrips(req.user!, service.generateSchema.parse(req.body)));
});

tripsRouter.get('/:id', async (req, res) => {
  res.json(await service.getTrip(req.user!, parseId(req.params.id)));
});

tripsRouter.patch('/:id/status', async (req, res) => {
  const { status } = service.tripStatusSchema.parse(req.body);
  res.json(await service.changeTripStatus(req.user!, parseId(req.params.id), status));
});
