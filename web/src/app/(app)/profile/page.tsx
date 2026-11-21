'use client';

import { Alert, Badge, Button, Card, Code, Group, Image, PasswordInput, PinInput, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconShieldCheck, IconShieldOff } from '@tabler/icons-react';
import { useState } from 'react';
import { useAuth } from '@/components/auth-provider';
import { PageHeader } from '@/components/page-header';
import { api } from '@/lib/api';
import { ROLE_LABELS } from '@/lib/labels';
import { notifyError, notifySuccess } from '@/lib/notify';
import type { User } from '@/lib/types';

interface TwoFactorSetup {
  secret: string;
  uri: string;
  qr: string;
}

function TwoFactorCard() {
  const { user, setUser } = useAuth();
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [disabling, setDisabling] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  if (!user) return null;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      notifyError(e);
      setCode('');
      setAttempt((a) => a + 1);
    } finally {
      setBusy(false);
    }
  };

  const start = () => run(async () => setSetup(await api<TwoFactorSetup>('/auth/2fa/setup', { method: 'POST' })));

  const confirm = (value = code) =>
    run(async () => {
      const path = user.twoFactorEnabled ? '/auth/2fa/disable' : '/auth/2fa/enable';
      const { user: updated } = await api<{ user: User }>(path, { method: 'POST', body: { code: value } });
      setUser(updated);
      setSetup(null);
      setDisabling(false);
      setCode('');
      notifySuccess(updated.twoFactorEnabled ? 'Двофакторну автентифікацію увімкнено' : 'Двофакторну автентифікацію вимкнено');
    });

  const codeInput = (
    <Group gap="sm" align="center">
      <PinInput key={attempt} autoFocus aria-label="Код із застосунку-автентифікатора" length={6} type="number" oneTimeCode value={code} onChange={setCode} onComplete={confirm} disabled={busy} />
      <Button onClick={() => confirm()} loading={busy} disabled={code.length !== 6}>
        Підтвердити
      </Button>
    </Group>
  );

  return (
    <Card withBorder padding="lg">
      <Group justify="space-between" mb="xs">
        <Title order={3} fz="h4">
          Двофакторна автентифікація
        </Title>
        {user.twoFactorEnabled ? <Badge color="green">Увімкнено</Badge> : <Badge color="gray">Вимкнено</Badge>}
      </Group>
      <Text fz="sm" c="dimmed" mb="md">
        Після введення пароля система додатково запитуватиме одноразовий код із застосунку Google Authenticator, Microsoft
        Authenticator або аналогічного.
      </Text>

      {user.twoFactorEnabled ? (
        disabling ? (
          <Stack gap="sm">
            <Text fz="sm">Введіть поточний код із застосунку, щоб вимкнути захист:</Text>
            {codeInput}
            <Button variant="subtle" color="gray" onClick={() => setDisabling(false)} w="fit-content">
              Скасувати
            </Button>
          </Stack>
        ) : (
          <Button variant="light" color="red" leftSection={<IconShieldOff size={18} />} onClick={() => setDisabling(true)} w="fit-content">
            Вимкнути
          </Button>
        )
      ) : setup ? (
        <Stack gap="md">
          <Text fz="sm">1. Відскануйте QR-код у застосунку-автентифікаторі.</Text>
          <Image src={setup.qr} alt="QR-код для застосунку-автентифікатора" w={200} h={200} radius="md" />
          <Text fz="xs" c="dimmed">
            Якщо камера недоступна, введіть ключ вручну: <Code>{setup.secret}</Code>
          </Text>
          <Text fz="sm">2. Введіть шестизначний код, який показує застосунок:</Text>
          {codeInput}
        </Stack>
      ) : (
        <Button leftSection={<IconShieldCheck size={18} />} onClick={start} loading={busy} w="fit-content">
          Увімкнути
        </Button>
      )}
    </Card>
  );
}

function PasswordCard() {
  const { setUser } = useAuth();
  const [busy, setBusy] = useState(false);
  const form = useForm({
    initialValues: { currentPassword: '', newPassword: '', repeat: '' },
    validate: {
      currentPassword: (v) => (v ? null : 'Введіть поточний пароль'),
      newPassword: (v) =>
        v.length < 8 ? 'Щонайменше 8 символів' : !/\d/.test(v) || !/[A-Za-zА-Яа-яІіЇїЄєҐґ]/.test(v) ? 'Потрібні літера і цифра' : null,
      repeat: (v, values) => (v === values.newPassword ? null : 'Паролі не збігаються'),
    },
  });

  const submit = form.onSubmit(async ({ currentPassword, newPassword }) => {
    setBusy(true);
    try {
      const { user } = await api<{ user: User }>('/auth/password', { method: 'POST', body: { currentPassword, newPassword } });
      setUser(user);
      form.reset();
      notifySuccess('Пароль змінено. Сесії на інших пристроях завершено');
    } catch (e) {
      notifyError(e, form);
    } finally {
      setBusy(false);
    }
  });

  return (
    <Card withBorder padding="lg">
      <Title order={3} fz="h4" mb="md">
        Зміна пароля
      </Title>
      <form onSubmit={submit} noValidate>
        <Stack gap="sm">
          <PasswordInput label="Поточний пароль" autoComplete="current-password" {...form.getInputProps('currentPassword')} />
          <PasswordInput label="Новий пароль" autoComplete="new-password" {...form.getInputProps('newPassword')} />
          <PasswordInput label="Повторіть новий пароль" autoComplete="new-password" {...form.getInputProps('repeat')} />
          <Button type="submit" loading={busy} w="fit-content" mt="xs">
            Змінити пароль
          </Button>
        </Stack>
      </form>
    </Card>
  );
}

export default function ProfilePage() {
  const { user } = useAuth();
  if (!user) return null;

  return (
    <>
      <PageHeader title="Мій профіль" description={`${user.firstName} ${user.lastName} · ${ROLE_LABELS[user.role]} · ${user.email}`} />
      {!user.twoFactorEnabled && user.role !== 'driver' && (
        <Alert color="orange" mb="lg">
          Рекомендуємо увімкнути двофакторну автентифікацію: обліковий запис менеджера має доступ до даних клієнтів.
        </Alert>
      )}
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg">
        <TwoFactorCard />
        <PasswordCard />
      </SimpleGrid>
    </>
  );
}
