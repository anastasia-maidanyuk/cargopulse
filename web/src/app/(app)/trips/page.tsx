'use client';

import { Alert, Button, Group, List, Modal, Select, Stack, Text } from '@mantine/core';
import { DateInput, DatePickerInput, TimeInput } from '@mantine/dates';
import { IconAlertTriangle, IconRoute } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAuth } from '@/components/auth-provider';
import { type Column, DataTable } from '@/components/data-table';
import { LoadBar } from '@/components/load-bar';
import { PageHeader } from '@/components/page-header';
import { SearchInput } from '@/components/search-input';
import { TripStatusBadge } from '@/components/status-badge';
import { usePagedList } from '@/hooks/use-paged-list';
import { api } from '@/lib/api';
import { formatDate, formatDateTime, formatNumber, toOptions, TRIP_STATUS } from '@/lib/labels';
import { notifyError } from '@/lib/notify';
import type { GenerateTripsResult, Trip } from '@/lib/types';
import { t } from '@/lib/i18n';

const toIso = (d: string | Date | null) => (d ? dayjs(d).format('YYYY-MM-DD') : undefined);

export default function TripsPage() {
  const router = useRouter();
  const { user } = useAuth();
  const isManager = user?.role !== 'driver';
  const [status, setStatus] = useState<string | null>(null);
  const [range, setRange] = useState<[string | null, string | null]>([null, null]);
  const list = usePagedList<Trip>('trips', { status, dateFrom: toIso(range[0]), dateTo: toIso(range[1]) });
  const [generating, setGenerating] = useState(false);

  const columns: Column<Trip>[] = [
    { key: 'id', title: t('Рейс'), render: (trip) => <Text fw={600}>№{trip.id}</Text> },
    { key: 'departure', title: t('Виїзд'), render: (trip) => formatDateTime(trip.departureAt) },
    { key: 'route', title: t('Маршрут'), render: (trip) => trip.routeName ?? '—' },
    ...(isManager ? [{ key: 'driver', title: t('Водій'), render: (trip: Trip) => trip.driverName ?? '—' }] : []),
    {
      key: 'vehicle',
      title: t('Транспорт|одиниця'),
      render: (trip) => (trip.vehicleModel ? `${trip.vehicleModel} · ${trip.licensePlate}` : '—'),
    },
    { key: 'orders', title: t('Зупинок'), align: 'center', render: (trip) => trip.ordersCount },
    { key: 'load', title: t('Завантаження'), render: (trip) => <LoadBar weight={trip.totalWeightKg} capacity={trip.capacityKg} /> },
    { key: 'distance', title: t('Км'), align: 'right', render: (trip) => formatNumber(trip.distanceKm) },
    { key: 'status', title: t('Статус'), render: (trip) => <TripStatusBadge status={trip.status} /> },
  ];

  return (
    <>
      <PageHeader
        title={isManager ? t('Рейси') : t('Мої рейси')}
        description={isManager ? t('Рейси формуються з нових замовлень за постійними маршрутами') : t('Рейси, призначені вам')}
        actions={
          isManager && (
            <Button leftSection={<IconRoute size={18} />} onClick={() => setGenerating(true)}>{t('Сформувати рейси')}</Button>
          )
        }
      />
      <Group mb="md" align="flex-end">
        {isManager && <SearchInput value={list.search} onChange={list.setSearch} placeholder={t('Маршрут, водій або номер авто')} />}
        <Select data={toOptions(TRIP_STATUS)} value={status} onChange={setStatus} clearable placeholder={t('Усі статуси')} w={{ base: '100%', sm: 170 }} />
        <DatePickerInput
          type="range"
          value={range}
          onChange={(v) => setRange(v as [string | null, string | null])}
          placeholder={t('Період')}
          valueFormat="DD.MM.YYYY"
          clearable
          w={{ base: '100%', sm: 240 }}
        />
      </Group>
      <DataTable
        columns={columns}
        rows={list.data?.items}
        loading={list.isLoading}
        total={list.data?.total}
        page={list.page}
        pageSize={list.pageSize}
        onPageChange={list.setPage}
        onRowClick={(trip) => router.push(`/trips/${trip.id}`)}
        emptyText={t('Рейсів не знайдено')}
      />
      <Modal opened={generating} onClose={() => setGenerating(false)} title={t('Формування рейсів')} size="md">
        {generating && <GenerateTrips onOpenTrip={(id) => router.push(`/trips/${id}`)} />}
      </Modal>
    </>
  );
}

