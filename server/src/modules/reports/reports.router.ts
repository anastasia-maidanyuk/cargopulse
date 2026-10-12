import { Router } from 'express';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { reportToPdf, reportToXlsx } from './report-export.js';
import { dynamicsSchema, exportSchema, periodSchema } from './reports.schemas.js';
import * as service from './reports.service.js';

export const reportsRouter = Router();
reportsRouter.use(authenticate, requireRole('admin', 'manager'));

reportsRouter.get('/summary', async (req, res) => {
  res.json(await service.getSummary(periodSchema.parse(req.query)));
});

reportsRouter.get('/orders-dynamics', async (req, res) => {
  res.json(await service.getOrdersDynamics(dynamicsSchema.parse(req.query)));
});

reportsRouter.get('/drivers', async (req, res) => {
  res.json(await service.getDriversReport(periodSchema.parse(req.query)));
});

reportsRouter.get('/vehicles', async (req, res) => {
  res.json(await service.getVehiclesReport(periodSchema.parse(req.query)));
});

reportsRouter.get('/trips', async (req, res) => {
  res.json(await service.getTripsReport(periodSchema.parse(req.query)));
});

const CONTENT_TYPES = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
} as const;

reportsRouter.get('/export', async (req, res) => {
  const { from, to, format } = exportSchema.parse(req.query);
  const report = await service.getFullReport({ from, to });
  const file = format === 'xlsx' ? await reportToXlsx(report) : await reportToPdf(report);

  res.setHeader('Content-Type', CONTENT_TYPES[format]);
  res.setHeader('Content-Disposition', `attachment; filename="cargopulse-report-${from}_${to}.${format}"`);
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
  res.send(file);
});
