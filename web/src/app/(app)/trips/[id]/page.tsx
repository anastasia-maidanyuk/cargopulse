'use client';

import { Anchor, Badge, Button, Card, Center, Group, Loader, Paper, SimpleGrid, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { modals } from '@mantine/modals';
import { IconAlertTriangle, IconArrowLeft, IconBoltOff, IconBrandGoogleMaps, IconBuildingWarehouse, IconCheck, IconClock, IconFileText, IconPlayerPlay } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useAuth } from '@/components/auth-provider';
import { LoadBar } from '@/components/load-bar';
import { ProofStatusBadge, ProofUpload } from '@/components/proof-upload';
import { OrderStatusBadge, TripStatusBadge } from '@/components/status-badge';
import { openDocument, TripDocuments, useTripDocuments } from '@/components/trip-documents';
import { api, ApiError } from '@/lib/api';
import { DISTANCE_SOURCE_LABELS, formatDateTime, formatDuration, formatHours, formatNumber, formatTime, regionName } from '@/lib/labels';
import { notifyError, notifySuccess } from '@/lib/notify';
import type { OrderStatus, Proof, TripDetails, TripStatus, TripStop } from '@/lib/types';
import { t } from '@/lib/i18n';

function googleMapsUrl(trip: TripDetails) {
  const depot = `${trip.depot.latitude},${trip.depot.longitude}`;
  const stops = trip.orders.filter((o) => o.status !== 'cancelled');
  const waypoints = [...new Set(stops.map((o) => `${o.latitude},${o.longitude}`))].join('|');
  const params = new URLSearchParams({ api: '1', origin: depot, destination: depot, travelmode: 'driving' });
  if (waypoints) params.set('waypoints', waypoints);
  return `https://www.google.com/maps/dir/?${params}`;
}

