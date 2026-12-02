'use client';

import {
  Anchor,
  Button,
  Divider,
  Drawer,
  Group,
  Modal,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  Timeline,
} from '@mantine/core';
import { DateInput, DatePickerInput } from '@mantine/dates';
import { useForm } from '@mantine/form';
import { modals } from '@mantine/modals';
import { IconPlus } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import Link from 'next/link';
import { useState } from 'react';
import { useAuth } from '@/components/auth-provider';
import { type Column, DataTable } from '@/components/data-table';
import { ClientSelect, PointSelect } from '@/components/entity-select';
import { FormButtons } from '@/components/form-buttons';
import { PageHeader } from '@/components/page-header';
import { SearchInput } from '@/components/search-input';
import { OrderStatusBadge } from '@/components/status-badge';
import { useCrud } from '@/hooks/use-crud';
import { usePagedList } from '@/hooks/use-paged-list';
import { api } from '@/lib/api';
import { formatDate, formatDateTime, formatNumber, ORDER_STATUS, toOptions } from '@/lib/labels';
import { notifyError, notifySuccess } from '@/lib/notify';
import type { Order, OrderDetails, OrderStatus } from '@/lib/types';
import { t } from '@/lib/i18n';

const toIso = (d: string | Date | null) => (d ? dayjs(d).format('YYYY-MM-DD') : undefined);

export default function OrdersPage() {
  const { user } = useAuth();
  const isManager = user?.role !== 'driver';
  const [status, setStatus] = useState<string | null>(null);
  const [clientId, setClientId] = useState<string | null>(null);
  const [range, setRange] = useState<[string | null, string | null]>([null, null]);
  const list = usePagedList<Order>('orders', { status, clientId, dateFrom: toIso(range[0]), dateTo: toIso(range[1]) });
  const [creating, setCreating] = useState(false);
  const [openedId, setOpenedId] = useState<string | null>(null);

  const columns: Column<Order>[] = [
    {
      key: 'number',
      title: t('Номер'),
      render: (o) => (
        <Text fw={600} ff="monospace" style={{ whiteSpace: 'nowrap' }}>
          {o.number}
        </Text>
      ),
    },
    {
      key: 'client',
      title: t('Клієнт і точка'),
      render: (o) => (
        <div>
          <Text fw={500}>{o.clientName}</Text>
          <Text fz="xs" c="dimmed">
            {o.pointName} · {o.city}
          </Text>
        </div>
      ),
    },
    { key: 'date', title: t('Дата доставки'), render: (o) => formatDate(o.plannedDate) },
    {
      key: 'cargo',
      title: t('Вантаж'),
      render: (o) => (
        <Text fz="sm">
          {formatNumber(o.weightKg)}{' '}{t('кг ·')}{' '}{formatNumber(o.volumeM3)}{' '}{t('м³ ·')}{' '}{o.places}{' '}{t('місц.')}</Text>
      ),
    },
    {
      key: 'trip',
      title: t('Рейс'),
      render: (o) =>
        o.tripId ? (
          <Anchor component={Link} href={`/trips/${o.tripId}`} onClick={(e) => e.stopPropagation()} fz="sm">
            №{o.tripId}
          </Anchor>
        ) : (
          <Text c="dimmed" fz="sm">
            —
          </Text>
        ),
    },
    { key: 'status', title: t('Статус'), render: (o) => <OrderStatusBadge status={o.status} /> },
  ];

  return (
    <>
      <PageHeader
        title={t('Замовлення')}
        description={t('Замовлення на доставку та їхній статус')}
        actions={
          isManager && (
            <Button leftSection={<IconPlus size={18} />} onClick={() => setCreating(true)}>{t('Нове замовлення')}</Button>
          )
        }
      />
      <Group mb="md" align="flex-end">
        <SearchInput value={list.search} onChange={list.setSearch} placeholder={t('Номер, клієнт або адреса')} />
        <Select data={toOptions(ORDER_STATUS)} value={status} onChange={setStatus} clearable placeholder={t('Усі статуси')} w={{ base: '100%', sm: 170 }} />
        {isManager && (
          <ClientSelect value={clientId} onChange={setClientId} clearable placeholder={t('Усі клієнти')} w={{ base: '100%', sm: 220 }} />
        )}
        <DatePickerInput
          type="range"
          value={range}
          onChange={(v) => setRange(v as [string | null, string | null])}
          placeholder={t('Період доставки')}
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
        onRowClick={(o) => setOpenedId(o.id)}
        emptyText={t('Замовлень не знайдено')}
      />
      <Modal opened={creating} onClose={() => setCreating(false)} title={t('Нове замовлення')} size="lg">
        {creating && <OrderForm order={null} onDone={() => setCreating(false)} />}
      </Modal>
      <Drawer opened={openedId !== null} onClose={() => setOpenedId(null)} position="right" size="md" title={t('Замовлення')}>
        {openedId && <OrderDrawer id={openedId} isManager={isManager} onClose={() => setOpenedId(null)} />}
      </Drawer>
    </>
  );
}

