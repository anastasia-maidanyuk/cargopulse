'use client';

import { Badge, Box, Button, Center, Group, Loader, Paper, ScrollArea, SimpleGrid, Stack, Text, ThemeIcon, Title, UnstyledButton } from '@mantine/core';
import {
  IconAlertTriangle,
  IconBoltOff,
  IconCircleCheck,
  IconClockExclamation,
  IconMapPinOff,
  IconPackageExport,
  IconPhotoExclamation,
  IconRoad,
  IconRosetteDiscountCheck,
  IconTruckDelivery,
  IconWeight,
} from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PageHeader } from '@/components/page-header';
import { StatCard } from '@/components/stat-card';
import { TripStatusBadge } from '@/components/status-badge';
import type { MapTrip } from '@/components/trips-map';
import { api } from '@/lib/api';
import { formatDate, formatNumber, formatTime, issuesText } from '@/lib/labels';
import type { ActiveAlert, OrderStatus, TripDetails } from '@/lib/types';
import { t } from '@/lib/i18n';

// Leaflet needs the browser, so the map is loaded only on the client
const TripsMap = dynamic(() => import('@/components/trips-map'), {
  ssr: false,
  loading: () => (
    <Center h="100%">
      <Loader />
    </Center>
  ),
});

interface DashboardTrip extends TripDetails {
  line: [number, number][];
  lineSource: 'osrm' | 'haversine';
}

interface Dashboard {
  date: string;
  depot: { latitude: number; longitude: number };
  kpis: {
    ordersToday: number;
    deliveredToday: number;
    tripsToday: number;
    tripsInProgress: number;
    distanceTodayKm: number;
    onTimeRateMonth: number | null;
    avgLoadMonth: number | null;
  };
  attention: {
    proofs: { total: number; items: { id: string; orderNumber: string; tripId: string | null; issues: string[] | null }[] };
    delayed: { total: number; items: { id: string; number: string; pointName: string; tripId: string | null }[] };
    unassignedTomorrow: { total: number; items: { id: string; number: string; pointName: string; city: string }[] };
    overloaded: { tripId: string; routeName: string | null; weightKg: number; capacityKg: number }[];
    newOrdersTomorrow: number;
  };
  risks: {
    alertsMode: 'api' | 'demo';
    feedError: string | null;
    alerts: ActiveAlert[];
    outageStops: { tripId: string; orderId: string; number: string; pointName: string; plannedArrivalAt: string | null }[];
  };
  trips: DashboardTrip[];
}

// Distinct colours of routes on the map, from the brand palette
const ROUTE_COLORS = ['#6366F1', '#F43F5E', '#10B981', '#F59E0B', '#0EA5E9', '#8B5CF6'];

const SEGMENT: Partial<Record<OrderStatus, string>> = {
  delivered: '#10B981',
  delayed: '#F59E0B',
  cancelled: '#EF4444',
};

interface AttentionItem {
  key: string;
  color: string;
  icon: React.ReactNode;
  title: string;
  text: string;
  href: string;
}