export default function TripPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const isManager = user?.role !== 'driver';
  const queryClient = useQueryClient();

  const { data: trip, isLoading, error } = useQuery({ queryKey: ['trips', 'detail', id], queryFn: () => api<TripDetails>(`/trips/${id}`) });
  const { data: docs = [] } = useTripDocuments(id);
  // Newest first, so the first proof of an order is its latest photo
  const { data: proofs = [] } = useQuery({ queryKey: ['proofs', 'trip', id], queryFn: () => api<Proof[]>('/proofs', { query: { tripId: id } }) });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['trips'] });
    queryClient.invalidateQueries({ queryKey: ['orders'] });
    queryClient.invalidateQueries({ queryKey: ['vehicles'] });
  };
  const changeTrip = useMutation({
    mutationFn: (status: TripStatus) => api<TripDetails>(`/trips/${id}/status`, { method: 'PATCH', body: { status } }),
    onSuccess: (data) => {
      queryClient.setQueryData(['trips', 'detail', id], data);
      refresh();
      notifySuccess(t('Статус рейсу оновлено'));
    },
    onError: (e) => notifyError(e),
  });
  const changeOrder = useMutation({
    mutationFn: ({ orderId, status }: { orderId: string; status: OrderStatus }) =>
      api(`/orders/${orderId}/status`, { method: 'PATCH', body: { status } }),
    onSuccess: () => {
      refresh();
      notifySuccess(t('Статус зупинки оновлено'));
    },
    onError: (e) => notifyError(e),
  });

  if (isLoading)
    return (
      <Center py="xl">
        <Loader />
      </Center>
    );
  if (error || !trip)
    return (
      <Paper p="xl">
        <Text>{error instanceof ApiError && error.status === 404 ? t('Рейс не знайдено') : t('Не вдалося завантажити рейс')}</Text>
      </Paper>
    );

  const confirm = (status: TripStatus, title: string, text: string, color?: string) =>
    modals.openConfirmModal({
      title,
      children: <Text fz="sm">{text}</Text>,
      labels: { confirm: t('Підтвердити'), cancel: t('Скасувати') },
      confirmProps: { color },
      onConfirm: () => changeTrip.mutate(status),
    });

  const delivered = trip.orders.filter((o) => o.status === 'delivered').length;

  return (
    <Stack>
      <Anchor component={Link} href="/trips" fz="sm">
        <Group gap={4}>
          <IconArrowLeft size={16} />{' '}{t('До списку рейсів')}</Group>
      </Anchor>

      <Group justify="space-between" align="flex-start">
        <div>
          <Group gap="sm">
            <Title order={1} fz={{ base: 'h3', sm: 'h2' }}>{t('Рейс №')}{trip.id}
            </Title>
            <TripStatusBadge status={trip.status} />
          </Group>
          <Text c="dimmed" fz="sm" mt={4}>
            {trip.routeName ?? t('Без маршруту')}{' '}{t('· виїзд')}{' '}{formatDateTime(trip.departureAt)}
            {trip.alertMinutes > 0 && ` · ${t('під тривогою {duration}', { duration: formatDuration(trip.alertMinutes) })}`}
          </Text>
        </div>
        <Group gap="xs">
          <Button component="a" href={googleMapsUrl(trip)} target="_blank" variant="default" leftSection={<IconBrandGoogleMaps size={18} />}>{t('Маршрут на карті')}</Button>
          {trip.status === 'planned' && (
            <Button
              leftSection={<IconPlayerPlay size={18} />}
              loading={changeTrip.isPending}
              onClick={() => confirm('in_progress', t('Почати рейс?'), t('Усі заплановані замовлення перейдуть у статус «В дорозі».'))}
            >{t('Почати рейс')}</Button>
          )}
          {trip.status === 'in_progress' && (
            <Button
              color="green"
              leftSection={<IconCheck size={18} />}
              loading={changeTrip.isPending}
              onClick={() =>
                confirm('completed', t('Завершити рейс?'), t('Недоставлені замовлення отримають статус «Затримано», транспорт стане вільним.'), 'green')
              }
            >{t('Завершити рейс')}</Button>
          )}
          {isManager && trip.status === 'planned' && (
            <Button
              variant="light"
              color="red"
              onClick={() => confirm('cancelled', t('Скасувати рейс?'), t('Замовлення повернуться до статусу «Нове» і їх можна буде запланувати знову.'), 'red')}
            >{t('Скасувати')}</Button>
          )}
        </Group>
      </Group>

      <SimpleGrid cols={{ base: 2, md: 4 }}>
        <Stat label={t('Водій')} value={trip.driverName ?? '—'} />
        <Stat label={t('Транспорт|одиниця')} value={trip.vehicleModel ? `${trip.vehicleModel} · ${trip.licensePlate}` : '—'} />
        <Stat
          label={t('Відстань (склад → точки → склад)')}
          value={t('{distanceKm} км · {durationMin}', { distanceKm: formatNumber(trip.distanceKm), durationMin: formatDuration(trip.durationMin) })}
          hint={`${DISTANCE_SOURCE_LABELS[trip.distanceSource]}${trip.straightDistanceKm != null && trip.distanceSource === 'osrm' ? t('; по прямій {straightDistanceKm} км', { straightDistanceKm: formatNumber(trip.straightDistanceKm) }) : ''}${trip.plannedReturnAt ? t('; повернення ≈ {plannedReturnAt}', { plannedReturnAt: formatTime(trip.plannedReturnAt) }) : ''}`}
        />
        <Card withBorder padding="sm">
          <Text fz="xs" c="dimmed" mb={4}>{t('Завантаження')}</Text>
          <LoadBar weight={trip.totalWeightKg} capacity={trip.capacityKg} />
        </Card>
      </SimpleGrid>

      <TripDocuments tripId={trip.id} tripStatus={trip.status} canGenerate={isManager} />

      <Group justify="space-between" mt="sm">
        <Title order={2} fz="h4">{t('Зупинки')}</Title>
        <Badge color="green" size="lg">{t('Доставлено')}{' '}{delivered}{' '}{t('з')}{' '}{trip.orders.length}
        </Badge>
      </Group>

      <Stack gap="xs">
        <StopRow
          index={0}
          title={t('Склад')}
          subtitle={t('Початок і кінець рейсу')}
          hint={t('Виїзд {departureAt}{value1}', { departureAt: formatTime(trip.departureAt), value1: trip.plannedReturnAt ? t(' · повернення ≈ {plannedReturnAt}', { plannedReturnAt: formatTime(trip.plannedReturnAt) }) : '' })}
          icon={<IconBuildingWarehouse size={18} />}
        />
        {trip.orders.map((o, i) => {
          const canAct = trip.status === 'in_progress' && (o.status === 'in_transit' || o.status === 'delayed');
          const proof = proofs.find((p) => p.orderId === o.id);
          const waybill = docs.find((d) => d.type === 'waybill' && d.orderId === o.id);
          // A new photo is needed until one is approved or while the last one waits for the manager
          const canUpload =
            trip.status === 'in_progress' &&
            ['in_transit', 'delayed', 'delivered'].includes(o.status) &&
            (!proof || proof.status === 'rejected');
          return (
            <StopRow
              key={o.id}
              index={i + 1}
              title={`${o.pointName} · ${o.clientName}`}
              subtitle={t('{city}, {address} · {number} · {weightKg} кг, {places} місц.{value5}', { city: o.city, address: o.address, number: o.number, weightKg: formatNumber(o.weightKg), places: o.places, value5: o.comment ? ` · ${o.comment}` : '' })}
              hint={
                o.plannedArrivalAt
                  ? t('Прибуття ≈ {plannedArrivalAt} · {legDistanceKm} км, {legDurationMin} {value3}', { plannedArrivalAt: formatTime(o.plannedArrivalAt), legDistanceKm: formatNumber(o.legDistanceKm), legDurationMin: formatDuration(o.legDurationMin), value3: i === 0 ? t('від складу') : t('від попередньої зупинки') })
                  : undefined
              }
              warnings={<StopRisks stop={o} />}
              right={
                <Group gap="xs" wrap="wrap" justify="flex-end">
                  <OrderStatusBadge status={o.status} />
                  {proof && <ProofStatusBadge proof={proof} />}
                  {waybill && (
                    <Button size="compact-sm" variant="subtle" leftSection={<IconFileText size={14} />} onClick={() => openDocument(waybill)}>{t('ТТН')}</Button>
                  )}
                  {canUpload && <ProofUpload orderId={o.id} label={proof ? t('Нове фото') : t('Фото ТТН')} />}
                  {canAct && (
                    <Button
                      size="compact-sm"
                      color="green"
                      loading={changeOrder.isPending && changeOrder.variables?.orderId === o.id}
                      onClick={() => changeOrder.mutate({ orderId: o.id, status: 'delivered' })}
                    >{t('Доставлено')}</Button>
                  )}
                  {canAct && o.status === 'in_transit' && (
                    <Button
                      size="compact-sm"
                      variant="light"
                      color="orange"
                      leftSection={<IconClock size={14} />}
                      onClick={() => changeOrder.mutate({ orderId: o.id, status: 'delayed' })}
                    >{t('Затримка')}</Button>
                  )}
                </Group>
              }
            />
          );
        })}
      </Stack>
    </Stack>
  );
}

