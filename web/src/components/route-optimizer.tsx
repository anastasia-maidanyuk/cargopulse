'use client';

import { Alert, Badge, Button, Group, Paper, Stack, Table, Text } from '@mantine/core';
import { IconRouteAltLeft, IconWand } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { DISTANCE_SOURCE_LABELS, formatDuration, formatNumber, OPTIMIZATION_METHOD_LABELS } from '@/lib/labels';
import { notifyError } from '@/lib/notify';
import type { OptimizationResult } from '@/lib/types';
import { t } from '@/lib/i18n';

/**
 * Compares the current order of points with the optimisation methods and lets the manager apply the shortest one.
 * The route is saved only by the form's own "Save" button.
 */
export function RouteOptimizer({
  pointIds,
  pointNames,
  onApply,
}: {
  pointIds: string[];
  pointNames: Record<string, string>;
  onApply: (order: string[]) => void;
}) {
  const optimize = useMutation({
    mutationFn: () => api<OptimizationResult>('/routes/optimize', { method: 'POST', body: { pointIds } }),
    onError: (e) => notifyError(e),
  });
  const data = optimize.data;
  // A result for another set or order of points is outdated
  const fresh = data && data.results[0].pointIds.join() === pointIds.join();

  return (
    <Stack gap="xs" mt="sm">
      <Group gap="sm">
        <Button
          variant="light"
          leftSection={<IconWand size={18} />}
          disabled={pointIds.length < 2}
          loading={optimize.isPending}
          onClick={() => optimize.mutate()}
        >{t('Оптимізувати порядок')}</Button>
        {pointIds.length < 2 && (
          <Text fz="xs" c="dimmed">{t('Додайте щонайменше дві точки')}</Text>
        )}
      </Group>

      {data && fresh && (
        <Paper withBorder p="sm">
          <Table.ScrollContainer minWidth={520}>
            <Table fz="sm" verticalSpacing={6}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('Метод')}</Table.Th>
                  <Table.Th ta="right">{t('Довжина, км')}</Table.Th>
                  <Table.Th ta="right">{t('Час у дорозі')}</Table.Th>
                  <Table.Th ta="right">{t('Розрахунок, мс')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.results.map((r) => {
                  const isBest = r.method === data.best.method;
                  return (
                    <Table.Tr key={r.method} bg={isBest && data.best.savingKm > 0 ? 'var(--cp-success-soft)' : undefined}>
                      <Table.Td>
                        <Text fz="sm" fw={isBest ? 600 : 400}>
                          {OPTIMIZATION_METHOD_LABELS[r.method]}
                        </Text>
                        <Text fz="xs" c="dimmed">
                          {r.pointIds.map((id) => pointNames[id] ?? id).join(' → ')}
                        </Text>
                      </Table.Td>
                      <Table.Td ta="right">{formatNumber(r.distanceKm)}</Table.Td>
                      <Table.Td ta="right">{formatDuration(r.durationMin)}</Table.Td>
                      <Table.Td ta="right">{formatNumber(r.timeMs)}</Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          <Text fz="xs" c="dimmed" mt={4}>{t('Відстані')}{' '}{DISTANCE_SOURCE_LABELS[data.source]}{t('; маршрут: склад → точки → склад.')}</Text>
          {data.best.savingKm > 0 ? (
            <Alert color="green" mt="sm" p="xs" icon={<IconRouteAltLeft size={18} />}>
              <Group justify="space-between" gap="xs">
                <Text fz="sm" component="div">{t('Коротше на')}{' '}<b>{formatNumber(data.best.savingKm)}{' '}{t('км')}</b>{' '}
                  <Badge color="green" variant="light">
                    −{formatNumber(data.best.savingPercent)}%
                  </Badge>
                </Text>
                <Button size="xs" color="green" onClick={() => onApply(data.best.pointIds)}>{t('Застосувати порядок')}</Button>
              </Group>
            </Alert>
          ) : (
            <Text fz="sm" c="var(--cp-success-text)" mt="sm">
              {data.results.some((r) => r.method === 'exact')
                ? t('Поточний порядок уже найкоротший.')
                : t('Евристики не знайшли коротшого порядку.')}
            </Text>
          )}
        </Paper>
      )}
    </Stack>
  );
}
