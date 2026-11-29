'use client';

import { Badge, Button, Card, Group, List, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { modals } from '@mantine/modals';
import { IconBrandTelegram, IconExternalLink, IconPlugConnectedX } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { formatTime } from '@/lib/labels';
import { notifyError, notifySuccess } from '@/lib/notify';
import type { UserRole } from '@/lib/types';

interface TelegramStatus {
  enabled: boolean;
  botUsername: string | null;
  linked: boolean;
  username: string | null;
}

const KEY = ['telegram'];

/** Links the user's Telegram chat through a one-time link that opens the bot. */
export function TelegramCard({ role }: { role: UserRole }) {
  const queryClient = useQueryClient();
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const { data } = useQuery({
    queryKey: KEY,
    queryFn: () => api<TelegramStatus>('/telegram'),
    // While the link is open in Telegram, the page waits for the bot to confirm the chat
    refetchInterval: (query) => (link && !query.state.data?.linked ? 3000 : false),
  });

  const create = useMutation({
    mutationFn: () => api<{ url: string; expiresAt: string }>('/telegram/link', { method: 'POST' }),
    onSuccess: (result) => {
      setLink(result);
      window.open(result.url, '_blank', 'noopener');
    },
    onError: (e) => notifyError(e),
  });
  const remove = useMutation({
    mutationFn: () => api<TelegramStatus>('/telegram/link', { method: 'DELETE' }),
    onSuccess: (status) => {
      setLink(null);
      queryClient.setQueryData(KEY, status);
      notifySuccess(t('Telegram від’єднано'));
    },
    onError: (e) => notifyError(e),
  });

  return (
    <Card withBorder padding="lg">
      <Group justify="space-between" mb="md" wrap="nowrap">
        <Group gap="sm" wrap="nowrap">
          <ThemeIcon size={38} radius="md" color="#229ED9" variant="light">
            <IconBrandTelegram size={22} />
          </ThemeIcon>
          <Title order={3} fz="h4">{t('Telegram-бот')}</Title>
        </Group>
        {data?.linked && (
          <Badge color="green" variant="light">
            {data.username ? `@${data.username}` : t('Під’єднано')}
          </Badge>
        )}
      </Group>

      {!data ? null : !data.enabled ? (
        <Text fz="sm" c="dimmed">{t('Бот не налаштовано на сервері: потрібен TELEGRAM_BOT_TOKEN.')}</Text>
      ) : (
        <Stack gap="sm">
          <List fz="sm" spacing={4}>
            <List.Item>{t('сповіщення про нові рейси, тривоги та рішення щодо ТТН')}</List.Item>
            {role === 'driver' && (
              <>
                <List.Item>{t('зупинки рейсу з часом прибуття й відключеннями світла')}</List.Item>
                <List.Item>{t('позначки «доставлено» й «затримка» однією кнопкою')}</List.Item>
                <List.Item>{t('фото підписаної ТТН прямо з камери телефона')}</List.Item>
              </>
            )}
          </List>
          {data.linked ? (
            <Button
              variant="light"
              color="red"
              w="fit-content"
              leftSection={<IconPlugConnectedX size={16} />}
              loading={remove.isPending}
              onClick={() =>
                modals.openConfirmModal({
                  title: t('Від’єднати Telegram?'),
                  children: <Text fz="sm">{t('Сповіщення в Telegram більше не надходитимуть.')}</Text>,
                  labels: { confirm: t('Від’єднати'), cancel: t('Скасувати') },
                  confirmProps: { color: 'red' },
                  onConfirm: () => remove.mutate(),
                })
              }
            >
              {t('Від’єднати')}
            </Button>
          ) : link ? (
            <Stack gap={6}>
              <Text fz="sm">{t('У Telegram натисніть «Start» — чат під’єднається автоматично.')}</Text>
              <Group gap="sm">
                <Button component="a" href={link.url} target="_blank" color="#229ED9" leftSection={<IconExternalLink size={16} />}>
                  {t('Відкрити бота')}
                </Button>
                <Text fz="xs" c="dimmed">{t('Посилання дійсне до {time}', { time: formatTime(link.expiresAt) })}</Text>
              </Group>
            </Stack>
          ) : (
            <Button color="#229ED9" w="fit-content" leftSection={<IconBrandTelegram size={18} />} loading={create.isPending} onClick={() => create.mutate()}>
              {t('Під’єднати Telegram')}
            </Button>
          )}
        </Stack>
      )}
    </Card>
  );
}
