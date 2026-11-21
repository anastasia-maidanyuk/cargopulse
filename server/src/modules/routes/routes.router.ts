import { Router } from 'express';
import { parseId } from '../../lib/sql.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import * as service from './routes.service.js';

export const routesRouter = Router();
routesRouter.use(authenticate, requireRole('admin', 'manager'));

routesRouter.get('/', async (req, res) => {
  res.json(await service.listRoutes(service.routeListSchema.parse(req.query)));
});

// Suggests the order of points; nothing is saved until the route is updated with the chosen order
routesRouter.post('/optimize', async (req, res) => {
  res.json(await service.optimizeOrder(service.optimizeSchema.parse(req.body).pointIds));
});

routesRouter.get('/:id', async (req, res) => {
  res.json(await service.getRoute(parseId(req.params.id)));
});

routesRouter.post('/', async (req, res) => {
  res.status(201).json(await service.createRoute(service.routeSchema.parse(req.body)));
});

routesRouter.patch('/:id', async (req, res) => {
  res.json(await service.updateRoute(parseId(req.params.id), service.routeUpdateSchema.parse(req.body)));
});

routesRouter.delete('/:id', async (req, res) => {
  await service.deleteRoute(parseId(req.params.id));
  res.status(204).end();
});
