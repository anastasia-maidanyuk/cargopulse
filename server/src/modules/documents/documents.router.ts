import { Router } from 'express';
import { parseId } from '../../lib/sql.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import * as service from './documents.service.js';

/** Mounted at /api: trip documents live under /api/trips/:id/documents, files under /api/documents/:id/file. */
export const documentsRouter = Router();
documentsRouter.post('/trips/:id/documents', authenticate, requireRole('admin', 'manager'), async (req, res) => {
  res.status(201).json(await service.generateForTrip(req.user!, parseId(req.params.id)));
});

documentsRouter.get('/trips/:id/documents', authenticate, async (req, res) => {
  res.json(await service.listForTrip(req.user!, parseId(req.params.id)));
});

documentsRouter.get('/documents/:id/file', authenticate, async (req, res) => {
  const { name, data } = await service.getFile(req.user!, parseId(req.params.id));
  res.setHeader('Content-Type', 'application/pdf');
  // inline: the browser opens the PDF in a new tab instead of downloading it
  res.setHeader('Content-Disposition', `inline; filename="${name}"`);
  res.send(data);
});