function OrderForm({ order, onDone }: { order: OrderDetails | null; onDone: () => void }) {
  const { create, update } = useCrud<OrderDetails>('orders');
  const queryClient = useQueryClient();
  const form = useForm({
    // Each field is checked as soon as the user leaves it, not only when the form is saved
    validateInputOnBlur: true,
    initialValues: {
      clientId: order?.clientId ?? '',
      pointId: order?.pointId ?? '',
      plannedDate: order?.plannedDate ?? dayjs().add(1, 'day').format('YYYY-MM-DD'),
      weightKg: order?.weightKg ?? ('' as number | ''),
      volumeM3: order?.volumeM3 ?? ('' as number | ''),
      places: order?.places ?? 1,
      comment: order?.comment ?? '',
    },
    validate: {
      clientId: (v) => (v ? null : t('Оберіть клієнта')),
      pointId: (v) => (v ? null : t('Оберіть точку доставки')),
      plannedDate: (v) => (v ? null : t('Вкажіть дату')),
      weightKg: (v) => (v !== '' && v > 0 ? null : t('Вкажіть вагу')),
      volumeM3: (v) => (v !== '' && v > 0 ? null : t('Вкажіть об\'єм')),
      places: (v) => (v >= 1 ? null : t('Мінімум 1')),
    },
    onValuesChange: (values, previous) => {
      if (values.clientId !== previous.clientId) form.setFieldValue('pointId', '');
    },
  });

  const submit = form.onSubmit((v) => {
    const body = { ...v, comment: v.comment || null };
    const options = {
      onSuccess: () => {
        notifySuccess(order ? t('Зміни збережено') : t('Замовлення створено'));
        queryClient.invalidateQueries({ queryKey: ['orders'] });
        onDone();
      },
      onError: (e: unknown) => notifyError(e, form),
    };
    if (order) update.mutate({ id: order.id, body }, options);
    else create.mutate(body, options);
  });

  return (
    <form onSubmit={submit} noValidate>
      <Stack>
        <ClientSelect label={t('Клієнт')} withAsterisk {...form.getInputProps('clientId')} />
        <PointSelect label={t('Точка доставки')} withAsterisk clientId={form.values.clientId || null} {...form.getInputProps('pointId')} />
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <DateInput label={t('Дата доставки')} valueFormat="DD.MM.YYYY" minDate={dayjs().format('YYYY-MM-DD')} withAsterisk {...form.getInputProps('plannedDate')} />
          <NumberInput label={t('Кількість місць')} min={1} {...form.getInputProps('places')} />
          <NumberInput label={t('Вага, кг')} min={0.1} decimalScale={2} thousandSeparator=" " withAsterisk {...form.getInputProps('weightKg')} />
          <NumberInput label={t('Об\'єм, м³')} min={0.01} decimalScale={2} withAsterisk {...form.getInputProps('volumeM3')} />
        </SimpleGrid>
        <Textarea label={t('Коментар')} autosize minRows={2} maxLength={1000} {...form.getInputProps('comment')} />
        <FormButtons onCancel={onDone} loading={create.isPending || update.isPending} />
      </Stack>
    </form>
  );
}

const MANAGER_ACTIONS: Partial<Record<OrderStatus, OrderStatus[]>> = {
  new: ['cancelled'],
  planned: ['cancelled'],
  in_transit: ['delivered', 'delayed'],
  delayed: ['delivered', 'cancelled'],
};
const DRIVER_ACTIONS: Partial<Record<OrderStatus, OrderStatus[]>> = {
  in_transit: ['delivered', 'delayed'],
  delayed: ['delivered'],
};
const actionLabels = (): Partial<Record<OrderStatus, string>> => ({
  delivered: t('Доставлено'),
  delayed: t('Затримка'),
  cancelled: t('Скасувати'),
});

