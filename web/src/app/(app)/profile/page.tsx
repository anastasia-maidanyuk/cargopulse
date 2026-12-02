'use client';

import { Alert, Badge, Button, Card, Code, Group, Image, PasswordInput, PinInput, Progress, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconClockX, IconDeviceMobile, IconMail, IconRefresh, IconShieldOff } from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import { useAuth } from '@/components/auth-provider';
import { PageHeader } from '@/components/page-header';
import { TelegramCard } from '@/components/telegram-card';
import { api } from '@/lib/api';
import { ROLE_LABELS } from '@/lib/labels';
import { notifyError, notifySuccess } from '@/lib/notify';
import type { User } from '@/lib/types';
import { t } from '@/lib/i18n';

interface TwoFactorSetup {
  secret: string;
  uri: string;
  qr: string;
  expiresInSeconds: number;
}

const formatSeconds = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** What the card is doing now: idle, setting up one of the methods, or turning protection off */
type Step = 'idle' | 'totp-setup' | 'email-setup' | 'totp-disable' | 'email-disable';

function TwoFactorCard() {
  const { user, setUser } = useAuth();
  const [step, setStep] = useState<Step>('idle');
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  // Which method's «Увімкнути» was pressed: only that button shows the spinner, the other one waits disabled
  const [starting, setStarting] = useState<'totp' | 'email' | null>(null);
  // Changing the key remounts the code input, which clears it and puts the cursor back after an error
  const [attempt, setAttempt] = useState(0);
  // Seconds left before the QR code expires; counted from the server's lifetime, not the device clock
  const [qrLeft, setQrLeft] = useState(0);

  useEffect(() => {
    if (step !== 'totp-setup' || qrLeft <= 0) return;
    const timer = setTimeout(() => setQrLeft((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [step, qrLeft]);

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

  const finish = (updated: User) => {
    setUser(updated);
    setStep('idle');
    setSetup(null);
    setSentTo(null);
    setCode('');
    setPassword('');
    notifySuccess(step.endsWith('disable') ? t('Спосіб входу вимкнено') : t('Спосіб входу увімкнено'));
  };

  const startTotp = () => {
    setStarting('totp');
    return run(async () => {
      const data = await api<TwoFactorSetup>('/auth/2fa/setup', { method: 'POST' });
      setSetup(data);
      setQrLeft(data.expiresInSeconds);
      setCode('');
      setStep('totp-setup');
    });
  };

  const startEmail = () => {
    setStarting('email');
    return run(async () => {
      const sent = await api<{ email: string }>('/auth/2fa/email/setup', { method: 'POST' });
      setSentTo(sent.email);
      setStep('email-setup');
    });
  };

  const confirm = (value = code) =>
    run(async () => {
      const path =
        step === 'email-setup' ? '/auth/2fa/email/enable' : step === 'totp-disable' ? '/auth/2fa/disable' : '/auth/2fa/enable';
      const { user: updated } = await api<{ user: User }>(path, { method: 'POST', body: { code: value } });
      finish(updated);
    });

  const disableEmail = () =>
    run(async () => {
      const { user: updated } = await api<{ user: User }>('/auth/2fa/email/disable', { method: 'POST', body: { password } });
      finish(updated);
    });

  const cancel = (
    <Button variant="subtle" color="gray" onClick={() => setStep('idle')} w="fit-content">{t('Скасувати')}</Button>
  );

  // The code is sent only by the button (or Enter), so the user can check it before confirming
  const codeInput = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (code.length === 6) confirm();
      }}
    >
      <Stack gap="sm">
        <PinInput
          key={attempt}
          autoFocus
          aria-label={t('Шестизначний код')}
          length={6}
          type="number"
          oneTimeCode
          value={code}
          onChange={setCode}
          disabled={busy}
        />
        <Group gap="sm">
          <Button type="submit" loading={busy} disabled={code.length !== 6}>{t('Підтвердити')}</Button>
          {cancel}
        </Group>
      </Stack>
    </form>
  );

  const methods = user.twoFactorMethods ?? [];
  // One row per method; both can be on, then at login the user picks the app or a code by e-mail
  const methodRow = (method: 'totp' | 'email') => {
    const on = methods.includes(method);
    return (
      <Group key={method} justify="space-between" wrap="nowrap" p={10} style={{ borderRadius: 12, background: 'var(--cp-soft)' }}>
        <Group gap="sm" wrap="nowrap">
          {method === 'totp' ? <IconDeviceMobile size={20} /> : <IconMail size={20} />}
          <div>
            <Text fz="sm" fw={600}>{method === 'totp' ? t('Застосунок-автентифікатор') : t('Код на пошту')}</Text>
            <Text fz="xs" c="dimmed">{method === 'totp' ? t('Google Authenticator, Microsoft Authenticator тощо') : user.email}</Text>
          </div>
        </Group>
        {on ? (
          <Group gap="xs" wrap="nowrap">
            <Badge color="green" variant="light">{t('увімкнено')}</Badge>
            <Button size="compact-sm" variant="subtle" color="red" leftSection={<IconShieldOff size={14} />} onClick={() => setStep(method === 'totp' ? 'totp-disable' : 'email-disable')}>
              {t('Вимкнути')}
            </Button>
          </Group>
        ) : (
          <Button size="compact-sm" variant="light" loading={busy && starting === method} disabled={busy && starting !== method} onClick={method === 'totp' ? startTotp : startEmail}>
            {t('Увімкнути')}
          </Button>
        )}
      </Group>
    );
  };

  return (
    <Card withBorder padding="lg">
      <Group justify="space-between" mb="xs">
        <Title order={3} fz="h4">{t('Двофакторна автентифікація')}</Title>
        {user.twoFactorEnabled ? <Badge color="green">{t('Увімкнено')}</Badge> : <Badge color="gray">{t('Вимкнено')}</Badge>}
      </Group>
      <Text fz="sm" c="dimmed" mb="md">{t('Після введення пароля система додатково запитує одноразовий код. Можна ввімкнути обидва способи: тоді під час входу код береться із застосунку, а якщо телефона немає під рукою — надсилається на пошту.')}</Text>

      {step === 'email-disable' ? (
        <Stack gap="sm">
          <PasswordInput
            label={t('Поточний пароль')}
            description={t('Для вимкнення кодів на пошту підтвердьте пароль')}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.currentTarget.value)}
            maw={320}
          />
          <Group gap="sm">
            <Button color="red" onClick={disableEmail} loading={busy} disabled={!password}>{t('Вимкнути')}</Button>
            {cancel}
          </Group>
        </Stack>
      ) : step === 'totp-disable' ? (
        <Stack gap="sm">
          <Text fz="sm">{t('Введіть поточний код із застосунку, щоб вимкнути захист:')}</Text>
          {codeInput}
        </Stack>
      ) : step === 'totp-setup' && setup ? (
        qrLeft > 0 ? (
          <Stack gap="md">
            <Text fz="sm">{t('1. Відскануйте QR-код у застосунку-автентифікаторі.')}</Text>
            <Image src={setup.qr} alt={t('QR-код для застосунку-автентифікатора')} w={200} h={200} radius="md" />
            <Stack gap={4} w={200}>
              <Progress
                value={(qrLeft / setup.expiresInSeconds) * 100}
                color={qrLeft <= 30 ? 'red' : 'indigo'}
                size="sm"
                aria-label={t('Час дії QR-коду')}
              />
              <Text fz="xs" c={qrLeft <= 30 ? 'red' : 'dimmed'}>{t('QR-код дійсний ще')}{' '}{formatSeconds(qrLeft)}
              </Text>
            </Stack>
            <Text fz="xs" c="dimmed">{t('Якщо камера недоступна, введіть ключ вручну:')}{' '}<Code>{setup.secret}</Code>
            </Text>
            <Text fz="sm">{t('2. Введіть шестизначний код, який показує застосунок:')}</Text>
            {codeInput}
          </Stack>
        ) : (
          <Stack gap="sm">
            <Alert color="orange" icon={<IconClockX size={18} />} title={t('Час дії QR-коду минув')}>{t('З міркувань безпеки QR-код діє')}{' '}{formatSeconds(setup.expiresInSeconds)}{t('. Якщо ви вже додали обліковий запис у застосунок, видаліть його там і відскануйте новий код.')}</Alert>
            <Group gap="sm">
              <Button leftSection={<IconRefresh size={18} />} onClick={startTotp} loading={busy}>{t('Отримати новий QR-код')}</Button>
              {cancel}
            </Group>
          </Stack>
        )
      ) : step === 'email-setup' ? (
        <Stack gap="sm">
          <Text fz="sm">{t('Ми надіслали код на')}{' '}<b>{sentTo}</b>{t('. Введіть його, щоб підтвердити, що листи доходять:')}</Text>
          {codeInput}
        </Stack>
      ) : (
        <Stack gap={8}>
          {methodRow('totp')}
          {methodRow('email')}
        </Stack>
      )}
    </Card>
  );
}

