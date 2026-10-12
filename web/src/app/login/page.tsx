'use client';

import { Alert, Box, Button, Center, Paper, PasswordInput, Stack, Text, TextInput, Title } from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconAlertCircle } from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useAuth } from '@/components/auth-provider';
import { Logo } from '@/components/logo';
import { api, ApiError } from '@/lib/api';
import { translateError } from '@/lib/labels';
import type { User } from '@/lib/types';

export default function LoginPage() {
  const router = useRouter();
  const { user, setUser } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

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

  const submit = form.onSubmit(async (values) => {
    setError(null);
    setSubmitting(true);
    try {
      const { user } = await api<{ user: User }>('/auth/login', { method: 'POST', body: values });
      setUser(user);
    } catch (e) {
      setError(e instanceof ApiError ? translateError(e.message) : 'Сервер недоступний. Спробуйте пізніше');
    } finally {
      setSubmitting(false);
    }
  });

  return (
    <Center
      mih="100vh"
      p="md"
      bg="indigo.0"
    >
      <Box w="100%" maw={420}>
        <Center mb="xl">
          <Logo size={48} withTagline />
        </Center>
        <Paper p="xl" shadow="md">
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
        </Paper>
      </Box>
    </Center>
  );
}
