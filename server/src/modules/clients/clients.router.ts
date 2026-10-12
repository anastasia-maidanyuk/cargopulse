import { Router } from 'express';
import { parseId } from '../../lib/sql.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import * as service from './clients.service.js';

export const clientsRouter = Router();
clientsRouter.use(authenticate, requireRole('admin', 'manager'));

clientsRouter.get('/', async (req, res) => {
  res.json(await service.listClients(service.clientListSchema.parse(req.query)));
});

clientsRouter.get('/:id', async (req, res) => {
  res.json(await service.getClient(parseId(req.params.id)));
});

clientsRouter.post('/', async (req, res) => {
  res.status(201).json(await service.createClient(service.clientSchema.parse(req.body)));
});

clientsRouter.patch('/:id', async (req, res) => {
  res.json(await service.updateClient(parseId(req.params.id), service.clientUpdateSchema.parse(req.body)));
});

clientsRouter.delete('/:id', async (req, res) => {
  await service.deleteClient(parseId(req.params.id));
  res.status(204).end();
});
