'use client';

import { MantineProvider } from '@mantine/core';
import { ModalsProvider } from '@mantine/modals';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { cssVariablesResolver, theme } from '@/theme';
import { AuthProvider } from './auth-provider';
import { I18nProvider, useLocale } from './i18n-provider';

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            // Don't retry client errors such as 403/404
            retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
          },
        },
      })
  );

  return (
    <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} defaultColorScheme="auto">
      <QueryClientProvider client={queryClient}>
        <I18nProvider>
          <LocalizedShell>{children}</LocalizedShell>
        </I18nProvider>
      </QueryClientProvider>
    </MantineProvider>
  );
}

/** Rendered inside the language provider, so modal button labels follow the chosen language. */
function LocalizedShell({ children }: { children: ReactNode }) {
  useLocale();
  return (
    <ModalsProvider labels={{ confirm: t('Підтвердити'), cancel: t('Скасувати') }}>
      {/* Bottom corner, so toasts don't cover the notifications bell and the user menu in the header */}
      <Notifications position="bottom-right" />
      <AuthProvider>{children}</AuthProvider>
    </ModalsProvider>
  );
}
