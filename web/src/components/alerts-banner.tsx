'use client';

import { Badge, Box, Group, Text, ThemeIcon, UnstyledButton } from '@mantine/core';
import { IconAlertTriangle, IconChevronRight } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useAuth } from '@/components/auth-provider';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { formatTime, regionName } from '@/lib/labels';
import type { AlertsState } from '@/lib/types';

/**
 * Red strip over every page while an air-raid alert is on where the company works (the depot and the
 * regions of delivery points). Alerts arrive as notifications, which refresh it; the timer is a fallback.
 */
export function AlertsBanner() {
  const { user } = useAuth();
  const { data } = useQuery({
    queryKey: ['alerts'],
    queryFn: () => api<AlertsState>('/alerts'),
    refetchInterval: 60_000,
    enabled: !!user,
  });
  const active = data?.active.filter((a) => data.relevantRegions.includes(a.region)) ?? [];
  if (active.length === 0) return null;

  const canManage = user?.role === 'admin' || user?.role === 'manager';
  const content = (
    <Group gap="sm" wrap="nowrap" justify="space-between">
      <Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
        <ThemeIcon size={34} radius="md" color="white" variant="white" className="cp-alert-pulse">
          <IconAlertTriangle size={20} color="#E11D48" />
        </ThemeIcon>
        <Box style={{ minWidth: 0 }}>
          <Text fw={700} fz="sm" c="white">
            {t('Повітряна тривога')}: {active.map((a) => regionName(a.region)).join(', ')}
          </Text>
          <Text fz="xs" c="rgba(255,255,255,.85)">
            {t('з {time}', { time: formatTime(active[0].startedAt) })} ·{' '}
            {user?.role === 'driver'
              ? t('Дотримуйтесь правил безпеки, за потреби перечекайте в укритті')
              : t('Попередьте водіїв і врахуйте можливі затримки')}
          </Text>
        </Box>
      </Group>
      <Group gap={6} wrap="nowrap">
        {data?.mode === 'demo' && (
          <Badge color="white" variant="outline" c="white" visibleFrom="xs">
            {t('демо')}
          </Badge>
        )}
        {canManage && <IconChevronRight size={18} color="white" />}
      </Group>
    </Group>
  );

  const style = { borderRadius: 14, padding: '10px 14px', background: 'linear-gradient(120deg, #E11D48, #F43F5E 60%, #FB7185)' };
  return canManage ? (
    <UnstyledButton component={Link} href="/risks" display="block" mb="lg" style={style}>
      {content}
    </UnstyledButton>
  ) : (
    <Box mb="lg" style={style}>
      {content}
    </Box>
  );
}
