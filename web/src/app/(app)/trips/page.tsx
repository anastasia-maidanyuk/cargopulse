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
    { key: 'id', title: 'Рейс', render: (t) => <Text fw={600}>№{t.id}</Text> },
    { key: 'departure', title: 'Виїзд', render: (t) => formatDateTime(t.departureAt) },
    { key: 'route', title: 'Маршрут', render: (t) => t.routeName ?? '—' },
    ...(isManager ? [{ key: 'driver', title: 'Водій', render: (t: Trip) => t.driverName ?? '—' }] : []),
    {
      key: 'vehicle',
      title: 'Транспорт',
      render: (t) => (t.vehicleModel ? `${t.vehicleModel} · ${t.licensePlate}` : '—'),
    },
    { key: 'orders', title: 'Зупинок', align: 'center', render: (t) => t.ordersCount },
    { key: 'load', title: 'Завантаження', render: (t) => <LoadBar weight={t.totalWeightKg} capacity={t.capacityKg} /> },
    { key: 'distance', title: 'Км', align: 'right', render: (t) => formatNumber(t.distanceKm) },
    { key: 'status', title: 'Статус', render: (t) => <TripStatusBadge status={t.status} /> },
  ];

  return (
    <>
      <PageHeader
        title={isManager ? 'Рейси' : 'Мої рейси'}
        description={isManager ? 'Рейси формуються з нових замовлень за постійними маршрутами' : 'Рейси, призначені вам'}
        actions={
          isManager && (
            <Button leftSection={<IconRoute size={18} />} onClick={() => setGenerating(true)}>
              Сформувати рейси
            </Button>
          )
        }
      />
      <Group mb="md" align="flex-end">
        {isManager && <SearchInput value={list.search} onChange={list.setSearch} placeholder="Маршрут, водій або номер авто" />}
        <Select data={toOptions(TRIP_STATUS)} value={status} onChange={setStatus} clearable placeholder="Усі статуси" w={{ base: '100%', sm: 170 }} />
        <DatePickerInput
          type="range"
          value={range}
          onChange={(v) => setRange(v as [string | null, string | null])}
          placeholder="Період"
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
        onRowClick={(t) => router.push(`/trips/${t.id}`)}
        emptyText="Рейсів не знайдено"
      />
      <Modal opened={generating} onClose={() => setGenerating(false)} title="Формування рейсів" size="md">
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
      <Text fz="sm" c="dimmed">
        Нові замовлення на обрану дату будуть згруповані за постійними маршрутами. Якщо рейс на цю дату вже існує, замовлення
        додадуться до нього.
      </Text>
      <Group grow>
        <DateInput label="Дата доставки" valueFormat="DD.MM.YYYY" value={date} onChange={setDate} />
        <TimeInput label="Час виїзду" value={time} onChange={(e) => setTime(e.currentTarget.value)} />
      </Group>
      <Button onClick={() => generate.mutate()} loading={generate.isPending} disabled={!date || !time}>
        Сформувати
      </Button>

      {result && (
        <Stack gap="xs">
          {result.trips.length === 0 ? (
            <Alert color="gray">На {formatDate(result.date)} немає нових замовлень для розподілу.</Alert>
          ) : (
            <Alert color="green" title={`Розподілено замовлень: ${result.trips.reduce((s, t) => s + t.ordersAdded, 0)}`}>
              <List size="sm" spacing={4}>
                {result.trips.map((t) => (
                  <List.Item key={t.tripId}>
                    <Text
                      span
                      fz="sm"
                      c="indigo"
                      style={{ cursor: 'pointer', textDecoration: 'underline' }}
                      onClick={() => onOpenTrip(t.tripId)}
                    >
                      {t.routeName}
                    </Text>{' '}
                    — {t.created ? 'новий рейс' : 'доповнено рейс'} №{t.tripId}: +{t.ordersAdded} зам., {formatNumber(t.distanceKm)} км
                    {t.overloaded && (
                      <Text span c="red" fz="sm" fw={600}>
                        {' '}
                        · перевантаження ({formatNumber(t.totalWeightKg)} кг)
                      </Text>
                    )}
                  </List.Item>
                ))}
              </List>
            </Alert>
          )}
          {result.unassignedOrders > 0 && (
            <Alert color="orange" icon={<IconAlertTriangle size={18} />}>
              Замовлень без маршруту: {result.unassignedOrders}. Додайте їхні точки доставки до маршрутів.
            </Alert>
          )}
          {result.skippedRoutes.length > 0 && (
            <Alert color="orange" icon={<IconAlertTriangle size={18} />}>
              Пропущено маршрути без водія або транспорту: {result.skippedRoutes.join(', ')}.
            </Alert>
          )}
        </Stack>
      )}
    </Stack>
  );
}
