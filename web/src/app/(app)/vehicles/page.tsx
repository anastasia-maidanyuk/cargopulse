'use client';

import { Badge, Button, Group, Modal, NumberInput, Select, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { type Column, DataTable } from '@/components/data-table';
import { FormButtons } from '@/components/form-buttons';
import { PageHeader } from '@/components/page-header';
import { RowActions } from '@/components/row-actions';
import { SearchInput } from '@/components/search-input';
import { useCrud } from '@/hooks/use-crud';
import { usePagedList } from '@/hooks/use-paged-list';
import { formatNumber, toOptions, VEHICLE_STATUS, VEHICLE_TYPE_LABELS } from '@/lib/labels';
import { notifyError, notifySuccess } from '@/lib/notify';
import type { Vehicle, VehicleStatus, VehicleType } from '@/lib/types';
import { t } from '@/lib/i18n';

type Editing = Vehicle | 'new' | null;

export default function VehiclesPage() {
  const [status, setStatus] = useState<string | null>(null);
  const [type, setType] = useState<string | null>(null);
  const list = usePagedList<Vehicle>('vehicles', { status, type });
  const { remove } = useCrud<Vehicle>('vehicles');
  const [editing, setEditing] = useState<Editing>(null);

  const columns: Column<Vehicle>[] = [
    {
      key: 'model',
      title: t('Транспорт|одиниця'),
      render: (v) => (
        <div>
          <Text fw={500}>{v.model}</Text>
          <Text fz="xs" c="dimmed">
            {VEHICLE_TYPE_LABELS[v.type]}
          </Text>
        </div>
      ),
    },
    { key: 'plate', title: t('Номер'), render: (v) => <Text ff="monospace">{v.licensePlate}</Text> },
    { key: 'capacity', title: t('Вантажопідйомність, кг'), align: 'right', render: (v) => formatNumber(v.capacityKg) },
    { key: 'volume', title: t('Об\'єм, м³'), align: 'right', render: (v) => formatNumber(v.volumeM3) },
    { key: 'mileage', title: t('Пробіг, км'), align: 'right', render: (v) => formatNumber(v.mileageKm) },
    {
      key: 'status',
      title: t('Статус'),
      render: (v) => <Badge color={VEHICLE_STATUS[v.status].color}>{VEHICLE_STATUS[v.status].label}</Badge>,
    },
    {
      key: 'actions',
      title: '',
      align: 'right',
      render: (v) => (
        <RowActions
          onEdit={() => setEditing(v)}
          onDelete={() =>
            remove.mutate(v.id, { onSuccess: () => notifySuccess(t('Транспорт видалено')), onError: (e) => notifyError(e) })
          }
          deleteTitle={t('Видалити {model} ({licensePlate})?', { model: v.model, licensePlate: v.licensePlate })}
        />
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title={t('Транспорт')}
        description={t('Автопарк компанії')}
        actions={
          <Button leftSection={<IconPlus size={18} />} onClick={() => setEditing('new')}>{t('Додати транспорт')}</Button>
        }
      />
      <Group mb="md" align="flex-end">
        <SearchInput value={list.search} onChange={list.setSearch} placeholder={t('Модель, номер або VIN')} />
        <Select data={toOptions(VEHICLE_TYPE_LABELS)} value={type} onChange={setType} clearable placeholder={t('Усі типи')} w={{ base: '100%', sm: 200 }} />
        <Select data={toOptions(VEHICLE_STATUS)} value={status} onChange={setStatus} clearable placeholder={t('Усі статуси')} w={{ base: '100%', sm: 180 }} />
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
        emptyText={t('Транспорту не знайдено')}
      />
      <Modal
        opened={editing !== null}
        onClose={() => setEditing(null)}
        title={editing && editing !== 'new' ? t('Редагування транспорту') : t('Новий транспорт')}
        size="lg"
      >
        {editing && (
          <VehicleForm key={editing === 'new' ? 'new' : editing.id} vehicle={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />
        )}
      </Modal>
    </>
  );
}

function VehicleForm({ vehicle, onDone }: { vehicle: Vehicle | null; onDone: () => void }) {
  const { create, update } = useCrud<Vehicle>('vehicles');
  const form = useForm({
    // Each field is checked as soon as the user leaves it, not only when the form is saved
    validateInputOnBlur: true,
    initialValues: {
      model: vehicle?.model ?? '',
      licensePlate: vehicle?.licensePlate ?? '',
      vin: vehicle?.vin ?? '',
      type: (vehicle?.type ?? 'van') as VehicleType,
      status: (vehicle?.status ?? 'available') as VehicleStatus,
      capacityKg: vehicle?.capacityKg ?? ('' as number | ''),
      volumeM3: vehicle?.volumeM3 ?? ('' as number | ''),
      mileageKm: vehicle?.mileageKm ?? 0,
    },
    validate: {
      model: (v) => (v.trim().length >= 2 ? null : t('Мінімум 2 символи')),
      licensePlate: (v) => (/^[A-ZА-ЯІЇЄ]{2}\d{4}[A-ZА-ЯІЇЄ]{2}$/i.test(v.trim()) ? null : t('Формат AA1234BB')),
      vin: (v) => (!v || /^[A-HJ-NPR-Z0-9]{17}$/i.test(v.trim()) ? null : t('VIN — 17 символів без I, O, Q')),
      capacityKg: (v) => (v !== '' && v > 0 ? null : t('Вкажіть вантажопідйомність')),
      volumeM3: (v) => (v !== '' && v > 0 ? null : t('Вкажіть об\'єм')),
    },
  });

  const submit = form.onSubmit((values) => {
    const body = { ...values, vin: values.vin || null };
    const options = {
      onSuccess: () => {
        notifySuccess(vehicle ? t('Зміни збережено') : t('Транспорт додано'));
        onDone();
      },
      onError: (e: unknown) => notifyError(e, form),
    };
    if (vehicle) update.mutate({ id: vehicle.id, body }, options);
    else create.mutate(body, options);
  });

  return (
    <form onSubmit={submit} noValidate>
      <Stack>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <TextInput label={t('Модель')} placeholder="Renault Master" withAsterisk {...form.getInputProps('model')} />
          <TextInput label={t('Держномер')} placeholder="AA1234BB" withAsterisk {...form.getInputProps('licensePlate')} />
          <Select label={t('Тип')} data={toOptions(VEHICLE_TYPE_LABELS)} allowDeselect={false} {...form.getInputProps('type')} />
          <Select label={t('Статус')} data={toOptions(VEHICLE_STATUS)} allowDeselect={false} {...form.getInputProps('status')} />
          <NumberInput label={t('Вантажопідйомність, кг')} min={1} thousandSeparator=" " withAsterisk {...form.getInputProps('capacityKg')} />
          <NumberInput label={t('Об\'єм кузова, м³')} min={0.1} decimalScale={2} withAsterisk {...form.getInputProps('volumeM3')} />
          <NumberInput label={t('Пробіг, км')} min={0} thousandSeparator=" " {...form.getInputProps('mileageKm')} />
          <TextInput label="VIN" {...form.getInputProps('vin')} />
        </SimpleGrid>
        <FormButtons onCancel={onDone} loading={create.isPending || update.isPending} />
      </Stack>
    </form>
  );
}
