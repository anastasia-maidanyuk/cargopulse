import { z } from 'zod';
import { dateString } from '../../lib/sql.js';

export const MAX_PERIOD_DAYS = 366;
const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;

export const periodSchema = z
  .object({ from: dateString, to: dateString })
  .refine((q) => q.from <= q.to, { message: 'Period start must not be after its end', path: ['from'] })
  .refine((q) => daysBetween(q.from, q.to) <= MAX_PERIOD_DAYS, {
    message: `Period must not exceed ${MAX_PERIOD_DAYS} days`,
    path: ['to'],
  });

export const dynamicsSchema = z
  .object({ from: dateString, to: dateString, groupBy: z.enum(['day', 'week', 'month']).default('day') })
  .and(periodSchema);

export const exportSchema = z
  .object({ from: dateString, to: dateString, format: z.enum(['xlsx', 'pdf']) })
  .and(periodSchema);

export type Period = z.infer<typeof periodSchema>;
export type GroupBy = 'day' | 'week' | 'month';
