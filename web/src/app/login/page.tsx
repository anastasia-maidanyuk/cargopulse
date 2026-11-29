'use client';

import { Alert, Anchor, Box, Button, Center, Group, Paper, PasswordInput, PinInput, Stack, Text, TextInput, Title } from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconAlertCircle, IconDeviceMobile, IconMail, IconShieldLock } from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useAuth } from '@/components/auth-provider';
import { ColorSchemeToggle } from '@/components/color-scheme-toggle';
import { LanguageSwitch } from '@/components/language-switch';
import { Logo } from '@/components/logo';
import { api, ApiError } from '@/lib/api';
import { translateError } from '@/lib/labels';
import type { User } from '@/lib/types';
import { t } from '@/lib/i18n';

type LoginResponse =
  | { user: User; mfaRequired?: false }
  | { mfaRequired: true; mfaToken: string; method: 'totp' | 'email'; methods: ('totp' | 'email')[]; email?: string };

const RESEND_SECONDS = 60;

export default function LoginPage() {
  const router = useRouter();
  const { user, setUser } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Set after a correct password when the account has two-factor authentication
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  // Changing the key remounts the code input, which clears it and puts the cursor back after an error
  const [attempt, setAttempt] = useState(0);
  // Second factor by e-mail: masked address and the countdown before a new code can be requested
  const [method, setMethod] = useState<'totp' | 'email'>('totp');
  // Methods the account has; with both, the user can switch between the app and an e-mail code
  const [methods, setMethods] = useState<('totp' | 'email')[]>([]);
  const [emailSent, setEmailSent] = useState(false);
  const [maskedEmail, setMaskedEmail] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const [resending, setResending] = useState(false);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  const form = useForm({
    initialValues: { email: '', password: '' },
    validate: {
      email: (v) => (/^\S+@\S+\.\S+$/.test(v) ? null : t('Введіть коректний email')),
      password: (v) => (v ? null : t('Введіть пароль')),
    },
  });

  useEffect(() => {
    if (user) router.replace('/');
  }, [user, router]);

  const showError = (e: unknown) =>
    setError(e instanceof ApiError ? translateError(e.message) : t('Сервер недоступний. Спробуйте пізніше'));

  const submit = form.onSubmit(async (values) => {
    setError(null);
    setSubmitting(true);
    try {
      const result = await api<LoginResponse>('/auth/login', { method: 'POST', body: values });
      if (result.mfaRequired) {
        setMfaToken(result.mfaToken);
        setMethod(result.method);
        setMethods(result.methods ?? [result.method]);
        setEmailSent(result.method === 'email');
        setMaskedEmail(result.email ?? null);
        setResendIn(result.method === 'email' ? RESEND_SECONDS : 0);
        setCode('');
      } else {
        setUser(result.user);
      }
    } catch (e) {
      showError(e);
    } finally {
      setSubmitting(false);
    }
  });

  const resend = async () => {
    if (!mfaToken) return;
    setError(null);
    setResending(true);
    try {
      const sent = await api<{ email: string; resendAfterSeconds: number }>('/auth/2fa/email/resend', {
        method: 'POST',
        body: { mfaToken },
      });
      setMaskedEmail(sent.email);
      setResendIn(sent.resendAfterSeconds);
      setMethod('email');
      setEmailSent(true);
      setCode('');
      setAttempt((a) => a + 1);
    } catch (e) {
      showError(e);
      if (e instanceof ApiError && e.message.startsWith('Login session expired')) setMfaToken(null);
    } finally {
      setResending(false);
    }
  };

  const verify = async (value = code) => {
    if (!mfaToken || value.length !== 6) return;
    setError(null);
    setSubmitting(true);
    try {
      const { user } = await api<{ user: User }>('/auth/2fa/verify', { method: 'POST', body: { mfaToken, code: value } });
      setUser(user);
    } catch (e) {
      showError(e);
      setCode('');
      setAttempt((a) => a + 1);
      // The intermediate token lives 5 minutes; after that the password has to be entered again
      if (e instanceof ApiError && e.message.startsWith('Login session expired')) setMfaToken(null);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Center mih="100vh" p="md" bg="var(--cp-soft)" pos="relative">
      <Box pos="absolute" top={16} right={16}>
        <Group gap={4}>
          <LanguageSwitch />
          <ColorSchemeToggle />
        </Group>
      </Box>
      <Box w="100%" maw={420}>
        <Center mb="xl">
          <Logo size={48} withTagline />
        </Center>
        <Paper p="xl" shadow="md">
          {mfaToken ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                verify();
              }}
            >
              <Stack>
                <Center>
                  <IconShieldLock size={40} stroke={1.4} color="var(--mantine-color-indigo-6)" />
                </Center>
                <div>
                  <Title order={2} fz="h3" ta="center" mb={4}>{t('Підтвердження входу')}</Title>
                  <Text c="dimmed" fz="sm" ta="center">
                    {method === 'email' ? (
                      <>{t('Ми надіслали шестизначний код на')}{' '}<b>{maskedEmail}</b>{t('. Код діє 10 хвилин')}</>
                    ) : (
                      t('Введіть шестизначний код із застосунку-автентифікатора')
                    )}
                  </Text>
                </div>
                {error && (
                  <Alert color="red" icon={<IconAlertCircle size={18} />}>
                    {error}
                  </Alert>
                )}
                <Center>
                  <PinInput
                    key={attempt}
                    length={6}
                    type="number"
                    oneTimeCode
                    autoFocus
                    value={code}
                    onChange={setCode}
                    disabled={submitting}
                    aria-label={t('Код підтвердження')}
                  />
                </Center>
                <Button type="submit" loading={submitting} disabled={code.length !== 6} fullWidth>{t('Підтвердити')}</Button>
                {method === 'email' && (
                  <Button variant="subtle" size="compact-sm" onClick={resend} loading={resending} disabled={resendIn > 0}>
                    {resendIn > 0 ? t('Надіслати код ще раз через {resendIn} с', { resendIn }) : t('Надіслати код ще раз')}
                  </Button>
                )}
                {methods.length > 1 &&
                  (method === 'totp' ? (
                    <Button
                      variant="light"
                      size="compact-sm"
                      leftSection={<IconMail size={14} />}
                      loading={resending}
                      onClick={() => {
                        setError(null);
                        // A code already sent in this login is reused instead of asking for a new letter
                        if (emailSent) setMethod('email');
                        else resend();
                      }}
                    >
                      {t('Немає телефона? Отримати код на пошту')}
                    </Button>
                  ) : (
                    <Button
                      variant="light"
                      size="compact-sm"
                      leftSection={<IconDeviceMobile size={14} />}
                      onClick={() => {
                        setError(null);
                        setMethod('totp');
                        setCode('');
                        setAttempt((a) => a + 1);
                      }}
                    >
                      {t('Ввести код із застосунку-автентифікатора')}
                    </Button>
                  ))}
                <Anchor
                  component="button"
                  type="button"
                  fz="sm"
                  ta="center"
                  onClick={() => {
                    setMfaToken(null);
                    setError(null);
                  }}
                >{t('Повернутися до входу')}</Anchor>
              </Stack>
            </form>
          ) : (
            <>
              <Title order={2} fz="h3" mb={4}>{t('Вхід до системи')}</Title>
              <Text c="dimmed" fz="sm" mb="lg">{t('Використайте обліковий запис, виданий адміністратором')}</Text>
              <form onSubmit={submit} noValidate>
                <Stack>
                  {error && (
                    <Alert color="red" icon={<IconAlertCircle size={18} />}>
                      {error}
                    </Alert>
                  )}
                  <TextInput label="Email" placeholder="name@company.ua" autoComplete="email" {...form.getInputProps('email')} />
                  <PasswordInput label={t('Пароль')} autoComplete="current-password" {...form.getInputProps('password')} />
                  <Button type="submit" loading={submitting} fullWidth mt="sm">{t('Увійти')}</Button>
                </Stack>
              </form>
            </>
          )}
        </Paper>
      </Box>
    </Center>
  );
}
