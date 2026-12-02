'use client';

import { Anchor, Badge, Button, Group, Modal, NumberInput, Select, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { ClientSelect } from '@/components/entity-select';
import { type Column, DataTable } from '@/components/data-table';
import { FormButtons } from '@/components/form-buttons';
import { PageHeader } from '@/components/page-header';
import { RowActions } from '@/components/row-actions';
import { SearchInput } from '@/components/search-input';
import { useCrud } from '@/hooks/use-crud';
import { usePagedList } from '@/hooks/use-paged-list';
import { OUTAGE_GROUPS, regionName, regionOptions } from '@/lib/labels';
import { ApiError } from '@/lib/api';
import { notifyError, notifySuccess } from '@/lib/notify';
import type { DeliveryPoint } from '@/lib/types';
import { t } from '@/lib/i18n';

type Editing = DeliveryPoint | 'new' | null;

const mapLink = (p: DeliveryPoint) => `https://www.google.com/maps?q=${p.latitude},${p.longitude}`;

export default function PointsPage() {
  const [clientId, setClientId] = useState<string | null>(null);
  const list = usePagedList<DeliveryPoint>('points', { clientId });
  const { remove } = useCrud<DeliveryPoint>('points');
  const [editing, setEditing] = useState<Editing>(null);

  const columns: Column<DeliveryPoint>[] = [
    {
      key: 'name',
      title: t('Точка'),
      render: (p) => (
        <div>
          <Text fw={500}>{p.name}</Text>
          <Text fz="xs" c="dimmed">
            {p.clientName}
          </Text>
        </div>
      ),
    },
    {
      key: 'city',
      title: t('Місто'),
      render: (p) => (
        <div>
          <Text fz="sm">{p.city}</Text>
          <Text fz="xs" c="dimmed">
            {regionName(p.region)}
            {p.outageGroup ? ` · ${t('черга {group}', { group: p.outageGroup })}` : ''}
          </Text>
        </div>
      ),
    },
    { key: 'address', title: t('Адреса'), render: (p) => p.address },
    {
      key: 'coords',
      title: t('Координати'),
      render: (p) => (
        <Anchor href={mapLink(p)} target="_blank" fz="sm" onClick={(e) => e.stopPropagation()}>
          {p.latitude.toFixed(4)}, {p.longitude.toFixed(4)}
        </Anchor>
      ),
    },
    {
      key: 'route',
      title: t('Маршрут'),
      render: (p) =>
        p.routeName ? (
          <Badge color="indigo">
            {p.routeName} · №{p.position}
          </Badge>
        ) : (
          <Badge color="gray">{t('не призначено')}</Badge>
        ),
    },
    {
      key: 'actions',
      title: '',
      align: 'right',
      render: (p) => (
        <RowActions
          onEdit={() => setEditing(p)}
          onDelete={() =>
            remove.mutate(p.id, { onSuccess: () => notifySuccess(t('Точку видалено')), onError: (e) => notifyError(e) })
          }
          deleteTitle={t('Видалити точку «{name}»?', { name: p.name })}
        />
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title={t('Точки доставки')}
        description={t('Адреси клієнтів, куди доставляються вантажі')}
        actions={
          <Button leftSection={<IconPlus size={18} />} onClick={() => setEditing('new')}>{t('Додати точку')}</Button>
        }
      />
      <Group mb="md" align="flex-end">
        <SearchInput value={list.search} onChange={list.setSearch} placeholder={t('Назва, місто або адреса')} />
        <ClientSelect value={clientId} onChange={setClientId} clearable placeholder={t('Усі клієнти')} w={{ base: '100%', sm: 260 }} />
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
        emptyText={t('Точок доставки не знайдено')}
      />
      <Modal
        opened={editing !== null}
        onClose={() => setEditing(null)}
        title={editing && editing !== 'new' ? t('Редагування точки') : t('Нова точка доставки')}
        size="lg"
      >
        {editing && (
          <PointForm
            key={editing === 'new' ? 'new' : editing.id}
            point={editing === 'new' ? null : editing}
            defaultClientId={clientId}
            onDone={() => setEditing(null)}
          />
        )}
      </Modal>
    </>
  );
}

function PointForm({ point, defaultClientId, onDone }: { point: DeliveryPoint | null; defaultClientId: string | null; onDone: () => void }) {
  const { create, update } = useCrud<DeliveryPoint>('points');
  // Coordinates are found by the server from the address; the fields open only to set them by hand
  const [manual, setManual] = useState(false);
  const form = useForm({
    // Each field is checked as soon as the user leaves it, not only when the form is saved
    validateInputOnBlur: true,
    initialValues: {
      clientId: point?.clientId ?? defaultClientId ?? '',
      name: point?.name ?? '',
      city: point?.city ?? '',
      address: point?.address ?? '',
      latitude: point?.latitude ?? ('' as number | ''),
      longitude: point?.longitude ?? ('' as number | ''),
      region: point?.region ?? (null as string | null),
      outageGroup: point?.outageGroup ?? (null as string | null),
    },
    validate: {
      clientId: (v) => (v ? null : t('Оберіть клієнта')),
      name: (v) => (v.trim().length >= 2 ? null : t('Мінімум 2 символи')),
      city: (v) => (v.trim().length >= 2 ? null : t('Вкажіть місто')),
      address: (v) => (v.trim().length >= 3 ? null : t('Вкажіть адресу')),
      latitude: (v) => (!manual || (v !== '' && v >= -90 && v <= 90) ? null : t('Від −90 до 90')),
      longitude: (v) => (!manual || (v !== '' && v >= -180 && v <= 180) ? null : t('Від −180 до 180')),
    },
  });

  const submit = form.onSubmit(({ region, latitude, longitude, ...rest }) => {
    // Without a region the server takes it from the city; without coordinates it finds them from the address
    const values = { ...rest, region: region ?? undefined, ...(manual ? { latitude, longitude } : {}) };
    const options = {
      onSuccess: () => {
        notifySuccess(point ? t('Зміни збережено') : t('Точку додано'));
        onDone();
      },
      onError: (e: unknown) => {
        // The address isn't on the map: let the user enter the coordinates
        if (e instanceof ApiError && e.message.startsWith('Address not found')) setManual(true);
        notifyError(e, form);
      },
    };
    if (point) update.mutate({ id: point.id, body: values }, options);
    else create.mutate(values, options);
  });

  return (
    <form onSubmit={submit} noValidate>
      <Stack>
        <ClientSelect label={t('Клієнт')} withAsterisk {...form.getInputProps('clientId')} />
        <TextInput label={t('Назва точки')} placeholder={t('Магазин на Оболоні')} withAsterisk {...form.getInputProps('name')} />
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <TextInput label={t('Місто')} withAsterisk {...form.getInputProps('city')} />
          <TextInput label={t('Адреса')} withAsterisk {...form.getInputProps('address')} />
          <Select
            label={t('Область')}
            description={t('Для попереджень про повітряні тривоги')}
            placeholder={t('За містом')}
            data={regionOptions()}
            searchable
            {...form.getInputProps('region')}
          />
          <Select
            label={t('Черга відключень')}
            description={t('Група за графіком обленерго')}
            placeholder={t('Не вказано')}
            data={OUTAGE_GROUPS}
            clearable
            {...form.getInputProps('outageGroup')}
          />
        </SimpleGrid>
        {manual ? (
          <Stack gap={6}>
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <NumberInput label={t('Широта')} decimalScale={6} hideControls withAsterisk {...form.getInputProps('latitude')} />
              <NumberInput label={t('Довгота')} decimalScale={6} hideControls withAsterisk {...form.getInputProps('longitude')} />
            </SimpleGrid>
            <Text fz="xs" c="dimmed">{t('Координати можна скопіювати з Google Maps: правий клік на місці → перший рядок меню.')}</Text>
            <Anchor component="button" type="button" fz="xs" w="fit-content" onClick={() => setManual(false)}>{t('Визначити координати за адресою')}</Anchor>
          </Stack>
        ) : (
          <Text fz="xs" c="dimmed">
            {point ? t('Координати: {lat}, {lng}. Після зміни адреси їх буде визначено заново.', { lat: point.latitude.toFixed(5), lng: point.longitude.toFixed(5) }) : t('Координати буде визначено автоматично за містом і адресою.')}{' '}
            <Anchor component="button" type="button" fz="xs" onClick={() => setManual(true)}>{t('Вказати вручну')}</Anchor>
          </Text>
        )}
        <FormButtons onCancel={onDone} loading={create.isPending || update.isPending} />
      </Stack>
    </form>
  );
}