function attentionItems(a: Dashboard['attention'], risks: Dashboard['risks']): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const o of risks.outageStops) {
    items.push({
      key: `outage-${o.orderId}`,
      color: 'yellow',
      icon: <IconBoltOff size={18} />,
      title: t('Без світла під час прибуття: {number}', { number: o.number }),
      text: t('{pointName}, прибуття ≈ {time}. Попередьте клієнта або змініть порядок зупинок', { pointName: o.pointName, time: formatTime(o.plannedArrivalAt) }),
      href: `/trips/${o.tripId}`,
    });
  }
  for (const p of a.proofs.items) {
    items.push({
      key: `proof-${p.id}`,
      color: 'red',
      icon: <IconPhotoExclamation size={18} />,
      title: t('Фото ТТН {orderNumber} потребує перевірки', { orderNumber: p.orderNumber }),
      text: issuesText(p.issues) || t('Автоматична перевірка не підтвердила документ'),
      href: '/proofs',
    });
  }
  for (const d of a.delayed.items) {
    items.push({
      key: `delay-${d.id}`,
      color: 'orange',
      icon: <IconClockExclamation size={18} />,
      title: t('Затримка {number}', { number: d.number }),
      text: d.pointName,
      href: d.tripId ? `/trips/${d.tripId}` : '/orders',
    });
  }
  for (const o of a.overloaded) {
    items.push({
      key: `over-${o.tripId}`,
      color: 'orange',
      icon: <IconWeight size={18} />,
      title: t('Перевантаження рейсу №{tripId}', { tripId: o.tripId }),
      text: t('{value0}: {weightKg} з {capacityKg} кг', { value0: o.routeName ?? t('Без маршруту'), weightKg: formatNumber(o.weightKg), capacityKg: formatNumber(o.capacityKg) }),
      href: `/trips/${o.tripId}`,
    });
  }
  if (a.unassignedTomorrow.total > 0) {
    items.push({
      key: 'unassigned',
      color: 'indigo',
      icon: <IconMapPinOff size={18} />,
      title: t('{total} замовл. на завтра без маршруту', { total: a.unassignedTomorrow.total }),
      text: a.unassignedTomorrow.items.map((u) => `${u.pointName} (${u.city})`).join(', '),
      href: '/routes',
    });
  }
  if (a.newOrdersTomorrow > 0) {
    items.push({
      key: 'tomorrow',
      color: 'indigo',
      icon: <IconTruckDelivery size={18} />,
      title: t('Завтра {newOrdersTomorrow} нових замовлень', { newOrdersTomorrow: a.newOrdersTomorrow }),
      text: t('Сформуйте рейси, щоб водії заздалегідь отримали документи'),
      href: '/trips',
    });
  }
  return items;
}

