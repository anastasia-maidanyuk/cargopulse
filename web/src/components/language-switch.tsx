'use client';

import { Button, Menu } from '@mantine/core';
import { IconCheck, IconLanguage } from '@tabler/icons-react';
import { LOCALES, t } from '@/lib/i18n';
import { useLocale } from './i18n-provider';

/** Interface language menu: Ukrainian or English. */
export function LanguageSwitch() {
  const { locale, setLocale } = useLocale();
  const current = LOCALES.find((l) => l.value === locale)!;
  return (
    <Menu position="bottom-end" width={170}>
      <Menu.Target>
        <Button
          variant="subtle"
          color="gray"
          size="compact-md"
          leftSection={<IconLanguage size={18} stroke={1.6} />}
          aria-label={t('Мова інтерфейсу')}
          px={8}
        >
          {current.short}
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{t('Мова інтерфейсу')}</Menu.Label>
        {LOCALES.map((l) => (
          <Menu.Item
            key={l.value}
            onClick={() => setLocale(l.value)}
            rightSection={l.value === locale ? <IconCheck size={14} /> : null}
          >
            {l.label}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
