'use client';

import { ActionIcon, Box, Button, Group, Indicator, Menu, ScrollArea, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconBell, IconChecks } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/labels';
import { notificationText } from '@/lib/notification-text';
import { toast } from '@/lib/notify';
import type { AppNotification, NotificationList } from '@/lib/types';
import { t } from '@/lib/i18n';

const KEY = ['notifications'];

/** Data that a notification of this type makes stale, so open pages update without reload. */
const INVALIDATES: Record<string, string[][]> = {
  proof_review: [['proofs']],
  proof_approved: [['proofs'], ['trips'], ['orders']],
  proof_rejected: [['proofs'], ['trips']],
  proof_sent_to_review: [['proofs'], ['trips']],
  trip_assigned: [['trips'], ['orders']],
  trip_status: [['trips'], ['orders'], ['vehicles']],
  order_delayed: [['orders'], ['trips']],
  air_alert: [['alerts'], ['dashboard'], ['trips']],
};

export function NotificationsBell() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const { data } = useQuery({ queryKey: KEY, queryFn: () => api<NotificationList>('/notifications') });

  // Server-Sent Events: the browser keeps the connection and reconnects by itself after a drop
  useEffect(() => {
    const source = new EventSource('/api/notifications/stream');
    source.addEventListener('notification', (event) => {
      const item = JSON.parse((event as MessageEvent).data) as AppNotification;
      queryClient.setQueryData<NotificationList>(KEY, (old) =>
        old ? { items: [item, ...old.items.filter((n) => n.id !== item.id)].slice(0, 30), unread: old.unread + 1 } : old
      );
      for (const key of INVALIDATES[item.type] ?? []) queryClient.invalidateQueries({ queryKey: key });
      const text = notificationText(item);
      // Start of an air-raid alert stands out from routine events
      toast(item.type === 'air_alert' && item.params?.active ? 'warning' : 'event', text.body ?? undefined, text.title);
    });
    // After a reconnect some events may have been missed, so the list is reloaded
    source.addEventListener('open', () => queryClient.invalidateQueries({ queryKey: KEY }));
    return () => source.close();
  }, [queryClient]);

  const markRead = useMutation({
    mutationFn: (id: string) => api(`/notifications/${id}/read`, { method: 'PATCH' }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
  const markAll = useMutation({
    mutationFn: () => api('/notifications/read-all', { method: 'PATCH' }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });

  const open = (n: AppNotification) => {
    if (!n.readAt) markRead.mutate(n.id);
    if (n.link) router.push(n.link);
  };

  const unread = data?.unread ?? 0;
  const items = data?.items ?? [];

  return (
    <Menu position="bottom-end" width={340} shadow="md">
      <Menu.Target>
        <Indicator label={unread > 99 ? '99+' : unread} size={18} disabled={unread === 0} color="coral" offset={4}>
          <ActionIcon variant="subtle" color="gray" size="lg" aria-label={t('Сповіщення, непрочитаних: {unread}', { unread })}>
            <IconBell size={22} stroke={1.6} />
          </ActionIcon>
        </Indicator>
      </Menu.Target>
      <Menu.Dropdown p={0}>
        <Group justify="space-between" px="md" py="sm">
          <Text fw={600}>{t('Сповіщення')}</Text>
          {unread > 0 && (
            <Button variant="subtle" size="compact-xs" leftSection={<IconChecks size={14} />} onClick={() => markAll.mutate()}>{t('Прочитати всі')}</Button>
          )}
        </Group>
        <ScrollArea.Autosize mah={420}>
          {items.length === 0 ? (
            <Text c="dimmed" fz="sm" ta="center" py="lg">{t('Сповіщень немає')}</Text>
          ) : (
            <Stack gap={0}>
              {items.map((n) => (
                <UnstyledButton
                  key={n.id}
                  onClick={() => open(n)}
                  px="md"
                  py="sm"
                  style={{ borderTop: '1px solid var(--cp-divider)' }}
                  bg={n.readAt ? undefined : 'var(--cp-soft)'}
                >
                  <Group gap="xs" wrap="nowrap" align="flex-start">
                    <Box w={8} h={8} mt={6} style={{ borderRadius: 4, flexShrink: 0 }} bg={n.readAt ? 'transparent' : 'coral.6'} />
                    <div>
                      <Text fz="sm" fw={n.readAt ? 400 : 600}>
                        {notificationText(n).title}
                      </Text>
                      {notificationText(n).body && (
                        <Text fz="xs" c="dimmed" lineClamp={2}>
                          {notificationText(n).body}
                        </Text>
                      )}
                      <Text fz="xs" c="dimmed" mt={2}>
                        {formatDateTime(n.createdAt)}
                      </Text>
                    </div>
                  </Group>
                </UnstyledButton>
              ))}
            </Stack>
          )}
        </ScrollArea.Autosize>
      </Menu.Dropdown>
    </Menu>
  );
}
