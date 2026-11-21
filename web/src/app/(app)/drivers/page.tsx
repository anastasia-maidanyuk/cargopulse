'use client';

import { Badge, Button, Group, Modal, PasswordInput, SimpleGrid, Stack, Switch, Text, TextInput } from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { useForm } from '@mantine/form';
import { IconPlus } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useState } from 'react';
import { type Column, DataTable } from '@/components/data-table';
import { FormButtons } from '@/components/form-buttons';
import { PageHeader } from '@/components/page-header';
import { RowActions } from '@/components/row-actions';
import { SearchInput } from '@/components/search-input';
import { useCrud } from '@/hooks/use-crud';
import { usePagedList } from '@/hooks/use-paged-list';
import { formatDate } from '@/lib/labels';
import { notifyError, notifySuccess } from '@/lib/notify';
import type { Driver } from '@/lib/types';

type Editing = Driver | 'new' | null;

function LicenseExpiry({ date }: { date: string | null }) {
  if (!date) return <>—</>;
  const daysLeft = dayjs(date).diff(dayjs(), 'day');
  const color = daysLeft < 0 ? 'red' : daysLeft <= 30 ? 'orange' : undefined;
  return (
    <Text fz="sm" c={color} fw={color ? 600 : undefined}>
      {formatDate(date)}
      {daysLeft < 0 ? ' · прострочено' : daysLeft <= 30 ? ` · ${daysLeft} дн.` : ''}
    </Text>
  );
}

