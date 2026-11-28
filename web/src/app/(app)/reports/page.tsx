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
const PRESETS = [
  { value: [fmt(today.startOf('week')), fmt(today.endOf('week'))] as [string, string], label: 'Цей тиждень' },
  { value: [fmt(today.startOf('month')), fmt(today.endOf('month'))] as [string, string], label: 'Цей місяць' },
  {
    value: [fmt(today.subtract(1, 'month').startOf('month')), fmt(today.subtract(1, 'month').endOf('month'))] as [string, string],
    label: 'Минулий місяць',
  },
  { value: [fmt(today.subtract(29, 'day')), fmt(today)] as [string, string], label: 'Останні 30 днів' },
  { value: [fmt(today.startOf('year')), fmt(today)] as [string, string], label: 'З початку року' },
];

function useReport<T>(name: string, period: { from: string; to: string }, extra: Record<string, string> = {}) {
  return useQuery({
    queryKey: ['reports', name, period, extra],
    queryFn: () => api<T>(`/reports/${name}`, { query: { ...period, ...extra } }),
  });
}

export default function ReportsPage() {
  const [range, setRange] = useState<[string | null, string | null]>(PRESETS[1].value);
  const [groupBy, setGroupBy] = useState<GroupBy>('day');
  const [exporting, setExporting] = useState<'xlsx' | 'pdf' | null>(null);

  // Keep showing the last complete period while the user is picking the second date
  const [period, setPeriod] = useState({ from: PRESETS[1].value[0], to: PRESETS[1].value[1] });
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
    { label: 'Замовлень', value: s && formatNumber(s.ordersTotal), hint: s && `скасовано ${s.cancelled}`, color: 'indigo', icon: icon(IconPackage) },
    { label: 'Доставлено', value: s && formatNumber(s.delivered), hint: s && `з них вчасно ${s.deliveredOnTime}`, color: 'sky', icon: icon(IconPackageExport) },
    { label: 'Доставлено вчасно', value: s && percent(s.onTimeRate), hint: 'без жодної затримки', color: 'emerald', icon: icon(IconCircleCheck) },
    { label: 'Вага вантажу', value: s && `${formatNumber(s.totalWeightKg)} кг`, hint: 'без скасованих', color: 'violet', icon: icon(IconWeight) },
    { label: 'Рейсів', value: s && formatNumber(s.tripsTotal), hint: s && `завершено ${s.tripsCompleted}`, color: 'coral', icon: icon(IconTruckDelivery) },
    { label: 'Пробіг', value: s && `${formatNumber(s.distanceKm)} км`, hint: 'за всіма рейсами', color: 'amber', icon: icon(IconRoad) },
    { label: 'Сер. завантаження авто', value: s && percent(s.avgLoadPercent), hint: 'вага / вантажопідйомність', color: 'sky', icon: icon(IconGauge) },
    { label: 'Затримано зараз', value: s && formatNumber(s.byStatus.delayed ?? 0), hint: 'потребують уваги', color: 'amber', icon: icon(IconClockExclamation) },
  ];

  const chartData =
    dynamics.data?.map((d) => ({
      ...d,
      label: groupBy === 'month' ? dayjs(d.period).format('MM.YYYY') : groupBy === 'week' ? `тиж. ${dayjs(d.period).format('DD.MM')}` : dayjs(d.period).format('DD.MM'),
    })) ?? [];

  const driverColumns: Column<DriverRow & { id: string }>[] = [
    { key: 'name', title: 'Водій', render: (d) => <Text fw={500}>{d.driverName}</Text> },
    { key: 'trips', title: 'Рейсів', align: 'right', render: (d) => d.trips },
    { key: 'distance', title: 'Пробіг, км', align: 'right', render: (d) => formatNumber(d.distanceKm) },
    { key: 'delivered', title: 'Доставлено', align: 'right', render: (d) => d.delivered },
    { key: 'delayed', title: 'Затримано', align: 'right', render: (d) => d.delayed },
    { key: 'onTime', title: 'Вчасно', align: 'right', render: (d) => percent(d.onTimeRate) },
  ];
  const vehicleColumns: Column<VehicleRow & { id: string }>[] = [
    { key: 'model', title: 'Транспорт', render: (v) => <Text fw={500}>{v.model}</Text> },
    { key: 'plate', title: 'Номер', render: (v) => <Text ff="monospace" fz="sm">{v.licensePlate}</Text> },
    { key: 'trips', title: 'Рейсів', align: 'right', render: (v) => v.trips },
    { key: 'distance', title: 'Пробіг за період, км', align: 'right', render: (v) => formatNumber(v.distanceKm) },
    { key: 'load', title: 'Сер. завантаження', align: 'right', render: (v) => percent(v.avgLoadPercent) },
    { key: 'status', title: 'Статус', render: (v) => VEHICLE_STATUS[v.status]?.label ?? v.status },
  ];
  const tripColumns: Column<TripRow & { id: string }>[] = [
    { key: 'id', title: '№', render: (t) => t.tripId },
    { key: 'departure', title: 'Виїзд', render: (t) => formatDateTime(t.departureAt) },
    { key: 'route', title: 'Маршрут', render: (t) => t.routeName ?? '—' },
    { key: 'driver', title: 'Водій', render: (t) => t.driverName ?? '—' },
    { key: 'stops', title: 'Доставлено', align: 'right', render: (t) => `${t.delivered} / ${t.stops}` },
    { key: 'distance', title: 'Км', align: 'right', render: (t) => formatNumber(t.distanceKm) },
    { key: 'load', title: 'Завант.', align: 'right', render: (t) => percent(t.loadPercent) },
    { key: 'status', title: 'Статус', render: (t) => <TripStatusBadge status={t.status} /> },
  ];

  return (
    <>
      <PageHeader
        title="Звіти"
        description={`Аналітика за період ${formatDate(period.from)} — ${formatDate(period.to)}`}
        actions={
          <Menu position="bottom-end" width={220}>
            <Menu.Target>
              <Button leftSection={<IconDownload size={18} />} rightSection={<IconChevronDown size={16} />} loading={exporting !== null}>
                Експорт
              </Button>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item leftSection={<IconFileSpreadsheet size={18} color="var(--mantine-color-green-7)" />} onClick={() => exportReport('xlsx')}>
                Excel (усі таблиці)
              </Menu.Item>
              <Menu.Item leftSection={<IconFileTypePdf size={18} color="var(--mantine-color-red-7)" />} onClick={() => exportReport('pdf')}>
                PDF-звіт
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        }
      />

      <Group mb="lg" align="flex-end">
        <DatePickerInput
          type="range"
          label="Період"
          value={range}
          onChange={(v) => onRangeChange(v as [string | null, string | null])}
          presets={PRESETS}
          valueFormat="DD.MM.YYYY"
          allowSingleDateInRange
          w={{ base: '100%', sm: 260 }}
        />
        <div>
          <Text fz="sm" fw={500} mb={4}>
            Групування
          </Text>
          <SegmentedControl
            value={groupBy}
            onChange={(v) => setGroupBy(v as GroupBy)}
            data={[
              { value: 'day', label: 'Дні' },
              { value: 'week', label: 'Тижні' },
              { value: 'month', label: 'Місяці' },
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
        <Title order={2} fz="h5" mb="md">
          Динаміка замовлень
        </Title>
        {dynamics.isLoading ? (
          <Skeleton h={260} />
        ) : (
          <BarChart
            h={260}
            data={chartData}
            dataKey="label"
            series={[
              { name: 'planned', label: 'Заплановано', color: 'indigo.6' },
              { name: 'delivered', label: 'Доставлено', color: 'coral.5' },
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
          <Tabs.Tab value="drivers">Водії</Tabs.Tab>
          <Tabs.Tab value="vehicles">Транспорт</Tabs.Tab>
          <Tabs.Tab value="trips">Рейси</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="drivers">
          <DataTable columns={driverColumns} rows={drivers.data?.map((d) => ({ ...d, id: d.driverId }))} loading={drivers.isLoading} emptyText="Немає активних водіїв" />
        </Tabs.Panel>
        <Tabs.Panel value="vehicles">
          <DataTable columns={vehicleColumns} rows={vehicles.data?.map((v) => ({ ...v, id: v.vehicleId }))} loading={vehicles.isLoading} emptyText="Транспорту немає" />
        </Tabs.Panel>
        <Tabs.Panel value="trips">
          <DataTable columns={tripColumns} rows={trips.data?.map((t) => ({ ...t, id: t.tripId }))} loading={trips.isLoading} emptyText="Рейсів за період немає" />
        </Tabs.Panel>
      </Tabs>
    </>
  );
}
