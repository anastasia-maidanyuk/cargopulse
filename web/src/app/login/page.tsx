'use client';

import { Alert, Anchor, Box, Button, Center, Paper, PasswordInput, PinInput, Stack, Text, TextInput, Title } from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconAlertCircle, IconShieldLock } from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useAuth } from '@/components/auth-provider';
import { Logo } from '@/components/logo';
import { api, ApiError } from '@/lib/api';
import { translateError } from '@/lib/labels';
import type { User } from '@/lib/types';

type LoginResponse = { user: User; mfaRequired?: false } | { mfaRequired: true; mfaToken: string };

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

  const form = useForm({
    initialValues: { email: '', password: '' },
    validate: {
      email: (v) => (/^\S+@\S+\.\S+$/.test(v) ? null : 'Введіть коректний email'),
      password: (v) => (v ? null : 'Введіть пароль'),
    },
  });

  useEffect(() => {
    if (user) router.replace('/');
  }, [user, router]);

  const showError = (e: unknown) =>
    setError(e instanceof ApiError ? translateError(e.message) : 'Сервер недоступний. Спробуйте пізніше');

  const submit = form.onSubmit(async (values) => {
    setError(null);
    setSubmitting(true);
    try {
      const result = await api<LoginResponse>('/auth/login', { method: 'POST', body: values });
      if (result.mfaRequired) {
        setMfaToken(result.mfaToken);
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
    <Center mih="100vh" p="md" bg="indigo.0">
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
                  <Title order={2} fz="h3" ta="center" mb={4}>
                    Підтвердження входу
                  </Title>
                  <Text c="dimmed" fz="sm" ta="center">
                    Введіть шестизначний код із застосунку-автентифікатора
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
                    onComplete={verify}
                    disabled={submitting}
                    aria-label="Код підтвердження"
                  />
                </Center>
                <Button type="submit" loading={submitting} disabled={code.length !== 6} fullWidth>
                  Підтвердити
                </Button>
                <Anchor
                  component="button"
                  type="button"
                  fz="sm"
                  ta="center"
                  onClick={() => {
                    setMfaToken(null);
                    setError(null);
                  }}
                >
                  Повернутися до входу
                </Anchor>
              </Stack>
            </form>
          ) : (
            <>
              <Title order={2} fz="h3" mb={4}>
                Вхід до системи
              </Title>
              <Text c="dimmed" fz="sm" mb="lg">
                Використайте обліковий запис, виданий адміністратором
              </Text>
              <form onSubmit={submit} noValidate>
                <Stack>
                  {error && (
                    <Alert color="red" icon={<IconAlertCircle size={18} />}>
                      {error}
                    </Alert>
                  )}
                  <TextInput label="Email" placeholder="name@company.ua" autoComplete="email" {...form.getInputProps('email')} />
                  <PasswordInput label="Пароль" autoComplete="current-password" {...form.getInputProps('password')} />
                  <Button type="submit" loading={submitting} fullWidth mt="sm">
                    Увійти
                  </Button>
                </Stack>
              </form>
            </>
          )}
        </Paper>
      </Box>
    </Center>
  );
}
