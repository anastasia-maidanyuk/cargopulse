import { Box, Skeleton, Text } from '@mantine/core';
import type { ReactNode } from 'react';

export type StatColor = 'indigo' | 'emerald' | 'coral' | 'amber' | 'violet' | 'sky';

/** Key figure on a gradient tile with an icon and a soft wave at the bottom. */
export function StatCard({
  label,
  value,
  hint,
  color,
  icon,
}: {
  label: string;
  value: ReactNode | undefined;
  hint?: ReactNode;
  color: StatColor;
  icon: ReactNode;
}) {
  return (
    <Box
      pos="relative"
      p="md"
      style={{
        background: `var(--cp-grad-${color})`,
        borderRadius: 'var(--mantine-radius-xl)',
        color: '#fff',
        overflow: 'hidden',
        minHeight: 122,
        boxShadow: '0 10px 24px rgba(79, 70, 229, 0.16)',
      }}
    >
      <Box
        pos="absolute"
        top={14}
        right={14}
        w={40}
        h={40}
        style={{ borderRadius: 12, background: 'rgba(255,255,255,0.22)', display: 'grid', placeItems: 'center' }}
      >
        {icon}
      </Box>
      <Text fz="sm" fw={500} style={{ opacity: 0.9 }} pr={48}>
        {label}
      </Text>
      {value === undefined ? (
        <Skeleton h={30} mt={10} w="55%" style={{ opacity: 0.4 }} />
      ) : (
        <Text fz={28} fw={800} mt={6} lh={1.15} style={{ letterSpacing: '-0.01em' }}>
          {value}
        </Text>
      )}
      {hint && (
        <Text fz="xs" mt={4} style={{ opacity: 0.85 }} pos="relative">
          {hint}
        </Text>
      )}
      <svg
        aria-hidden="true"
        viewBox="0 0 300 40"
        preserveAspectRatio="none"
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, width: '100%', height: 34, opacity: 0.22 }}
      >
        <path d="M0 32 C 40 22, 70 34, 110 24 S 180 10, 220 18 S 270 8, 300 4 L 300 40 L 0 40 Z" fill="#fff" />
      </svg>
    </Box>
  );
}
