'use client';

import { Anchor, Badge, Button, Card, Center, Group, Loader, Paper, SimpleGrid, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { modals } from '@mantine/modals';
import { IconArrowLeft, IconBrandGoogleMaps, IconBuildingWarehouse, IconCheck, IconClock, IconPlayerPlay } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useAuth } from '@/components/auth-provider';
import { LoadBar } from '@/components/load-bar';
import { OrderStatusBadge, TripStatusBadge } from '@/components/status-badge';
import { api, ApiError } from '@/lib/api';
import { formatDateTime, formatNumber } from '@/lib/labels';
import { notifyError, notifySuccess } from '@/lib/notify';
import type { OrderStatus, TripDetails, TripStatus } from '@/lib/types';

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
      notifySuccess('Статус рейсу оновлено');
    },
    onError: (e) => notifyError(e),
  });
  const changeOrder = useMutation({
    mutationFn: ({ orderId, status }: { orderId: string; status: OrderStatus }) =>
      api(`/orders/${orderId}/status`, { method: 'PATCH', body: { status } }),
    onSuccess: () => {
      refresh();
      notifySuccess('Статус зупинки оновлено');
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
        <Text>{error instanceof ApiError && error.status === 404 ? 'Рейс не знайдено' : 'Не вдалося завантажити рейс'}</Text>
      </Paper>
    );

  const confirm = (status: TripStatus, title: string, text: string, color?: string) =>
    modals.openConfirmModal({
      title,
      children: <Text fz="sm">{text}</Text>,
      labels: { confirm: 'Підтвердити', cancel: 'Скасувати' },
      confirmProps: { color },
      onConfirm: () => changeTrip.mutate(status),
    });

  const delivered = trip.orders.filter((o) => o.status === 'delivered').length;

  return (
    <Stack>
      <Anchor component={Link} href="/trips" fz="sm">
        <Group gap={4}>
          <IconArrowLeft size={16} /> До списку рейсів
        </Group>
      </Anchor>

      <Group justify="space-between" align="flex-start">
        <div>
          <Group gap="sm">
            <Title order={1} fz={{ base: 'h3', sm: 'h2' }}>
              Рейс №{trip.id}
            </Title>
            <TripStatusBadge status={trip.status} />
          </Group>
          <Text c="dimmed" fz="sm" mt={4}>
            {trip.routeName ?? 'Без маршруту'} · виїзд {formatDateTime(trip.departureAt)}
          </Text>
        </div>
        <Group gap="xs">
          <Button component="a" href={googleMapsUrl(trip)} target="_blank" variant="default" leftSection={<IconBrandGoogleMaps size={18} />}>
            Маршрут на карті
          </Button>
          {trip.status === 'planned' && (
            <Button
              leftSection={<IconPlayerPlay size={18} />}
              loading={changeTrip.isPending}
              onClick={() => confirm('in_progress', 'Почати рейс?', 'Усі заплановані замовлення перейдуть у статус «В дорозі».')}
            >
              Почати рейс
            </Button>
          )}
          {trip.status === 'in_progress' && (
            <Button
              color="green"
              leftSection={<IconCheck size={18} />}
              loading={changeTrip.isPending}
              onClick={() =>
                confirm('completed', 'Завершити рейс?', 'Недоставлені замовлення отримають статус «Затримано», транспорт стане вільним.', 'green')
              }
            >
              Завершити рейс
            </Button>
          )}
          {isManager && trip.status === 'planned' && (
            <Button
              variant="light"
              color="red"
              onClick={() => confirm('cancelled', 'Скасувати рейс?', 'Замовлення повернуться до статусу «Нове» і їх можна буде запланувати знову.', 'red')}
            >
              Скасувати
            </Button>
          )}
        </Group>
      </Group>

      <SimpleGrid cols={{ base: 2, md: 4 }}>
        <Stat label="Водій" value={trip.driverName ?? '—'} />
        <Stat label="Транспорт" value={trip.vehicleModel ? `${trip.vehicleModel} · ${trip.licensePlate}` : '—'} />
        <Stat label="Відстань (склад → точки → склад)" value={`${formatNumber(trip.distanceKm)} км`} />
        <Card withBorder padding="sm">
          <Text fz="xs" c="dimmed" mb={4}>
            Завантаження
          </Text>
          <LoadBar weight={trip.totalWeightKg} capacity={trip.capacityKg} />
        </Card>
      </SimpleGrid>

      <Group justify="space-between" mt="sm">
        <Title order={2} fz="h4">
          Зупинки
        </Title>
        <Badge color="green" size="lg">
          Доставлено {delivered} з {trip.orders.length}
        </Badge>
      </Group>

      <Stack gap="xs">
        <StopRow index={0} title="Склад" subtitle="Початок і кінець рейсу" icon={<IconBuildingWarehouse size={18} />} />
        {trip.orders.map((o, i) => {
          const canAct = trip.status === 'in_progress' && (o.status === 'in_transit' || o.status === 'delayed');
          return (
            <StopRow
              key={o.id}
              index={i + 1}
              title={`${o.pointName} · ${o.clientName}`}
              subtitle={`${o.city}, ${o.address} · ${o.number} · ${formatNumber(o.weightKg)} кг, ${o.places} місц.${o.comment ? ` · ${o.comment}` : ''}`}
              right={
                <Group gap="xs" wrap="nowrap">
                  <OrderStatusBadge status={o.status} />
                  {canAct && (
                    <Button
                      size="compact-sm"
                      color="green"
                      loading={changeOrder.isPending && changeOrder.variables?.orderId === o.id}
                      onClick={() => changeOrder.mutate({ orderId: o.id, status: 'delivered' })}
                    >
                      Доставлено
                    </Button>
                  )}
                  {canAct && o.status === 'in_transit' && (
                    <Button
                      size="compact-sm"
                      variant="light"
                      color="orange"
                      leftSection={<IconClock size={14} />}
                      onClick={() => changeOrder.mutate({ orderId: o.id, status: 'delayed' })}
                    >
                      Затримка
                    </Button>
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

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card withBorder padding="sm">
      <Text fz="xs" c="dimmed" mb={4}>
        {label}
      </Text>
      <Text fw={600} fz="sm">
        {value}
      </Text>
    </Card>
  );
}

function StopRow({
  index,
  title,
  subtitle,
  icon,
  right,
}: {
  index: number;
  title: string;
  subtitle: string;
  icon?: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <Paper px="md" py="sm">
      <Group justify="space-between" wrap="wrap" gap="sm">
        <Group gap="sm" wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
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
          </div>
        </Group>
        {right}
      </Group>
    </Paper>
  );
}