function OrderDrawer({ id, isManager, onClose }: { id: string; isManager: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const { remove } = useCrud<OrderDetails>('orders');
  const { data: order, isLoading } = useQuery({ queryKey: ['orders', 'detail', id], queryFn: () => api<OrderDetails>(`/orders/${id}`) });

  const changeStatus = useMutation({
    mutationFn: (status: OrderStatus) => api<OrderDetails>(`/orders/${id}/status`, { method: 'PATCH', body: { status } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      notifySuccess(t('Статус оновлено'));
    },
    onError: (e) => notifyError(e),
  });

  if (isLoading || !order) return <Text c="dimmed">{t('Завантаження…')}</Text>;
  if (editing) return <OrderForm order={order} onDone={() => setEditing(false)} />;

  const actions = (isManager ? MANAGER_ACTIONS : DRIVER_ACTIONS)[order.status] ?? [];
  const confirmStatus = (to: OrderStatus) =>
    to === 'cancelled'
      ? modals.openConfirmModal({
          title: t('Скасувати замовлення {number}?', { number: order.number }),
          children: <Text fz="sm">{t('Замовлення буде вилучено з рейсу. Скасування не можна відмінити.')}</Text>,
          labels: { confirm: t('Скасувати замовлення'), cancel: t('Ні') },
          confirmProps: { color: 'red' },
          onConfirm: () => changeStatus.mutate(to),
        })
      : changeStatus.mutate(to);

  return (
    <Stack>
      <Group justify="space-between">
        <Text fz="xl" fw={700} ff="monospace">
          {order.number}
        </Text>
        <OrderStatusBadge status={order.status} />
      </Group>

      <SimpleGrid cols={2} spacing="xs">
        <Info label={t('Клієнт')} value={order.clientName} />
        <Info label={t('Дата доставки')} value={formatDate(order.plannedDate)} />
        <Info label={t('Точка')} value={order.pointName} />
        <Info label={t('Адреса')} value={`${order.city}, ${order.address}`} />
        <Info label={t('Вантаж')} value={t('{weightKg} кг · {volumeM3} м³', { weightKg: formatNumber(order.weightKg), volumeM3: formatNumber(order.volumeM3) })} />
        <Info label={t('Місць')} value={String(order.places)} />
        <Info label={t('Рейс')} value={order.tripId ? `№${order.tripId}` : '—'} />
        <Info label={t('Доставлено')} value={formatDateTime(order.deliveredAt)} />
      </SimpleGrid>
      {order.comment && <Info label={t('Коментар')} value={order.comment} />}

      {(actions.length > 0 || (isManager && order.status === 'new')) && (
        <Group gap="xs">
          {actions.map((to) => (
            <Button
              key={to}
              size="xs"
              variant={to === 'cancelled' ? 'light' : 'filled'}
              color={to === 'cancelled' ? 'red' : to === 'delayed' ? 'orange' : to === 'delivered' ? 'green' : undefined}
              loading={changeStatus.isPending && changeStatus.variables === to}
              onClick={() => confirmStatus(to)}
            >
              {actionLabels()[to]}
            </Button>
          ))}
          {isManager && order.status === 'new' && (
            <>
              <Button size="xs" variant="default" onClick={() => setEditing(true)}>{t('Редагувати')}</Button>
              <Button
                size="xs"
                variant="subtle"
                color="red"
                onClick={() =>
                  modals.openConfirmModal({
                    title: t('Видалити замовлення {number}?', { number: order.number }),
                    labels: { confirm: t('Видалити'), cancel: t('Скасувати') },
                    confirmProps: { color: 'red' },
                    onConfirm: () =>
                      remove.mutate(order.id, {
                        onSuccess: () => {
                          notifySuccess(t('Замовлення видалено'));
                          onClose();
                        },
                        onError: (e) => notifyError(e),
                      }),
                  })
                }
              >{t('Видалити')}</Button>
            </>
          )}
        </Group>
      )}

      <Divider label={t('Історія статусів')} labelPosition="left" />
      <Timeline active={order.history.length - 1} bulletSize={14} lineWidth={2}>
        {order.history.map((h, i) => (
          <Timeline.Item key={i} title={<OrderStatusBadge status={h.toStatus} />}>
            <Text fz="xs" c="dimmed" mt={4}>
              {formatDateTime(h.changedAt)}
              {h.changedBy ? ` · ${h.changedBy}` : ''}
            </Text>
          </Timeline.Item>
        ))}
      </Timeline>
    </Stack>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <Text fz="xs" c="dimmed">
        {label}
      </Text>
      <Text fz="sm" fw={500}>
        {value}
      </Text>
    </div>
  );
}