/** Wartime risks at the stop: air-raid alert in its region and the power outage schedule. */
function StopRisks({ stop }: { stop: TripStop }) {
  if (!stop.alertActive && stop.outagePeriods.length === 0) return null;
  return (
    <Group gap={6} mt={6}>
      {stop.alertActive && (
        <Badge color="red" variant="filled" leftSection={<IconAlertTriangle size={12} />}>
          {t('Тривога: {region}', { region: regionName(stop.region) })}
        </Badge>
      )}
      {stop.outagePeriods.length > 0 && (
        <Badge
          color={stop.outageAtArrival ? 'orange' : 'yellow'}
          variant={stop.outageAtArrival ? 'filled' : 'light'}
          leftSection={<IconBoltOff size={12} />}
          style={{ textTransform: 'none' }}
        >
          {stop.outageAtArrival
            ? t('Під час прибуття немає світла: {hours}', { hours: formatHours(stop.outagePeriods) })
            : t('Відключення: {hours}', { hours: formatHours(stop.outagePeriods) })}
        </Badge>
      )}
    </Group>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card withBorder padding="sm">
      <Text fz="xs" c="dimmed" mb={4}>
        {label}
      </Text>
      <Text fw={600} fz="sm">
        {value}
      </Text>
      {hint && (
        <Text fz="xs" c="dimmed" mt={2}>
          {hint}
        </Text>
      )}
    </Card>
  );
}

function StopRow({
  index,
  title,
  subtitle,
  hint,
  warnings,
  icon,
  right,
}: {
  index: number;
  title: string;
  subtitle: string;
  hint?: string;
  warnings?: React.ReactNode;
  icon?: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <Paper px="md" py="sm">
      <Group justify="space-between" wrap="wrap" gap="sm">
        {/* At least 260 px for the stop text: on a phone the buttons wrap below it instead of squeezing it */}
        <Group gap="sm" wrap="nowrap" style={{ minWidth: 0, flex: '1 1 260px' }}>
          <ThemeIcon radius="xl" size={32} variant={icon ? 'light' : 'filled'} color={icon ? 'gray' : 'indigo'}>
            {icon ?? <Text fz="sm" fw={700}>{index}</Text>}
          </ThemeIcon>
          <div style={{ minWidth: 0 }}>
            <Text fw={500} fz="sm">
              {title}
            </Text>
            <Text fz="xs" c="dimmed">
              {subtitle}
            </Text>
            {hint && (
              <Text fz="xs" c="var(--cp-accent-text)" mt={2}>
                {hint}
              </Text>
            )}
            {warnings}
          </div>
        </Group>
        {right}
      </Group>
    </Paper>
  );
}
