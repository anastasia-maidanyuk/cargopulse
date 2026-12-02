'use client';

import { Badge, Button, Group, Modal, Stack, Text, TextInput } from '@mantine/core';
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
import { notifyError, notifySuccess } from '@/lib/notify';
import type { Client } from '@/lib/types';
import { t } from '@/lib/i18n';

type Editing = Client | 'new' | null;

export default function ClientsPage() {
  const list = usePagedList<Client>('clients');
  const { remove } = useCrud<Client>('clients');
  const [editing, setEditing] = useState<Editing>(null);

  const columns: Column<Client>[] = [
    { key: 'name', title: t('Назва'), render: (c) => <Text fw={500}>{c.name}</Text> },
    { key: 'edrpou', title: t('ЄДРПОУ'), render: (c) => c.edrpou ?? '—' },
    { key: 'phone', title: t('Телефон'), render: (c) => c.phone ?? '—' },
    { key: 'email', title: 'Email', render: (c) => c.email ?? '—' },
    { key: 'points', title: t('Точок'), align: 'center', render: (c) => <Badge color="gray">{c.pointsCount}</Badge> },
    {
      key: 'actions',
      title: '',
      align: 'right',
      render: (c) => (
        <RowActions
          onEdit={() => setEditing(c)}
          onDelete={() =>
            remove.mutate(c.id, { onSuccess: () => notifySuccess(t('Клієнта видалено')), onError: (e) => notifyError(e) })
          }
          deleteTitle={t('Видалити клієнта «{name}»?', { name: c.name })}
        />
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title={t('Клієнти')}
        description={t('Компанії-замовники та їхні реквізити')}
        actions={
          <Button leftSection={<IconPlus size={18} />} onClick={() => setEditing('new')}>{t('Додати клієнта')}</Button>
        }
      />
      <Group mb="md">
        <SearchInput value={list.search} onChange={list.setSearch} placeholder={t('Назва або ЄДРПОУ')} />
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
        emptyText={t('Клієнтів ще немає')}
      />
      <ClientModal editing={editing} onClose={() => setEditing(null)} />
    </>
  );
}

function ClientModal({ editing, onClose }: { editing: Editing; onClose: () => void }) {
  const client = editing && editing !== 'new' ? editing : null;
  return (
    <Modal opened={editing !== null} onClose={onClose} title={client ? t('Редагування клієнта') : t('Новий клієнт')} size="md">
      {editing && <ClientForm key={client?.id ?? 'new'} client={client} onDone={onClose} />}
    </Modal>
  );
}

function ClientForm({ client, onDone }: { client: Client | null; onDone: () => void }) {
  const { create, update } = useCrud<Client>('clients');
  const form = useForm({
    // Each field is checked as soon as the user leaves it, not only when the form is saved
    validateInputOnBlur: true,
    initialValues: {
      name: client?.name ?? '',
      edrpou: client?.edrpou ?? '',
      phone: client?.phone ?? '',
      email: client?.email ?? '',
    },
    validate: {
      name: (v) => (v.trim().length >= 2 ? null : t('Мінімум 2 символи')),
      edrpou: (v) => (!v || /^\d{8}(\d{2})?$/.test(v) ? null : t('ЄДРПОУ — 8 або 10 цифр')),
      phone: (v) => (!v || /^\+380\d{9}$/.test(v) ? null : t('Формат +380XXXXXXXXX')),
      email: (v) => (!v || /^\S+@\S+\.\S+$/.test(v) ? null : t('Некоректний email')),
    },
  });

  const submit = form.onSubmit((values) => {
    const body = { name: values.name, edrpou: values.edrpou || null, phone: values.phone || null, email: values.email || null };
    const options = {
      onSuccess: () => {
        notifySuccess(client ? t('Зміни збережено') : t('Клієнта додано'));
        onDone();
      },
      onError: (e: unknown) => notifyError(e, form),
    };
    if (client) update.mutate({ id: client.id, body }, options);
    else create.mutate(body, options);
  });

  return (
    <form onSubmit={submit} noValidate>
      <Stack>
        <TextInput label={t('Назва')} withAsterisk data-autofocus {...form.getInputProps('name')} />
        <TextInput label={t('ЄДРПОУ')} {...form.getInputProps('edrpou')} />
        <TextInput label={t('Телефон')} placeholder="+380XXXXXXXXX" {...form.getInputProps('phone')} />
        <TextInput label="Email" {...form.getInputProps('email')} />
        <FormButtons onCancel={onDone} loading={create.isPending || update.isPending} />
      </Stack>
    </form>
  );
}
