import { Group, Text } from '@mantine/core';
import { BRAND } from '@/theme';
import { t } from '@/lib/i18n';

/** Monogram: white "C" embracing a coral "P" on an indigo tile. */
export function LogoMark({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <rect width="48" height="48" rx="12" fill={BRAND.primary} />
      <path d="M27 15.5 A10 10 0 1 0 27 32.5" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
      <path
        d="M25 24 V34 M25 14 H31 a5 5 0 0 1 0 10 H25"
        fill="none"
        stroke={BRAND.accent}
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Logo({ size = 36, withTagline = false }: { size?: number; withTagline?: boolean }) {
  return (
    <Group gap={size * 0.3} wrap="nowrap">
      <LogoMark size={size} />
      <div>
        <Text fw={800} fz={size * 0.58} lh={1} c="var(--cp-ink)" style={{ letterSpacing: '-0.02em' }}>
          Cargo
          <Text span inherit c={BRAND.primary}>
            Pulse
          </Text>
        </Text>
        {withTagline && (
          <Text fz="sm" c="dimmed" mt={4}>{t('моніторинг вантажоперевезень')}</Text>
        )}
      </div>
    </Group>
  );
}
