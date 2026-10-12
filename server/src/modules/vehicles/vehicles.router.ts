import { Router } from 'express';
import { parseId } from '../../lib/sql.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import * as service from './vehicles.service.js';

export const vehiclesRouter = Router();
vehiclesRouter.use(authenticate, requireRole('admin', 'manager'));

vehiclesRouter.get('/', async (req, res) => {
  res.json(await service.listVehicles(service.vehicleListSchema.parse(req.query)));
});

vehiclesRouter.get('/:id', async (req, res) => {
  res.json(await service.getVehicle(parseId(req.params.id)));
});

vehiclesRouter.post('/', async (req, res) => {
  res.status(201).json(await service.createVehicle(service.vehicleSchema.parse(req.body)));
});

vehiclesRouter.patch('/:id', async (req, res) => {
  res.json(await service.updateVehicle(parseId(req.params.id), service.vehicleUpdateSchema.parse(req.body)));
});

vehiclesRouter.delete('/:id', async (req, res) => {
  await service.deleteVehicle(parseId(req.params.id));
  res.status(204).end();
});
