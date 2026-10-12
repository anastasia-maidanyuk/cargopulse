import { Router } from 'express';
import { forbidden } from '../../lib/http-error.js';
import { parseId } from '../../lib/sql.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import * as service from './users.service.js';

export const usersRouter = Router();
usersRouter.use(authenticate, requireRole('admin', 'manager'));

usersRouter.get('/', async (req, res) => {
  res.json(await service.listUsers(req.user!, service.userListSchema.parse(req.query)));
});

usersRouter.get('/:id', async (req, res) => {
  const user = await service.getUser(parseId(req.params.id));
  if (req.user!.role === 'manager' && user.role !== 'driver' && String(parseId(req.params.id)) !== req.user!.id) {
    throw forbidden();
  }
  res.json(user);
});

usersRouter.post('/', async (req, res) => {
  res.status(201).json(await service.createUser(req.user!, service.userCreateSchema.parse(req.body)));
});

usersRouter.patch('/:id', async (req, res) => {
  res.json(await service.updateUser(req.user!, parseId(req.params.id), service.userUpdateSchema.parse(req.body)));
});