function PasswordCard() {
  const { setUser } = useAuth();
  const [busy, setBusy] = useState(false);
  const form = useForm({
    // Each field is checked as soon as the user leaves it, not only when the form is saved
    validateInputOnBlur: true,
    initialValues: { currentPassword: '', newPassword: '', repeat: '' },
    validate: {
      currentPassword: (v) => (v ? null : t('Введіть поточний пароль')),
      newPassword: (v) =>
        v.length < 8 ? t('Щонайменше 8 символів') : !/\d/.test(v) || !/[A-Za-zА-Яа-яІіЇїЄєҐґ]/.test(v) ? t('Потрібні літера і цифра') : null,
      repeat: (v, values) => (v === values.newPassword ? null : t('Паролі не збігаються')),
    },
  });

  const submit = form.onSubmit(async ({ currentPassword, newPassword }) => {
    setBusy(true);
    try {
      const { user } = await api<{ user: User }>('/auth/password', { method: 'POST', body: { currentPassword, newPassword } });
      setUser(user);
      form.reset();
      notifySuccess(t('Пароль змінено. Сесії на інших пристроях завершено'));
    } catch (e) {
      notifyError(e, form);
    } finally {
      setBusy(false);
    }
  });

  return (
    <Card withBorder padding="lg">
      <Title order={3} fz="h4" mb="md">{t('Зміна пароля')}</Title>
      <form onSubmit={submit} noValidate>
        <Stack gap="sm">
          <PasswordInput label={t('Поточний пароль')} autoComplete="current-password" {...form.getInputProps('currentPassword')} />
          <PasswordInput label={t('Новий пароль')} autoComplete="new-password" {...form.getInputProps('newPassword')} />
          <PasswordInput label={t('Повторіть новий пароль')} autoComplete="new-password" {...form.getInputProps('repeat')} />
          <Button type="submit" loading={busy} w="fit-content" mt="xs">{t('Змінити пароль')}</Button>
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
      <PageHeader title={t('Мій профіль')} description={`${user.firstName} ${user.lastName} · ${ROLE_LABELS[user.role]} · ${user.email}`} />
      {!user.twoFactorEnabled && user.role !== 'driver' && (
        <Alert color="orange" mb="lg">{t('Рекомендуємо увімкнути двофакторну автентифікацію: обліковий запис менеджера має доступ до даних клієнтів.')}</Alert>
      )}
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg">
        <TwoFactorCard />
        <PasswordCard />
        <TelegramCard role={user.role} />
      </SimpleGrid>
    </>
  );
}