export default function DriversPage() {
  const list = usePagedList<Driver>('users', { role: 'driver' });
  const [editing, setEditing] = useState<Editing>(null);

  const columns: Column<Driver>[] = [
    {
      key: 'name',
      title: 'Водій',
      render: (d) => (
        <div>
          <Text fw={500}>
            {d.lastName} {d.firstName}
          </Text>
          <Text fz="xs" c="dimmed">
            {d.email}
          </Text>
        </div>
      ),
    },
    { key: 'phone', title: 'Телефон', render: (d) => d.phone ?? '—' },
    { key: 'license', title: 'Посвідчення', render: (d) => <Text ff="monospace" fz="sm">{d.licenseNumber ?? '—'}</Text> },
    { key: 'expiry', title: 'Дійсне до', render: (d) => <LicenseExpiry date={d.licenseExpiry} /> },
    {
      key: 'status',
      title: 'Статус',
      render: (d) =>
        !d.isActive ? <Badge color="gray">деактивовано</Badge> : d.onTrip ? <Badge color="coral">у рейсі</Badge> : <Badge color="green">доступний</Badge>,
    },
    { key: 'actions', title: '', align: 'right', render: (d) => <RowActions onEdit={() => setEditing(d)} /> },
  ];

  return (
    <>
      <PageHeader
        title="Водії"
        description="Облікові записи водіїв і їхні посвідчення"
        actions={
          <Button leftSection={<IconPlus size={18} />} onClick={() => setEditing('new')}>
            Додати водія
          </Button>
        }
      />
      <Group mb="md">
        <SearchInput value={list.search} onChange={list.setSearch} placeholder="Прізвище, email або телефон" />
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
        emptyText="Водіїв ще немає"
      />
      <Modal
        opened={editing !== null}
        onClose={() => setEditing(null)}
        title={editing && editing !== 'new' ? 'Редагування водія' : 'Новий водій'}
        size="lg"
      >
        {editing && (
          <DriverForm key={editing === 'new' ? 'new' : editing.id} driver={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />
        )}
      </Modal>
    </>
  );
}

const passwordRule = (v: string) =>
  v.length < 8 ? 'Мінімум 8 символів' : !/\d/.test(v) || !/[A-Za-zА-Яа-яІіЇїЄєҐґ]/.test(v) ? 'Потрібні літери й цифри' : null;

function DriverForm({ driver, onDone }: { driver: Driver | null; onDone: () => void }) {
  const { create, update } = useCrud<Driver>('users');
  const form = useForm({
    initialValues: {
      firstName: driver?.firstName ?? '',
      lastName: driver?.lastName ?? '',
      email: driver?.email ?? '',
      phone: driver?.phone ?? '',
      password: '',
      licenseNumber: driver?.licenseNumber ?? '',
      licenseExpiry: driver?.licenseExpiry ?? (null as string | null),
      isActive: driver?.isActive ?? true,
      resetTwoFactor: false,
    },
    validate: {
      firstName: (v) => (v.trim().length >= 2 ? null : "Вкажіть ім'я"),
      lastName: (v) => (v.trim().length >= 2 ? null : 'Вкажіть прізвище'),
      email: (v) => (/^\S+@\S+\.\S+$/.test(v) ? null : 'Некоректний email'),
      phone: (v) => (!v || /^\+380\d{9}$/.test(v) ? null : 'Формат +380XXXXXXXXX'),
      password: (v) => (driver && !v ? null : passwordRule(v)),
      licenseNumber: (v) => (/^[A-ZА-ЯІЇЄ]{3}\d{6}$/i.test(v.trim()) ? null : 'Формат ВХХ123456'),
      licenseExpiry: (v) => (v ? null : 'Вкажіть дату'),
    },
  });

  const submit = form.onSubmit((v) => {
    const license = { licenseNumber: v.licenseNumber, licenseExpiry: v.licenseExpiry };
    const options = {
      onSuccess: () => {
        notifySuccess(driver ? 'Зміни збережено' : 'Водія додано');
        onDone();
      },
      onError: (e: unknown) => notifyError(e, form),
    };
    if (driver) {
      update.mutate(
        {
          id: driver.id,
          body: {
            firstName: v.firstName,
            lastName: v.lastName,
            phone: v.phone || null,
            isActive: v.isActive,
            password: v.password || undefined,
            twoFactorEnabled: v.resetTwoFactor ? false : undefined,
            driver: license,
          },
        },
        options
      );
    } else {
      create.mutate(
        { firstName: v.firstName, lastName: v.lastName, email: v.email, phone: v.phone || null, password: v.password, role: 'driver', driver: license },
        options
      );
    }
  });

  return (
    <form onSubmit={submit} noValidate>
      <Stack>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <TextInput label="Прізвище" withAsterisk {...form.getInputProps('lastName')} />
          <TextInput label="Ім'я" withAsterisk {...form.getInputProps('firstName')} />
          <TextInput label="Email (логін)" withAsterisk disabled={!!driver} {...form.getInputProps('email')} />
          <TextInput label="Телефон" placeholder="+380XXXXXXXXX" {...form.getInputProps('phone')} />
          <TextInput label="Номер посвідчення" placeholder="ВХХ123456" withAsterisk {...form.getInputProps('licenseNumber')} />
          <DateInput label="Посвідчення дійсне до" valueFormat="DD.MM.YYYY" withAsterisk {...form.getInputProps('licenseExpiry')} />
          <PasswordInput
            label={driver ? 'Новий пароль' : 'Пароль'}
            description={driver ? 'Залиште порожнім, щоб не змінювати' : 'Мінімум 8 символів, літери й цифри'}
            withAsterisk={!driver}
            autoComplete="new-password"
            {...form.getInputProps('password')}
          />
        </SimpleGrid>
        {driver && (
          <Switch
            label="Обліковий запис активний"
            description="Деактивований водій не зможе увійти в систему"
            {...form.getInputProps('isActive', { type: 'checkbox' })}
          />
        )}
        {driver?.twoFactorEnabled && (
          <Switch
            label="Скинути двофакторну автентифікацію"
            description="Якщо водій втратив телефон із застосунком-автентифікатором; після збереження вхід буде лише за паролем"
            color="red"
            {...form.getInputProps('resetTwoFactor', { type: 'checkbox' })}
          />
        )}
        <FormButtons onCancel={onDone} loading={create.isPending || update.isPending} />
      </Stack>
    </form>
  );
}