export default function DashboardPage() {
  const router = useRouter();
  const [selected, setSelected] = useState<string | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api<Dashboard>('/dashboard'),
    // Driver actions arrive as notifications; a periodic refresh keeps the map current between them
    refetchInterval: 60_000,
  });

  if (isLoading || !data) {
    return (
      <Center py="xl">
        <Loader />
      </Center>
    );
  }

  const k = data.kpis;
  const attention = attentionItems(data.attention, data.risks);
  const mapTrips: MapTrip[] = data.trips.map((trip, i) => {
    const stops = trip.orders.filter((o, idx, all) => all.findIndex((x) => x.pointId === o.pointId) === idx);
    return {
      id: trip.id,
      label: `№${trip.id} · ${trip.routeName ?? t('Без маршруту')}`,
      color: ROUTE_COLORS[i % ROUTE_COLORS.length],
      line: trip.line,
      stops: stops.map((o) => ({ ...o, latitude: Number(o.latitude), longitude: Number(o.longitude) })),
    };
  });

  return (
    <Stack gap="lg">
      <PageHeader
        title={t('Диспетчерська')}
        description={t('Сьогодні {date} · рейсів {tripsToday}, у дорозі {tripsInProgress}', { date: formatDate(data.date), tripsToday: k.tripsToday, tripsInProgress: k.tripsInProgress })}
        actions={
          <Button component={Link} href="/trips" leftSection={<IconTruckDelivery size={18} />}>{t('Рейси й формування')}</Button>
        }
      />

      <SimpleGrid cols={{ base: 1, xs: 2, lg: 4 }}>
        <StatCard
          label={t('Доставлено сьогодні')}
          value={t('{deliveredToday} з {ordersToday}', { deliveredToday: k.deliveredToday, ordersToday: k.ordersToday })}
          hint={t('замовлень у сьогоднішніх рейсах')}
          color="emerald"
          icon={<IconPackageExport size={22} stroke={1.7} />}
        />
        <StatCard
          label={t('Рейсів сьогодні')}
          value={String(k.tripsToday)}
          hint={t('у дорозі {tripsInProgress}', { tripsInProgress: k.tripsInProgress })}
          color="indigo"
          icon={<IconTruckDelivery size={22} stroke={1.7} />}
        />
        <StatCard
          label={t('Пробіг сьогодні')}
          value={t('{distanceTodayKm} км', { distanceTodayKm: formatNumber(k.distanceTodayKm) })}
          hint={t('за маршрутами дорогами')}
          color="amber"
          icon={<IconRoad size={22} stroke={1.7} />}
        />
        <StatCard
          label={t('Вчасно за місяць')}
          value={k.onTimeRateMonth == null ? '—' : `${formatNumber(k.onTimeRateMonth)} %`}
          hint={k.avgLoadMonth == null ? t('без затримок') : t('сер. завантаження {avgLoadMonth} %', { avgLoadMonth: formatNumber(k.avgLoadMonth) })}
          color="violet"
          icon={<IconRosetteDiscountCheck size={22} stroke={1.7} />}
        />
      </SimpleGrid>

      <Box style={{ display: 'grid', gap: 'var(--mantine-spacing-lg)' }} className="cp-dispatch-grid">
        <Stack gap="lg">
          <Paper p="md">
            <Group justify="space-between" mb="sm">
              <Title order={2} fz="h5">{t('Потребує уваги')}</Title>
              {attention.length > 0 && (
                <Badge color="orange" variant="light">
                  {attention.length}
                </Badge>
              )}
            </Group>
            {attention.length === 0 ? (
              <Group gap="sm" py="sm">
                <ThemeIcon color="green" variant="light" radius="xl" size={36}>
                  <IconCircleCheck size={20} />
                </ThemeIcon>
                <div>
                  <Text fw={600} fz="sm">{t('Усе під контролем')}</Text>
                  <Text fz="xs" c="dimmed">{t('Немає затримок, перевантажень і фото на перевірці')}</Text>
                </div>
              </Group>
            ) : (
              <ScrollArea.Autosize mah={300} offsetScrollbars>
              <Stack gap={8}>
                {attention.map((a) => (
                  <UnstyledButton
                    key={a.key}
                    component={Link}
                    href={a.href}
                    p={10}
                    style={{ borderRadius: 12, background: 'var(--cp-soft)' }}
                  >
                    <Group gap="sm" wrap="nowrap" align="flex-start">
                      <ThemeIcon color={a.color} variant="light" radius="md" size={34}>
                        {a.icon}
                      </ThemeIcon>
                      <div style={{ minWidth: 0 }}>
                        <Text fw={600} fz="sm">
                          {a.title}
                        </Text>
                        <Text fz="xs" c="dimmed" lineClamp={2}>
                          {a.text}
                        </Text>
                      </div>
                    </Group>
                  </UnstyledButton>
                ))}
              </Stack>
              </ScrollArea.Autosize>
            )}
          </Paper>

          <Paper p="md">
            <Group justify="space-between" mb="sm">
              <Title order={2} fz="h5">{t('Рейси сьогодні')}</Title>
              <Badge color="indigo" variant="light">
                {data.trips.length}
              </Badge>
            </Group>
            {data.trips.length === 0 ? (
              <Stack gap="xs" align="flex-start" py="xs">
                <Text fz="sm" c="dimmed">{t('На сьогодні рейсів немає.')}</Text>
                <Button component={Link} href="/trips" variant="light" size="xs">{t('Сформувати рейси')}</Button>
              </Stack>
            ) : (
              <ScrollArea.Autosize mah={380} offsetScrollbars>
                <Stack gap={6}>
                  {data.trips.map((trip, i) => {
                    const done = trip.orders.filter((o) => o.status === 'delivered').length;
                    const color = ROUTE_COLORS[i % ROUTE_COLORS.length];
                    const active = selected === trip.id;
                    return (
                      <UnstyledButton
                        key={trip.id}
                        onClick={() => setSelected(active ? null : trip.id)}
                        onDoubleClick={() => router.push(`/trips/${trip.id}`)}
                        p={10}
                        style={{
                          borderRadius: 12,
                          background: active ? 'var(--cp-soft)' : undefined,
                          boxShadow: `inset 4px 0 0 ${color}`,
                        }}
                      >
                        <Group justify="space-between" wrap="nowrap" mb={4}>
                          <Text fw={700} fz="sm">
                            №{trip.id} · {trip.routeName ?? t('Без маршруту')}
                          </Text>
                          <TripStatusBadge status={trip.status} />
                        </Group>
                        <Group justify="space-between" wrap="nowrap" mb={6}>
                          <Text fz="xs" c="dimmed">
                            {trip.driverName ?? '—'} · {trip.vehicleModel ?? '—'}
                          </Text>
                          <Text fz="xs" c="dimmed">
                            {formatNumber(trip.distanceKm)}{' '}{t('км')}{trip.plannedReturnAt ? ` · ≈ ${formatTime(trip.plannedReturnAt)}` : ''}
                          </Text>
                        </Group>
                        <Group gap={4} wrap="nowrap">
                          {trip.orders.map((o) => (
                            <Box
                              key={o.id}
                              h={6}
                              style={{
                                flex: 1,
                                borderRadius: 3,
                                background: SEGMENT[o.status] ?? (o.status === 'in_transit' ? color : 'var(--cp-muted)'),
                                opacity: o.status === 'in_transit' ? 0.45 : 1,
                              }}
                            />
                          ))}
                        </Group>
                        <Group justify="space-between" mt={6}>
                          <Text fz="xs" c="dimmed">{t('Доставлено')}{' '}{done}{' '}{t('з')}{' '}{trip.orders.length}
                          </Text>
                          <Text component={Link} href={`/trips/${trip.id}`} fz="xs" c="var(--cp-accent-text)" fw={600}>{t('Відкрити рейс →')}</Text>
                        </Group>
                      </UnstyledButton>
                    );
                  })}
                </Stack>
              </ScrollArea.Autosize>
            )}
          </Paper>
        </Stack>

        <Paper p={0} className="cp-map" style={{ overflow: 'hidden', minHeight: 560, height: '100%' }}>
          <Box h="100%" mih={560} pos="relative">
            <TripsMap depot={data.depot} trips={mapTrips} selectedId={selected} onSelect={(id) => setSelected(id === selected ? null : id)} />
            <Paper
              pos="absolute"
              top={12}
              right={12}
              px="sm"
              py={6}
              style={{ zIndex: 500, fontSize: 12 }}
            >
              <Group gap="md">
                <Legend color="#10B981" label={t('доставлено')} />
                <Legend color="#6366F1" label={t('в дорозі')} />
                <Legend color="#F59E0B" label={t('затримка')} />
                <Legend color="#94A3B8" label={t('заплановано')} />
                {data.risks.alerts.length > 0 && <Legend color="#fff" ring="#E11D48" label={t('тривога')} />}
                {data.risks.outageStops.length > 0 && <Legend color="#fff" ring="#F59E0B" label={t('без світла')} />}
              </Group>
            </Paper>
            {data.trips.some((trip) => trip.lineSource === 'haversine') && (
              <Paper pos="absolute" bottom={12} left={12} px="sm" py={6} style={{ zIndex: 500 }}>
                <Group gap={6}>
                  <IconAlertTriangle size={14} color="var(--mantine-color-orange-6)" />
                  <Text fz="xs">{t('Сервіс маршрутів недоступний: частину ліній показано по прямій')}</Text>
                </Group>
              </Paper>
            )}
          </Box>
        </Paper>
      </Box>
    </Stack>
  );
}

function Legend({ color, label, ring = '#fff' }: { color: string; label: string; ring?: string }) {
  return (
    <Group gap={6} wrap="nowrap">
      <Box w={10} h={10} style={{ borderRadius: 5, background: color, border: `2px solid ${ring}` }} />
      <Text fz="xs">{label}</Text>
    </Group>
  );
}
