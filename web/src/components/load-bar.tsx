import { Progress, Text } from '@mantine/core';
import { formatNumber } from '@/lib/labels';
import { t } from '@/lib/i18n';

/** Cargo weight relative to vehicle capacity. */
export function LoadBar({ weight, capacity }: { weight: number; capacity: number | null }) {
  if (!capacity) return <Text fz="sm">{formatNumber(weight)}{' '}{t('кг')}</Text>;
  const pct = Math.round((weight / capacity) * 100);
  return (
    <div style={{ minWidth: 110 }}>
      <Text fz="xs" c={pct > 100 ? 'red' : 'dimmed'}>
        {formatNumber(weight)} / {formatNumber(capacity)}{' '}{t('кг ·')}{' '}{pct}%
      </Text>
      <Progress value={Math.min(pct, 100)} color={pct > 100 ? 'red' : pct > 85 ? 'orange' : 'indigo'} size="sm" mt={4} />
    </div>
  );
}
