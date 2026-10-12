'use client';

import { ActionIcon, Badge, Button, Group, Modal, Paper, Select, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconArrowDown, IconArrowUp, IconPlus, IconX } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { type Column, DataTable } from '@/components/data-table';
import { DriverSelect, VehicleSelect } from '@/components/entity-select';
import { FormButtons } from '@/components/form-buttons';
import { PageHeader } from '@/components/page-header';
import { RowActions } from '@/components/row-actions';
import { SearchInput } from '@/components/search-input';
import { useCrud } from '@/hooks/use-crud';
import { usePagedList } from '@/hooks/use-paged-list';
import { api, type Page } from '@/lib/api';
import { formatNumber } from '@/lib/labels';
import { notifyError, notifySuccess } from '@/lib/notify';
import type { DeliveryPoint, Route, RouteDetails } from '@/lib/types';

type Editing = Route | 'new' | null;

export default function RoutesPage() {
  const list = usePagedList<Route>('routes');
  const { remove } = useCrud<Route>('routes');
  const [editing, setEditing] = useState<Editing>(null);

  const columns: Column<Route>[] = [
    { key: 'name', title: 'Маршрут', render: (r) => <Text fw={600}>{r.name}</Text> },
    {
      key: 'driver',
      title: 'Водій',
      render: (r) => r.driverName ?? <Badge color="orange">не призначено</Badge>,
    },
    {
      key: 'vehicle',
      title: 'Транспорт',
      render: (r) =>
        r.vehicleModel ? (
          <Text fz="sm">
            {r.vehicleModel} · <Text span ff="monospace" fz="sm">{r.licensePlate}</Text>
          </Text>
        ) : (
          <Badge color="orange">не призначено</Badge>
        ),
    },
    { key: 'points', title: 'Точок', align: 'center', render: (r) => <Badge color="gray">{r.pointsCount}</Badge> },
    { key: 'distance', title: 'Довжина, км', align: 'right', render: (r) => formatNumber(r.distanceKm) },
    {
      key: 'actions',
      title: '',
      align: 'right',
      render: (r) => (
        <RowActions
          onEdit={() => setEditing(r)}
          onDelete={() =>
            remove.mutate(r.id, { onSuccess: () => notifySuccess('Маршрут видалено'), onError: (e) => notifyError(e) })
          }
          deleteTitle={`Видалити маршрут «${r.name}»?`}
          deleteText="Точки маршруту залишаться в системі, але стануть непризначеними."
        />
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Маршрути"
        description="Постійні маршрути: водій, транспорт і порядок об’їзду точок"
        actions={
          <Button leftSection={<IconPlus size={18} />} onClick={() => setEditing('new')}>
            Новий маршрут
          </Button>
        }
      />
      <Group mb="md">
        <SearchInput value={list.search} onChange={list.setSearch} placeholder="Назва, водій або номер авто" />
      </Group>
      <DataTable
        columns={columns}
        rows={list.data?.items}
        loading={list.isLoading}
        total={list.data?.total}
        page={list.page}
        pageSize={list.pageSize}
        onPageChange={list.setPage}
        onRowClick={setEditing}
        emptyText="Маршрутів ще немає"
      />
      <Modal
        opened={editing !== null}
        onClose={() => setEditing(null)}
        title={editing && editing !== 'new' ? 'Редагування маршруту' : 'Новий маршрут'}
        size="xl"
      >
        {editing && <RouteEditor key={editing === 'new' ? 'new' : editing.id} routeId={editing === 'new' ? null : editing.id} onDone={() => setEditing(null)} />}
      </Modal>
    </>
  );
}

function RouteEditor({ routeId, onDone }: { routeId: string | null; onDone: () => void }) {
  const { data: route, isLoading } = useQuery({
    queryKey: ['routes', 'detail', routeId],
    queryFn: () => api<RouteDetails>(`/routes/${routeId}`),
    enabled: !!routeId,
  });
  if (routeId && (isLoading || !route)) return <Text c="dimmed">Завантаження…</Text>;
  return <RouteForm route={route ?? null} onDone={onDone} />;
}

interface SelectedPoint {
  id: string;
  name: string;
  city: string;
  address: string;
  clientName: string;
}

function RouteForm({ route, onDone }: { route: RouteDetails | null; onDone: () => void }) {
  const { create, update } = useCrud<RouteDetails>('routes');
  const [points, setPoints] = useState<SelectedPoint[]>(route?.points ?? []);
  const [pointsError, setPointsError] = useState<string | null>(null);

  // Points that are free or already belong to this route
  const { data: available } = useQuery({
    queryKey: ['points', 'options', 'for-route', route?.id ?? 'new'],
    queryFn: () => api<Page<DeliveryPoint>>('/points', { query: { pageSize: 100 } }),
  });
  const options =
    available?.items
      .filter((p) => (!p.routeId || p.routeId === route?.id) && !points.some((s) => s.id === p.id))
      .map((p) => ({ value: p.id, label: `${p.name} — ${p.city}, ${p.address}` })) ?? [];

  const form = useForm({
    initialValues: { name: route?.name ?? '', driverId: route?.driverId ?? null, vehicleId: route?.vehicleId ?? null },
    validate: { name: (v) => (v.trim().length >= 2 ? null : 'Вкажіть назву') },
  });

  const addPoint = (id: string | null) => {
    const p = available?.items.find((x) => x.id === id);
    if (!p) return;
    setPoints((prev) => [...prev, p]);
    setPointsError(null);
  };
  const move = (index: number, delta: number) =>
    setPoints((prev) => {
      const next = [...prev];
      [next[index], next[index + delta]] = [next[index + delta], next[index]];
      return next;
    });

  const submit = form.onSubmit((v) => {
    if (points.length === 0) {
      setPointsError('Додайте хоча б одну точку');
      return;
    }
    const body = { ...v, pointIds: points.map((p) => p.id) };
    const options = {
      onSuccess: () => {
        notifySuccess(route ? 'Маршрут збережено' : 'Маршрут створено');
        onDone();
      },
      onError: (e: unknown) => notifyError(e, form),
    };
    if (route) update.mutate({ id: route.id, body }, options);
    else create.mutate(body, options);
  });

  return (
    <form onSubmit={submit} noValidate>
      <Stack>
        <SimpleGrid cols={{ base: 1, sm: 3 }}>
          <TextInput label="Назва" placeholder="Київ — Південь" withAsterisk {...form.getInputProps('name')} />
          <DriverSelect label="Водій" clearable {...form.getInputProps('driverId')} />
          <VehicleSelect label="Транспорт" clearable {...form.getInputProps('vehicleId')} />
        </SimpleGrid>

        <div>
          <Text fz="sm" fw={500} mb={6}>
            Точки в порядку об’їзду
          </Text>
          <Stack gap={6}>
            {points.map((p, i) => (
              <Paper key={p.id} px="sm" py={8} bg="indigo.0">
                <Group justify="space-between" wrap="nowrap">
                  <Group gap="sm" wrap="nowrap">
                    <Badge circle size="lg" variant="filled">
                      {i + 1}
                    </Badge>
                    <div>
                      <Text fz="sm" fw={500}>
                        {p.name}
                      </Text>
                      <Text fz="xs" c="dimmed">
                        {p.clientName} · {p.city}, {p.address}
                      </Text>
                    </div>
                  </Group>
                  <Group gap={2} wrap="nowrap">
                    <ActionIcon variant="subtle" color="gray" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Вище">
                      <IconArrowUp size={16} />
                    </ActionIcon>
                    <ActionIcon variant="subtle" color="gray" disabled={i === points.length - 1} onClick={() => move(i, 1)} aria-label="Нижче">
                      <IconArrowDown size={16} />
                    </ActionIcon>
                    <ActionIcon variant="subtle" color="red" onClick={() => setPoints((prev) => prev.filter((x) => x.id !== p.id))} aria-label="Прибрати">
                      <IconX size={16} />
                    </ActionIcon>
                  </Group>
                </Group>
              </Paper>
            ))}
          </Stack>
          <Select
            mt="sm"
            searchable
            placeholder="+ Додати точку до маршруту"
            nothingFoundMessage="Вільних точок немає"
            data={options}
            value={null}
            onChange={addPoint}
            error={pointsError}
          />
          <Text fz="xs" c="dimmed" mt={4}>
            Показано лише точки, які ще не входять до інших маршрутів.
          </Text>
        </div>

        <FormButtons onCancel={onDone} loading={create.isPending || update.isPending} />
      </Stack>
    </form>
  );
}
