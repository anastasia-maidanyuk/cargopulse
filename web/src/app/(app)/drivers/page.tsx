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
import { formatDate, isLicenseExpired } from '@/lib/labels';
import { notifyError, notifySuccess } from '@/lib/notify';
import type { Driver } from '@/lib/types';
import { t } from '@/lib/i18n';

type Editing = Driver | 'new' | null;

function LicenseExpiry({ date }: { date: string | null }) {
  if (!date) return <>—</>;
  const daysLeft = dayjs(date).diff(dayjs(), 'day');
  const color = daysLeft < 0 ? 'red' : daysLeft <= 30 ? 'orange' : undefined;
  return (
    <Text fz="sm" c={color} fw={color ? 600 : undefined}>
      {formatDate(date)}
      {daysLeft < 0 ? t(' · прострочено') : daysLeft <= 30 ? t(' · {daysLeft} дн.', { daysLeft }) : ''}
    </Text>
  );
}

export default function DriversPage() {
  const list = usePagedList<Driver>('users', { role: 'driver' });
  const [editing, setEditing] = useState<Editing>(null);

  const columns: Column<Driver>[] = [
    {
      key: 'name',
      title: t('Водій'),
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
    { key: 'phone', title: t('Телефон'), render: (d) => d.phone ?? '—' },
    { key: 'license', title: t('Посвідчення'), render: (d) => <Text ff="monospace" fz="sm">{d.licenseNumber ?? '—'}</Text> },
    { key: 'expiry', title: t('Дійсне до'), render: (d) => <LicenseExpiry date={d.licenseExpiry} /> },
    {
      key: 'status',
      title: t('Статус'),
      render: (d) =>
        !d.isActive ? (
          <Badge color="gray">{t('деактивовано')}</Badge>
        ) : d.onTrip ? (
          <Badge color="coral">{t('у рейсі')}</Badge>
        ) : isLicenseExpired(d.licenseExpiry) ? (
          <Badge color="red">{t('посвідчення прострочене')}</Badge>
        ) : (
          <Badge color="green">{t('доступний')}</Badge>
        ),
    },
    { key: 'actions', title: '', align: 'right', render: (d) => <RowActions onEdit={() => setEditing(d)} /> },
  ];

  return (
    <>
      <PageHeader
        title={t('Водії')}
        description={t('Облікові записи водіїв і їхні посвідчення')}
        actions={
          <Button leftSection={<IconPlus size={18} />} onClick={() => setEditing('new')}>{t('Додати водія')}</Button>
        }
      />
      <Group mb="md">
        <SearchInput value={list.search} onChange={list.setSearch} placeholder={t('Прізвище, email або телефон')} />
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
        emptyText={t('Водіїв ще немає')}
      />
      <Modal
        opened={editing !== null}
        onClose={() => setEditing(null)}
        title={editing && editing !== 'new' ? t('Редагування водія') : t('Новий водій')}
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
  v.length < 8 ? t('Мінімум 8 символів') : !/\d/.test(v) || !/[A-Za-zА-Яа-яІіЇїЄєҐґ]/.test(v) ? t('Потрібні літери й цифри') : null;

function DriverForm({ driver, onDone }: { driver: Driver | null; onDone: () => void }) {
  const { create, update } = useCrud<Driver>('users');
  const form = useForm({
    // Each field is checked as soon as the user leaves it, not only when the form is saved
    validateInputOnBlur: true,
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
      firstName: (v) => (v.trim().length >= 2 ? null : t('Вкажіть ім\'я')),
      lastName: (v) => (v.trim().length >= 2 ? null : t('Вкажіть прізвище')),
      email: (v) => (/^\S+@\S+\.\S+$/.test(v) ? null : t('Некоректний email')),
      phone: (v) => (!v || /^\+380\d{9}$/.test(v) ? null : t('Формат +380XXXXXXXXX')),
      password: (v) => (driver && !v ? null : passwordRule(v)),
      licenseNumber: (v) => (/^[A-ZА-ЯІЇЄ]{3}\d{6}$/i.test(v.trim()) ? null : t('Формат ВХХ123456')),
      // An unchanged expired date doesn't block other edits, e.g. deactivating the driver; a new date must be valid
      licenseExpiry: (v) =>
        !v ? t('Вкажіть дату') : v !== driver?.licenseExpiry && isLicenseExpired(v) ? t('Посвідчення прострочене, вкажіть дату чинного') : null,
    },
  });

  const submit = form.onSubmit((v) => {
    const license = { licenseNumber: v.licenseNumber, licenseExpiry: v.licenseExpiry };
    const options = {
      onSuccess: () => {
        notifySuccess(driver ? t('Зміни збережено') : t('Водія додано'));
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
            // Only the changed licence fields: the server checks a new expiry date, an old one is left as it is
            driver: {
              licenseNumber: v.licenseNumber !== driver.licenseNumber ? v.licenseNumber : undefined,
              licenseExpiry: v.licenseExpiry !== driver.licenseExpiry ? v.licenseExpiry : undefined,
            },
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
          <TextInput label={t('Прізвище')} withAsterisk {...form.getInputProps('lastName')} />
          <TextInput label={t('Ім\'я')} withAsterisk {...form.getInputProps('firstName')} />
          <TextInput label={t('Email (логін)')} withAsterisk disabled={!!driver} {...form.getInputProps('email')} />
          <TextInput label={t('Телефон')} placeholder="+380XXXXXXXXX" {...form.getInputProps('phone')} />
          {/* Series of three letters and six digits: longer input is cut off, letters are shown in capitals */}
          <TextInput
            label={t('Номер посвідчення')}
            placeholder={t('ВХХ123456')}
            withAsterisk
            maxLength={9}
            {...form.getInputProps('licenseNumber')}
            onChange={(e) => form.setFieldValue('licenseNumber', e.currentTarget.value.replace(/\s/g, '').toUpperCase())}
          />
          <DateInput label={t('Посвідчення дійсне до')} valueFormat="DD.MM.YYYY" withAsterisk {...form.getInputProps('licenseExpiry')} />
          <PasswordInput
            label={driver ? t('Новий пароль') : t('Пароль')}
            description={driver ? t('Залиште порожнім, щоб не змінювати') : t('Мінімум 8 символів, літери й цифри')}
            withAsterisk={!driver}
            autoComplete="new-password"
            {...form.getInputProps('password')}
          />
        </SimpleGrid>
        {driver && (
          <Switch
            label={t('Обліковий запис активний')}
            description={t('Деактивований водій не зможе увійти в систему')}
            {...form.getInputProps('isActive', { type: 'checkbox' })}
          />
        )}
        {driver?.twoFactorEnabled && (
          <Switch
            label={t('Скинути двофакторну автентифікацію')}
            description={t('Якщо водій втратив телефон із застосунком-автентифікатором; після збереження вхід буде лише за паролем')}
            color="red"
            {...form.getInputProps('resetTwoFactor', { type: 'checkbox' })}
          />
        )}
        <FormButtons onCancel={onDone} loading={create.isPending || update.isPending} />
      </Stack>
    </form>
  );
}