function GenerateTrips({ onOpenTrip }: { onOpenTrip: (id: string) => void }) {
  const queryClient = useQueryClient();
  const [date, setDate] = useState<string | null>(dayjs().add(1, 'day').format('YYYY-MM-DD'));
  const [time, setTime] = useState('09:00');

  const generate = useMutation({
    mutationFn: () => api<GenerateTripsResult>('/trips/generate', { method: 'POST', body: { date, departureTime: time } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      queryClient.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (e) => notifyError(e),
  });
  const result = generate.data;

  return (
    <Stack>
      <Text fz="sm" c="dimmed">{t('Нові замовлення на обрану дату будуть згруповані за постійними маршрутами. Якщо рейс на цю дату вже існує, замовлення додадуться до нього.')}</Text>
      <Group grow>
        <DateInput label={t('Дата доставки')} valueFormat="DD.MM.YYYY" value={date} onChange={setDate} />
        <TimeInput label={t('Час виїзду')} value={time} onChange={(e) => setTime(e.currentTarget.value)} />
      </Group>
      <Button onClick={() => generate.mutate()} loading={generate.isPending} disabled={!date || !time}>{t('Сформувати')}</Button>

      {result && (
        <Stack gap="xs">
          {result.trips.length === 0 ? (
            <Alert color="gray">{t('На {date} немає нових замовлень для розподілу.', { date: formatDate(result.date) })}</Alert>
          ) : (
            <Alert color="green" title={t('Розподілено замовлень: {count}', { count: result.trips.reduce((s, trip) => s + trip.ordersAdded, 0) })}>
              <List size="sm" spacing={4}>
                {result.trips.map((trip) => (
                  <List.Item key={trip.tripId}>
                    <Text
                      span
                      fz="sm"
                      c="indigo"
                      style={{ cursor: 'pointer', textDecoration: 'underline' }}
                      onClick={() => onOpenTrip(trip.tripId)}
                    >
                      {trip.routeName}
                    </Text>{' '}
                    — {trip.created ? t('новий рейс') : t('доповнено рейс')} №{trip.tripId}: +{trip.ordersAdded}{' '}{t('зам.,')}{' '}{formatNumber(trip.distanceKm)}{' '}{t('км')}{trip.overloaded && (
                      <Text span c="red" fz="sm" fw={600}>
                        {' '}{t('· перевантаження (')}{formatNumber(trip.totalWeightKg)}{' '}{t('кг)')}</Text>
                    )}
                  </List.Item>
                ))}
              </List>
            </Alert>
          )}
          {result.unassignedOrders > 0 && (
            <Alert color="orange" icon={<IconAlertTriangle size={18} />}>{t('Замовлень без маршруту:')}{' '}{result.unassignedOrders}{t('. Додайте їхні точки доставки до маршрутів.')}</Alert>
          )}
          {result.driverUnavailableRoutes.length > 0 && (
            <Alert color="red" icon={<IconAlertTriangle size={18} />}>{t('Пропущено маршрути, водій яких не може виконувати рейс (посвідчення прострочене або обліковий запис деактивовано):')}{' '}{result.driverUnavailableRoutes.join(', ')}.
            </Alert>
          )}
          {result.skippedRoutes.length > 0 && (
            <Alert color="orange" icon={<IconAlertTriangle size={18} />}>{t('Пропущено маршрути без водія або транспорту:')}{' '}{result.skippedRoutes.join(', ')}.
            </Alert>
          )}
        </Stack>
      )}
    </Stack>
  );
}
