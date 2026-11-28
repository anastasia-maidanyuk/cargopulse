'use client';

import { Group, Menu, Text, ThemeIcon, UnstyledButton } from '@mantine/core';
import { IconCheck, IconChevronDown } from '@tabler/icons-react';
import { type Locale, LOCALES, t } from '@/lib/i18n';
import { useLocale } from './i18n-provider';

/** Small flags drawn as SVG, so they look the same on every system (Windows has no flag emoji). */
function Flag({ locale, size = 20 }: { locale: Locale; size?: number }) {
  const h = Math.round(size * 0.7);
  const common = { width: size, height: h, style: { borderRadius: 4, display: 'block', boxShadow: '0 0 0 1px rgba(30,27,75,.12)' } };
  if (locale === 'uk') {
    return (
      <svg viewBox="0 0 3 2" {...common} aria-hidden="true">
        <rect width="3" height="1" fill="#0057B7" />
        <rect y="1" width="3" height="1" fill="#FFD700" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 60 30" preserveAspectRatio="none" {...common} aria-hidden="true">
      <rect width="60" height="30" fill="#012169" />
      <path d="M0 0 L60 30 M60 0 L0 30" stroke="#fff" strokeWidth="6" />
      <path d="M0 0 L60 30 M60 0 L0 30" stroke="#C8102E" strokeWidth="2.5" />
      <path d="M30 0 V30 M0 15 H60" stroke="#fff" strokeWidth="10" />
      <path d="M30 0 V30 M0 15 H60" stroke="#C8102E" strokeWidth="6" />
    </svg>
  );
}

/** Interface language: a pill with the flag in the header and a menu of language cards. */
export function LanguageSwitch() {
  const { locale, setLocale } = useLocale();
  const current = LOCALES.find((l) => l.value === locale)!;

  return (
    <Menu position="bottom-end" width={230} radius="lg" shadow="lg" offset={8} transitionProps={{ transition: 'pop-top-right' }}>
      <Menu.Target>
        <UnstyledButton
          aria-label={t('Мова інтерфейсу')}
          px={10}
          h={34}
          style={{
            borderRadius: 999,
            background: 'var(--cp-surface)',
            boxShadow: 'var(--cp-card-shadow)',
            border: '1px solid var(--cp-card-border)',
          }}
        >
          <Group gap={8} wrap="nowrap">
            <Flag locale={locale} size={20} />
            <Text fz="sm" fw={700} c="var(--cp-ink)">
              {current.short}
            </Text>
            <IconChevronDown size={14} stroke={2} color="var(--mantine-color-dimmed)" />
          </Group>
        </UnstyledButton>
      </Menu.Target>

      <Menu.Dropdown p={6}>
        <Text fz={11} fw={700} tt="uppercase" c="dimmed" px={10} pt={6} pb={8} style={{ letterSpacing: '0.06em' }}>
          {t('Мова інтерфейсу')}
        </Text>
        {LOCALES.map((l) => {
          const active = l.value === locale;
          return (
            <Menu.Item
              key={l.value}
              onClick={() => setLocale(l.value)}
              p={8}
              mb={2}
              style={{ borderRadius: 12, background: active ? 'var(--cp-soft)' : undefined }}
              leftSection={<Flag locale={l.value} size={26} />}
              rightSection={
                active ? (
                  <ThemeIcon size={22} radius="xl" color="indigo">
                    <IconCheck size={14} stroke={2.5} />
                  </ThemeIcon>
                ) : null
              }
            >
              <Text fz="sm" fw={active ? 700 : 500} lh={1.2}>
                {l.label}
              </Text>
              <Text fz="xs" c="dimmed" lh={1.2}>
                {l.other}
              </Text>
            </Menu.Item>
          );
        })}
      </Menu.Dropdown>
    </Menu>
  );
}
