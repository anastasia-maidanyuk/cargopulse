'use client';

import { BarChart } from '@mantine/charts';
import { Button, Group, Menu, Paper, SegmentedControl, SimpleGrid, Skeleton, Tabs, Text, Title } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import {
  IconChevronDown,
  IconCircleCheck,
  IconClockExclamation,
  IconDownload,
  IconFileSpreadsheet,
  IconFileTypePdf,
  IconGauge,
  IconPackage,
  IconPackageExport,
  IconRoad,
  IconTruckDelivery,
  IconWeight,
} from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useState } from 'react';
import { type Column, DataTable } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { StatCard, type StatColor } from '@/components/stat-card';
import { TripStatusBadge } from '@/components/status-badge';
import { api, downloadFile } from '@/lib/api';
import { formatDate, formatDateTime, formatNumber, VEHICLE_STATUS } from '@/lib/labels';
import { notifyError } from '@/lib/notify';
import type { TripStatus, VehicleStatus } from '@/lib/types';
import { t } from '@/lib/i18n';

interface Summary {
  ordersTotal: number;
  byStatus: Record<string, number>;
  delivered: number;
  deliveredOnTime: number;
  onTimeRate: number | null;
  cancelled: number;
  totalWeightKg: number;
  tripsTotal: number;
  tripsCompleted: number;
  distanceKm: number;
  avgLoadPercent: number | null;
}
interface DynamicsRow {
  period: string;
  planned: number;
  delivered: number;
  cancelled: number;
}
interface DriverRow {
  driverId: string;
  driverName: string;
  trips: number;
  distanceKm: number;
  delivered: number;
  delayed: number;
  onTimeRate: number | null;
}
interface VehicleRow {
  vehicleId: string;
  model: string;
  licensePlate: string;
  trips: number;
  distanceKm: number;
  avgLoadPercent: number | null;
  mileageKm: number;
  status: VehicleStatus;
}
interface TripRow {
  tripId: string;
  departureAt: string;
  routeName: string | null;
  driverName: string | null;
  vehicle: string | null;
  stops: number;
  delivered: number;
  distanceKm: number | null;
  loadPercent: number | null;
  status: TripStatus;
}

type GroupBy = 'day' | 'week' | 'month';
const fmt = (d: dayjs.Dayjs) => d.format('YYYY-MM-DD');
const percent = (v: number | null) => (v === null ? '—' : `${formatNumber(v)} %`);

const today = dayjs();
const presets = () => [
  { value: [fmt(today.startOf('week')), fmt(today.endOf('week'))] as [string, string], label: t('Цей тиждень') },
  { value: [fmt(today.startOf('month')), fmt(today.endOf('month'))] as [string, string], label: t('Цей місяць') },
  {
    value: [fmt(today.subtract(1, 'month').startOf('month')), fmt(today.subtract(1, 'month').endOf('month'))] as [string, string],
    label: t('Минулий місяць'),
  },
  { value: [fmt(today.subtract(29, 'day')), fmt(today)] as [string, string], label: t('Останні 30 днів') },
  { value: [fmt(today.startOf('year')), fmt(today)] as [string, string], label: t('З початку року') },
];

function useReport<T>(name: string, period: { from: string; to: string }, extra: Record<string, string> = {}) {
  return useQuery({
    queryKey: ['reports', name, period, extra],
    queryFn: () => api<T>(`/reports/${name}`, { query: { ...period, ...extra } }),
  });
}

