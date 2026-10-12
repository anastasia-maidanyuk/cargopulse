import { Router } from 'express';
import { parseId } from '../../lib/sql.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import * as service from './orders.service.js';

export const ordersRouter = Router();
ordersRouter.use(authenticate);
const managersOnly = requireRole('admin', 'manager');

ordersRouter.get('/', async (req, res) => {
  res.json(await service.listOrders(req.user!, service.orderListSchema.parse(req.query)));
});

ordersRouter.get('/:id', async (req, res) => {
  res.json(await service.getOrder(req.user!, parseId(req.params.id)));
});

ordersRouter.post('/', managersOnly, async (req, res) => {
  res.status(201).json(await service.createOrder(req.user!, service.orderSchema.parse(req.body)));
});

ordersRouter.patch('/:id', managersOnly, async (req, res) => {
  res.json(await service.updateOrder(req.user!, parseId(req.params.id), service.orderUpdateSchema.parse(req.body)));
});

ordersRouter.patch('/:id/status', async (req, res) => {
  const { status } = service.orderStatusSchema.parse(req.body);
  res.json(await service.changeOrderStatus(req.user!, parseId(req.params.id), status));
});

ordersRouter.delete('/:id', managersOnly, async (req, res) => {
  await service.deleteOrder(parseId(req.params.id));
  res.status(204).end();
});
