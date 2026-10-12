import { Router } from 'express';
import multer from 'multer';
import { parseId } from '../../lib/sql.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import * as service from './proofs.service.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: service.MAX_PHOTO_BYTES, files: 1 } });

/** Mounted at /api: photos are uploaded to /api/orders/:id/proofs and reviewed at /api/proofs/:id. */
export const proofsRouter = Router();

proofsRouter.post('/orders/:id/proofs', authenticate, upload.single('photo'), async (req, res) => {
  res.status(201).json(await service.uploadProof(req.user!, parseId(req.params.id), req.file));
});

proofsRouter.get('/orders/:id/proofs', authenticate, async (req, res) => {
  res.json(await service.listProofs(req.user!, { orderId: parseId(req.params.id) }));
});

proofsRouter.get('/proofs', authenticate, async (req, res) => {
  res.json(await service.listProofs(req.user!, service.proofListSchema.parse(req.query)));
});

proofsRouter.get('/proofs/:id/file', authenticate, async (req, res) => {
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.send(await service.getProofFile(req.user!, parseId(req.params.id)));
});

proofsRouter.patch('/proofs/:id', authenticate, requireRole('admin', 'manager'), async (req, res) => {
  res.json(await service.reviewProof(req.user!, parseId(req.params.id), service.reviewSchema.parse(req.body)));
});