export default function ReportsPage() {
  const [range, setRange] = useState<[string | null, string | null]>(presets()[1].value);
  const [groupBy, setGroupBy] = useState<GroupBy>('day');
  const [exporting, setExporting] = useState<'xlsx' | 'pdf' | null>(null);

  // Keep showing the last complete period while the user is picking the second date
  const [period, setPeriod] = useState({ from: presets()[1].value[0], to: presets()[1].value[1] });
  const onRangeChange = (value: [string | null, string | null]) => {
    setRange(value);
    if (value[0] && value[1]) setPeriod({ from: value[0], to: value[1] });
  };

  const summary = useReport<Summary>('summary', period);
  const dynamics = useReport<DynamicsRow[]>('orders-dynamics', period, { groupBy });
  const drivers = useReport<DriverRow[]>('drivers', period);
  const vehicles = useReport<VehicleRow[]>('vehicles', period);
  const trips = useReport<TripRow[]>('trips', period);

  const exportReport = async (format: 'xlsx' | 'pdf') => {
    setExporting(format);
    try {
      await downloadFile('/reports/export', { ...period, format }, `cargopulse-report.${format}`);
    } catch (e) {
      notifyError(e);
    } finally {
      setExporting(null);
    }
  };

  const s = summary.data;
  const icon = (I: typeof IconPackage) => <I size={22} stroke={1.7} />;
  const cards: { label: string; value: string | undefined; hint: string | undefined; color: StatColor; icon: React.ReactNode }[] = [
    { label: t('Замовлень'), value: s && formatNumber(s.ordersTotal), hint: s && t('скасовано {cancelled}', { cancelled: s.cancelled }), color: 'indigo', icon: icon(IconPackage) },
    { label: t('Доставлено'), value: s && formatNumber(s.delivered), hint: s && t('з них вчасно {deliveredOnTime}', { deliveredOnTime: s.deliveredOnTime }), color: 'sky', icon: icon(IconPackageExport) },
    { label: t('Доставлено вчасно'), value: s && percent(s.onTimeRate), hint: t('без жодної затримки'), color: 'emerald', icon: icon(IconCircleCheck) },
    { label: t('Вага вантажу'), value: s && t('{totalWeightKg} кг', { totalWeightKg: formatNumber(s.totalWeightKg) }), hint: t('без скасованих'), color: 'violet', icon: icon(IconWeight) },
    { label: t('Рейсів'), value: s && formatNumber(s.tripsTotal), hint: s && t('завершено {tripsCompleted}', { tripsCompleted: s.tripsCompleted }), color: 'coral', icon: icon(IconTruckDelivery) },
    { label: t('Пробіг'), value: s && t('{distanceKm} км', { distanceKm: formatNumber(s.distanceKm) }), hint: t('за всіма рейсами'), color: 'amber', icon: icon(IconRoad) },
    { label: t('Сер. завантаження авто'), value: s && percent(s.avgLoadPercent), hint: t('вага / вантажопідйомність'), color: 'sky', icon: icon(IconGauge) },
    { label: t('Затримано зараз'), value: s && formatNumber(s.byStatus.delayed ?? 0), hint: t('потребують уваги'), color: 'amber', icon: icon(IconClockExclamation) },
  ];

  const chartData =
    dynamics.data?.map((d) => ({
      ...d,
      label: groupBy === 'month' ? dayjs(d.period).format('MM.YYYY') : groupBy === 'week' ? t('тиж. {value0}', { value0: dayjs(d.period).format('DD.MM') }) : dayjs(d.period).format('DD.MM'),
    })) ?? [];

  const driverColumns: Column<DriverRow & { id: string }>[] = [
    { key: 'name', title: t('Водій'), render: (d) => <Text fw={500}>{d.driverName}</Text> },
    { key: 'trips', title: t('Рейсів'), align: 'right', render: (d) => d.trips },
    { key: 'distance', title: t('Пробіг, км'), align: 'right', render: (d) => formatNumber(d.distanceKm) },
    { key: 'delivered', title: t('Доставлено'), align: 'right', render: (d) => d.delivered },
    { key: 'delayed', title: t('Затримано'), align: 'right', render: (d) => d.delayed },
    { key: 'onTime', title: t('Вчасно'), align: 'right', render: (d) => percent(d.onTimeRate) },
  ];
  const vehicleColumns: Column<VehicleRow & { id: string }>[] = [
    { key: 'model', title: t('Транспорт|одиниця'), render: (v) => <Text fw={500}>{v.model}</Text> },
    { key: 'plate', title: t('Номер'), render: (v) => <Text ff="monospace" fz="sm">{v.licensePlate}</Text> },
    { key: 'trips', title: t('Рейсів'), align: 'right', render: (v) => v.trips },
    { key: 'distance', title: t('Пробіг за період, км'), align: 'right', render: (v) => formatNumber(v.distanceKm) },
    { key: 'load', title: t('Сер. завантаження'), align: 'right', render: (v) => percent(v.avgLoadPercent) },
    { key: 'status', title: t('Статус'), render: (v) => VEHICLE_STATUS[v.status]?.label ?? v.status },
  ];
  const tripColumns: Column<TripRow & { id: string }>[] = [
    { key: 'id', title: '№', render: (trip) => trip.tripId },
    { key: 'departure', title: t('Виїзд'), render: (trip) => formatDateTime(trip.departureAt) },
    { key: 'route', title: t('Маршрут'), render: (trip) => trip.routeName ?? '—' },
    { key: 'driver', title: t('Водій'), render: (trip) => trip.driverName ?? '—' },
    { key: 'stops', title: t('Доставлено'), align: 'right', render: (trip) => `${trip.delivered} / ${trip.stops}` },
    { key: 'distance', title: t('Км'), align: 'right', render: (trip) => formatNumber(trip.distanceKm) },
    { key: 'load', title: t('Завант.'), align: 'right', render: (trip) => percent(trip.loadPercent) },
    { key: 'status', title: t('Статус'), render: (trip) => <TripStatusBadge status={trip.status} /> },
  ];

  return (
    <>
      <PageHeader
        title={t('Звіти')}
        description={t('Аналітика за період {from} — {to}', { from: formatDate(period.from), to: formatDate(period.to) })}
        actions={
          <Menu position="bottom-end" width={220}>
            <Menu.Target>
              <Button leftSection={<IconDownload size={18} />} rightSection={<IconChevronDown size={16} />} loading={exporting !== null}>{t('Експорт')}</Button>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item leftSection={<IconFileSpreadsheet size={18} color="var(--mantine-color-green-7)" />} onClick={() => exportReport('xlsx')}>{t('Excel (усі таблиці)')}</Menu.Item>
              <Menu.Item leftSection={<IconFileTypePdf size={18} color="var(--mantine-color-red-7)" />} onClick={() => exportReport('pdf')}>{t('PDF-звіт')}</Menu.Item>
            </Menu.Dropdown>
          </Menu>
        }
      />

      <Group mb="lg" align="flex-end">
        <DatePickerInput
          type="range"
          label={t('Період')}
          value={range}
          onChange={(v) => onRangeChange(v as [string | null, string | null])}
          presets={presets()}
          valueFormat="DD.MM.YYYY"
          allowSingleDateInRange
          w={{ base: '100%', sm: 260 }}
        />
        <div>
          <Text fz="sm" fw={500} mb={4}>{t('Групування')}</Text>
          <SegmentedControl
            value={groupBy}
            onChange={(v) => setGroupBy(v as GroupBy)}
            data={[
              { value: 'day', label: t('Дні') },
              { value: 'week', label: t('Тижні') },
              { value: 'month', label: t('Місяці') },
            ]}
          />
        </div>
      </Group>

      <SimpleGrid cols={{ base: 2, md: 4 }} mb="lg">
        {cards.map((c) => (
          <StatCard key={c.label} label={c.label} value={c.value} hint={c.hint} color={c.color} icon={c.icon} />
        ))}
      </SimpleGrid>

      <Paper p="md" mb="lg">
        <Title order={2} fz="h5" mb="md">{t('Динаміка замовлень')}</Title>
        {dynamics.isLoading ? (
          <Skeleton h={260} />
        ) : (
          <BarChart
            h={260}
            data={chartData}
            dataKey="label"
            series={[
              { name: 'planned', label: t('Заплановано'), color: 'indigo.6' },
              { name: 'delivered', label: t('Доставлено'), color: 'coral.5' },
            ]}
            withLegend
            legendProps={{ verticalAlign: 'top', height: 36 }}
            barProps={{ radius: [4, 4, 0, 0] }}
            gridAxis="x"
            strokeDasharray="0"
            gridColor="gray.2"
            tickLine="none"
            yAxisProps={{ allowDecimals: false, width: 30 }}
            barChartProps={{ barGap: 2 }}
          />
        )}
      </Paper>

      <Tabs defaultValue="drivers" keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="drivers">{t('Водії')}</Tabs.Tab>
          <Tabs.Tab value="vehicles">{t('Транспорт')}</Tabs.Tab>
          <Tabs.Tab value="trips">{t('Рейси')}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="drivers">
          <DataTable columns={driverColumns} rows={drivers.data?.map((d) => ({ ...d, id: d.driverId }))} loading={drivers.isLoading} emptyText={t('Немає активних водіїв')} />
        </Tabs.Panel>
        <Tabs.Panel value="vehicles">
          <DataTable columns={vehicleColumns} rows={vehicles.data?.map((v) => ({ ...v, id: v.vehicleId }))} loading={vehicles.isLoading} emptyText={t('Транспорту немає')} />
        </Tabs.Panel>
        <Tabs.Panel value="trips">
          <DataTable columns={tripColumns} rows={trips.data?.map((trip) => ({ ...trip, id: trip.tripId }))} loading={trips.isLoading} emptyText={t('Рейсів за період немає')} />
        </Tabs.Panel>
      </Tabs>
    </>
  );
}
