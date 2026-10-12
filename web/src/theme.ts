import { createTheme, type MantineColorsTuple } from '@mantine/core';

// Indigo & Coral palette
export const BRAND = {
  primary: '#4F46E5',
  primaryLight: '#EEF2FF',
  accent: '#FB7185',
  ink: '#1E1B4B',
  background: '#F8FAFC',
  border: '#E2E8F0',
};

const indigo: MantineColorsTuple = [
  '#eef2ff',
  '#e0e7ff',
  '#c7d2fe',
  '#a5b4fc',
  '#818cf8',
  '#6366f1',
  '#4f46e5',
  '#4338ca',
  '#3730a3',
  '#312e81',
];

const coral: MantineColorsTuple = [
  '#fff1f2',
  '#ffe4e6',
  '#fecdd3',
  '#fda4af',
  '#fb7185',
  '#f43f5e',
  '#e11d48',
  '#be123c',
  '#9f1239',
  '#881337',
];

export const theme = createTheme({
  primaryColor: 'indigo',
  primaryShade: { light: 6, dark: 5 },
  colors: { indigo, coral },
  black: BRAND.ink,
  fontFamily: 'var(--font-inter), system-ui, sans-serif',
  headings: { fontFamily: 'var(--font-inter), system-ui, sans-serif', fontWeight: '700' },
  defaultRadius: 'md',
  components: {
    Paper: { defaultProps: { withBorder: true, radius: 'md' } },
    Badge: {
      defaultProps: { variant: 'light', radius: 'sm' },
      styles: {
        root: { textTransform: 'none', fontWeight: 600, overflow: 'visible', flexShrink: 0 },
        label: { overflow: 'visible' },
      },
    },
    Title: { styles: { root: { color: BRAND.ink } } },
  },
});
