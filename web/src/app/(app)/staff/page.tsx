'use client';

import { Alert, Badge, Button, Group, Modal, Paper, PasswordInput, SimpleGrid, Stack, Switch, Text, TextInput, Title } from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconInfoCircle, IconPlus } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useAuth } from '@/components/auth-provider';
import { type Column, DataTable } from '@/components/data-table';
import { FormButtons } from '@/components/form-buttons';
import { PageHeader } from '@/components/page-header';
import { RowActions } from '@/components/row-actions';
import { SearchInput } from '@/components/search-input';
import { useCrud } from '@/hooks/use-crud';
import { usePagedList } from '@/hooks/use-paged-list';
import { api, type Page } from '@/lib/api';
import { t } from '@/lib/i18n';
import { notifyError, notifySuccess } from '@/lib/notify';
import type { Driver } from '@/lib/types';

type Staff = Driver;
type Editing = Staff | 'new' | null;

/** Office staff: the administrator adds managers here; drivers have their own page. */
export default function StaffPage() {
  const { user } = useAuth();
  const list = usePagedList<Staff>('users', { role: 'manager' });
  const admins = useQuery({
    queryKey: ['users', 'admins'],
    queryFn: () => api<Page<Staff>>('/users', { query: { role: 'admin', pageSize: 50 } }),
    enabled: user?.role === 'admin',
  });
  const [editing, setEditing] = useState<Editing>(null);

  if (user && user.role !== 'admin') {
    return <Alert color="orange">{t('Сторінка доступна лише адміністратору')}</Alert>;
  }

  const columns: Column<Staff>[] = [
    {
      key: 'name',
      title: t('Менеджер'),
      render: (s) => (
        <div>
          <Text fw={500}>
            {s.lastName} {s.firstName}
          </Text>
          <Text fz="xs" c="dimmed">
            {s.email}
          </Text>
        </div>
      ),
    },
    { key: 'phone', title: t('Телефон'), render: (s) => s.phone ?? '—' },
    {
      key: '2fa',
      title: t('Двофакторна'),
      render: (s) => (s.twoFactorEnabled ? <Badge color="green">{t('увімкнено')}</Badge> : <Badge color="orange">{t('вимкнено')}</Badge>),
    },
    {
      key: 'status',
      title: t('Статус'),
      render: (s) => (s.isActive ? <Badge color="green">{t('активний')}</Badge> : <Badge color="gray">{t('деактивовано')}</Badge>),
    },
    { key: 'actions', title: '', align: 'right', render: (s) => <RowActions onEdit={() => setEditing(s)} /> },
  ];

  return (
    <>
      <PageHeader
        title={t('Співробітники')}
        description={t('Облікові записи менеджерів, які працюють із замовленнями й рейсами')}
        actions={
          <Button leftSection={<IconPlus size={18} />} onClick={() => setEditing('new')}>
            {t('Додати менеджера')}
          </Button>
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
        emptyText={t('Менеджерів ще немає')}
      />

      <Paper p="md" mt="lg">
        <Group gap="sm" mb="xs">
          <IconInfoCircle size={18} color="var(--cp-accent-text)" />
          <Title order={2} fz="h5">
            {t('Адміністратори')}
          </Title>
        </Group>
        <Text fz="sm" c="dimmed" mb="sm">
          {t('Роль адміністратора не видається через інтерфейс: першого адміністратора створює команда налаштування сервера. Так ніхто не може підвищити собі права зсередини системи.')}
        </Text>
        <Stack gap={4}>
          {admins.data?.items.map((a) => (
            <Text key={a.id} fz="sm">
              {a.firstName} {a.lastName} · {a.email}
            </Text>
          ))}
        </Stack>
      </Paper>

      <Modal
        opened={editing !== null}
        onClose={() => setEditing(null)}
        title={editing && editing !== 'new' ? t('Редагування менеджера') : t('Новий менеджер')}
        size="lg"
      >
        {editing && <StaffForm key={editing === 'new' ? 'new' : editing.id} staff={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />}
      </Modal>
    </>
  );
}

const passwordRule = (v: string) =>
  v.length < 8 ? t('Мінімум 8 символів') : !/\d/.test(v) || !/[A-Za-zА-Яа-яІіЇїЄєҐґ]/.test(v) ? t('Потрібні літери й цифри') : null;

function StaffForm({ staff, onDone }: { staff: Staff | null; onDone: () => void }) {
  const { create, update } = useCrud<Staff>('users');
  const form = useForm({
    // Each field is checked as soon as the user leaves it, not only when the form is saved
    validateInputOnBlur: true,
    initialValues: {
      firstName: staff?.firstName ?? '',
      lastName: staff?.lastName ?? '',
      email: staff?.email ?? '',
      phone: staff?.phone ?? '',
      password: '',
      isActive: staff?.isActive ?? true,
      resetTwoFactor: false,
    },
    validate: {
      firstName: (v) => (v.trim().length >= 2 ? null : t('Вкажіть ім\'я')),
      lastName: (v) => (v.trim().length >= 2 ? null : t('Вкажіть прізвище')),
      email: (v) => (/^\S+@\S+\.\S+$/.test(v) ? null : t('Некоректний email')),
      phone: (v) => (!v || /^\+380\d{9}$/.test(v) ? null : t('Формат +380XXXXXXXXX')),
      password: (v) => (staff && !v ? null : passwordRule(v)),
    },
  });

  const submit = form.onSubmit((v) => {
    const options = {
      onSuccess: () => {
        notifySuccess(staff ? t('Зміни збережено') : t('Менеджера додано'));
        onDone();
      },
      onError: (e: unknown) => notifyError(e, form),
    };
    if (staff) {
      update.mutate(
        {
          id: staff.id,
          body: {
            firstName: v.firstName,
            lastName: v.lastName,
            phone: v.phone || null,
            isActive: v.isActive,
            password: v.password || undefined,
            twoFactorEnabled: v.resetTwoFactor ? false : undefined,
          },
        },
        options
      );
    } else {
      create.mutate({ firstName: v.firstName, lastName: v.lastName, email: v.email, phone: v.phone || null, password: v.password, role: 'manager' }, options);
    }
  });

  return (
    <form onSubmit={submit} noValidate>
      <Stack>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <TextInput label={t('Прізвище')} withAsterisk {...form.getInputProps('lastName')} />
          <TextInput label={t('Ім\'я')} withAsterisk {...form.getInputProps('firstName')} />
          <TextInput label={t('Email (логін)')} withAsterisk disabled={!!staff} {...form.getInputProps('email')} />
          <TextInput label={t('Телефон')} placeholder="+380XXXXXXXXX" {...form.getInputProps('phone')} />
          <PasswordInput
            label={staff ? t('Новий пароль') : t('Пароль')}
            description={staff ? t('Залиште порожнім, щоб не змінювати') : t('Мінімум 8 символів, літери й цифри')}
            withAsterisk={!staff}
            autoComplete="new-password"
            {...form.getInputProps('password')}
          />
        </SimpleGrid>
        {staff && (
          <Switch
            label={t('Обліковий запис активний')}
            description={t('Деактивований менеджер не зможе увійти в систему')}
            {...form.getInputProps('isActive', { type: 'checkbox' })}
          />
        )}
        {staff?.twoFactorEnabled && (
          <Switch
            label={t('Скинути двофакторну автентифікацію')}
            description={t('Якщо менеджер втратив доступ до застосунку-автентифікатора чи пошти; після збереження вхід буде лише за паролем')}
            color="red"
            {...form.getInputProps('resetTwoFactor', { type: 'checkbox' })}
          />
        )}
        <FormButtons onCancel={onDone} loading={create.isPending || update.isPending} />
      </Stack>
    </form>
  );
}
