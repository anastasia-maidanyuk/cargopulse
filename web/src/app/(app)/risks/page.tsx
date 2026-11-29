'use client';

import { Badge, Box, Button, Center, Group, Loader, Paper, ScrollArea, Select, SimpleGrid, Stack, Switch, Table, Text, ThemeIcon, Title } from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { IconAlertTriangle, IconBoltOff, IconCopy, IconPlugConnected, IconShieldCheck } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useEffect, useRef, useState } from 'react';
import { PageHeader } from '@/components/page-header';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { formatDateTime, formatDuration, regionName, regionOptions } from '@/lib/labels';
import { notifyError, toast } from '@/lib/notify';
import type { AlertsState, OutageSchedule } from '@/lib/types';

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const kyivToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(new Date());

export default function RisksPage() {
  return (
    <Stack gap="lg">
      <PageHeader
        title={t('Тривоги й відключення')}
        description={t('Повітряні тривоги в регіонах доставки та графік відключень світла для точок')}
      />
      <AlertsSection />
      <OutagesSection />
    </Stack>
  );
}

function AlertsSection() {
  const queryClient = useQueryClient();
  const [region, setRegion] = useState<string | null>(null);
  const { data, isLoading } = useQuery({ queryKey: ['alerts'], queryFn: () => api<AlertsState>('/alerts'), refetchInterval: 30_000 });
  const toggle = useMutation({
    mutationFn: (body: { region: string; active: boolean }) => api<AlertsState>('/alerts/manual', { method: 'POST', body }),
    onSuccess: (state) => {
      queryClient.setQueryData(['alerts'], state);
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['trips'] });
    },
    onError: (e) => notifyError(e),
  });

  if (isLoading || !data) {
    return (
      <Center py="xl">
        <Loader />
      </Center>
    );
  }

  const activeSet = new Set(data.active.map((a) => a.region));
  // Regions where the company works come first, then any region with an alert switched on
  const shown = [...new Set([...data.relevantRegions, ...data.active.map((a) => a.region)])];

  return (
    <Paper p="md">
      <Group justify="space-between" mb="md" wrap="wrap" gap="sm">
        <Group gap="sm">
          <ThemeIcon color="red" variant="light" radius="md" size={36}>
            <IconAlertTriangle size={20} />
          </ThemeIcon>
          <div>
            <Title order={2} fz="h5">{t('Повітряні тривоги')}</Title>
            <Text fz="xs" c="dimmed">
              {data.mode === 'api'
                ? data.feed.lastSyncAt
                  ? t('Дані alerts.in.ua, оновлено {time}', { time: formatDateTime(data.feed.lastSyncAt) })
                  : t('Дані alerts.in.ua, очікується перше оновлення')
                : t('Демонстраційний режим: тривоги вмикаються вручну')}
            </Text>
          </div>
        </Group>
        <Badge color={data.mode === 'api' ? (data.feed.error ? 'orange' : 'green') : 'gray'} variant="light" leftSection={<IconPlugConnected size={12} />}>
          {data.mode === 'api' ? (data.feed.error ? t('Немає зв’язку з alerts.in.ua') : t('alerts.in.ua')) : t('демо')}
        </Badge>
      </Group>

      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg">
        <Stack gap={8}>
          <Text fz="sm" fw={600}>{t('Регіони роботи')}</Text>
          {shown.map((r) => {
            const on = activeSet.has(r);
            const alert = data.active.find((a) => a.region === r);
            return (
              <Group
                key={r}
                justify="space-between"
                wrap="nowrap"
                p={10}
                style={{ borderRadius: 12, background: on ? 'color-mix(in srgb, #F43F5E 14%, transparent)' : 'var(--cp-soft)' }}
              >
                <Group gap="sm" wrap="nowrap">
                  {on ? <IconAlertTriangle size={18} color="#E11D48" /> : <IconShieldCheck size={18} color="var(--mantine-color-green-6)" />}
                  <div>
                    <Text fz="sm" fw={600}>{regionName(r)}</Text>
                    <Text fz="xs" c="dimmed">
                      {alert ? t('Тривога з {time}', { time: formatDateTime(alert.startedAt) }) : t('Тривоги немає')}
                    </Text>
                  </div>
                </Group>
                <Switch
                  color="red"
                  checked={on}
                  disabled={toggle.isPending}
                  onChange={(e) => toggle.mutate({ region: r, active: e.currentTarget.checked })}
                  aria-label={on ? t('Завершити тривогу') : t('Оголосити тривогу')}
                />
              </Group>
            );
          })}
          <Group gap="sm" align="flex-end" mt={4}>
            <Select
              label={t('Інший регіон')}
              placeholder={t('Оберіть область')}
              data={regionOptions().filter((o) => !shown.includes(o.value))}
              value={region}
              onChange={setRegion}
              searchable
              style={{ flex: 1 }}
            />
            <Button
              color="red"
              variant="light"
              disabled={!region}
              loading={toggle.isPending}
              onClick={() => region && toggle.mutate({ region, active: true }, { onSuccess: () => setRegion(null) })}
            >
              {t('Оголосити тривогу')}
            </Button>
          </Group>
          <Text fz="xs" c="dimmed">
            {data.mode === 'api'
              ? t('Ручне вмикання потрібне, лише якщо сервіс alerts.in.ua недоступний')
              : t('Щоб отримувати справжні тривоги, додайте ALERTS_API_TOKEN у налаштування сервера')}
          </Text>
        </Stack>

        <Stack gap={8}>
          <Text fz="sm" fw={600}>{t('Історія')}</Text>
          {data.history.length === 0 ? (
            <Text fz="sm" c="dimmed">{t('Тривог ще не було')}</Text>
          ) : (
            <ScrollArea.Autosize mah={360} offsetScrollbars>
              <Table verticalSpacing={6} fz="sm">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('Регіон')}</Table.Th>
                    <Table.Th>{t('Початок')}</Table.Th>
                    <Table.Th>{t('Тривалість')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {data.history.map((h) => (
                    <Table.Tr key={h.id}>
                      <Table.Td>
                        {regionName(h.region)}
                        {h.source === 'manual' && (
                          <Badge ml={6} size="xs" color="gray" variant="light">
                            {t('вручну')}
                          </Badge>
                        )}
                      </Table.Td>
                      <Table.Td>{formatDateTime(h.startedAt)}</Table.Td>
                      <Table.Td>
                        {h.endedAt ? formatDuration(h.durationMin) : <Badge color="red" variant="light">{t('триває')}</Badge>}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea.Autosize>
          )}
        </Stack>
      </SimpleGrid>
    </Paper>
  );
}

/**
 * Outage schedule editor: rows are outage groups, columns hours of the day. Hours are painted by
 * pressing on a cell and dragging over the others; the changed groups are saved when the button is released.
 */
function OutagesSection() {
  const queryClient = useQueryClient();
  const [date, setDate] = useState<string>(kyivToday());
  const key = ['outages', date];
  const { data, isLoading } = useQuery({ queryKey: key, queryFn: () => api<OutageSchedule>('/outages', { query: { date } }) });
  // Hours changed by the stroke being painted; null when nothing is being painted
  const [draft, setDraft] = useState<Map<string, Set<number>> | null>(null);
  const paint = useRef<{ value: boolean; touched: Set<string> } | null>(null);
  const hoursOf = (group: string) => draft?.get(group) ?? new Set(data?.groups.find((g) => g.group === group)?.hours);

  const afterSave = (schedule: OutageSchedule) => {
    queryClient.setQueryData(['outages', schedule.date], schedule);
    queryClient.invalidateQueries({ queryKey: ['trips'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };
  const save = useMutation({
    mutationFn: (body: { group: string; hours: number[] }) => api<OutageSchedule>('/outages', { method: 'PUT', body: { date, ...body } }),
    onSuccess: afterSave,
    onError: (e) => {
      notifyError(e);
      queryClient.invalidateQueries({ queryKey: key });
    },
  });
  const copy = useMutation({
    mutationFn: () => api<OutageSchedule>('/outages/copy', { method: 'POST', body: { from: dayjs(date).subtract(1, 'day').format('YYYY-MM-DD'), to: date } }),
    onSuccess: (schedule) => {
      afterSave(schedule);
      toast('success', t('Графік скопійовано з попереднього дня'));
    },
    onError: (e) => notifyError(e),
  });

  // The release handler is registered once, so it reads the latest draft and mutation through refs
  const draftRef = useRef(draft);
  const saveRef = useRef(save.mutate);
  const keyRef = useRef(key);
  useEffect(() => {
    saveRef.current = save.mutate;
    keyRef.current = key;
  });

  const setCell = (group: string, hour: number, value: boolean) => {
    // The ref is updated at once: the button may be released before React renders the last cell
    const next = new Map(draftRef.current);
    const hours = new Set(next.get(group) ?? data?.groups.find((g) => g.group === group)?.hours);
    if (value) hours.add(hour);
    else hours.delete(hour);
    next.set(group, hours);
    draftRef.current = next;
    setDraft(next);
    paint.current?.touched.add(group);
  };

  // Saving on release anywhere on the page, so a drag that ends outside the grid is saved too
  useEffect(() => {
    const finish = () => {
      const stroke = paint.current;
      paint.current = null;
      const painted = draftRef.current;
      if (!stroke || !painted) return;
      const changed = [...stroke.touched].map((group) => ({ group, hours: [...(painted.get(group) ?? [])].sort((a, b) => a - b) }));
      // Shown at once from the cache; the server answer replaces it
      queryClient.setQueryData<OutageSchedule>(keyRef.current, (old) =>
        old && { ...old, groups: old.groups.map((g) => changed.find((c) => c.group === g.group) ?? g).map((g, i) => ({ ...old.groups[i], hours: g.hours })) }
      );
      draftRef.current = null;
      setDraft(null);
      for (const c of changed) saveRef.current(c);
    };
    window.addEventListener('pointerup', finish);
    return () => window.removeEventListener('pointerup', finish);
  }, [queryClient]);

  const nowHour = date === kyivToday() ? Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Kyiv', hour: '2-digit', hourCycle: 'h23' }).format(new Date())) : -1;

  return (
    <Paper p="md">
      <Group justify="space-between" mb="md" wrap="wrap" gap="sm">
        <Group gap="sm">
          <ThemeIcon color="yellow" variant="light" radius="md" size={36}>
            <IconBoltOff size={20} />
          </ThemeIcon>
          <div>
            <Title order={2} fz="h5">{t('Графік відключень світла')}</Title>
            <Text fz="xs" c="dimmed">{t('Натисніть на години без світла або проведіть по них. Рейси попереджають про відключення в час прибуття')}</Text>
          </div>
        </Group>
        <Group gap="sm" align="flex-end">
          <DateInput value={date} onChange={(v) => v && setDate(v)} valueFormat="DD.MM.YYYY" w={150} aria-label={t('Дата')} />
          <Button variant="light" leftSection={<IconCopy size={16} />} loading={copy.isPending} onClick={() => copy.mutate()}>
            {t('Як учора')}
          </Button>
        </Group>
      </Group>

      {isLoading || !data ? (
        <Center py="xl">
          <Loader />
        </Center>
      ) : (
        <ScrollArea type="auto" offsetScrollbars>
          <Box style={{ minWidth: 820, userSelect: 'none', touchAction: 'none' }}>
            <Box className="cp-outage-row">
              <Text fz="xs" c="dimmed" fw={600}>{t('Черга')}</Text>
              {HOURS.map((h) => (
                <Text key={h} fz={10} c={h === nowHour ? 'var(--cp-accent-text)' : 'dimmed'} fw={h === nowHour ? 800 : 500} ta="center">
                  {String(h).padStart(2, '0')}
                </Text>
              ))}
            </Box>
            {data.groups.map((g) => {
              const hours = hoursOf(g.group);
              return (
                <Box key={g.group} className="cp-outage-row">
                  <Group gap={6} wrap="nowrap">
                    <Text fz="sm" fw={700}>{g.group}</Text>
                    {g.points > 0 && (
                      <Badge size="xs" variant="light" color="indigo">
                        {t('{count} точ.', { count: g.points })}
                      </Badge>
                    )}
                  </Group>
                  {HOURS.map((h) => {
                    const off = hours.has(h);
                    return (
                      <button
                        key={h}
                        type="button"
                        className="cp-outage-cell"
                        data-off={off || undefined}
                        data-now={h === nowHour || undefined}
                        aria-label={t('Черга {group}, {hour}:00', { group: g.group, hour: h })}
                        aria-pressed={off}
                        onPointerDown={(e) => {
                          e.preventDefault();
                          (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
                          paint.current = { value: !off, touched: new Set() };
                          setCell(g.group, h, !off);
                        }}
                        onPointerEnter={() => paint.current && setCell(g.group, h, paint.current.value)}
                      >
                        {off ? <IconBoltOff size={12} /> : null}
                      </button>
                    );
                  })}
                </Box>
              );
            })}
          </Box>
        </ScrollArea>
      )}
      <Group gap="lg" mt="sm">
        <Group gap={6}>
          <Box className="cp-outage-cell" data-off style={{ width: 18, height: 14 }} />
          <Text fz="xs">{t('немає світла')}</Text>
        </Group>
        <Group gap={6}>
          <Box className="cp-outage-cell" style={{ width: 18, height: 14 }} />
          <Text fz="xs">{t('світло є')}</Text>
        </Group>
      </Group>
    </Paper>
  );
}
