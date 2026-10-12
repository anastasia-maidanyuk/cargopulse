import { Router } from 'express';
import { parseId } from '../../lib/sql.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import * as service from './points.service.js';

export const pointsRouter = Router();
pointsRouter.use(authenticate, requireRole('admin', 'manager'));

pointsRouter.get('/', async (req, res) => {
  res.json(await service.listPoints(service.pointListSchema.parse(req.query)));
});

pointsRouter.get('/:id', async (req, res) => {
  res.json(await service.getPoint(parseId(req.params.id)));
});

pointsRouter.post('/', async (req, res) => {
  res.status(201).json(await service.createPoint(service.pointSchema.parse(req.body)));
});

pointsRouter.patch('/:id', async (req, res) => {
  res.json(await service.updatePoint(parseId(req.params.id), service.pointUpdateSchema.parse(req.body)));
});

pointsRouter.delete('/:id', async (req, res) => {
  await service.deletePoint(parseId(req.params.id));
  res.status(204).end();
});
