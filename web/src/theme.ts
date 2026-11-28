import { createTheme, type CSSVariablesResolver, type MantineColorsTuple, Notification } from '@mantine/core';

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

// Dark scheme in deep navy instead of neutral grey, so it stays close to the indigo brand
const dark: MantineColorsTuple = [
  '#d6d8e6',
  '#b4b7cc',
  '#9195b0',
  '#6c7090',
  '#4b4f6e',
  '#363a57',
  '#272a44',
  '#1c1e34',
  '#141628',
  '#0d0e1c',
];

export const theme = createTheme({
  primaryColor: 'indigo',
  primaryShade: { light: 6, dark: 5 },
  colors: { indigo, coral, dark },
  black: BRAND.ink,
  fontFamily: 'var(--font-inter), system-ui, sans-serif',
  headings: { fontFamily: 'var(--font-inter), system-ui, sans-serif', fontWeight: '700' },
  defaultRadius: 'md',
  radius: { lg: '16px', xl: '22px' },
  components: {
    // Soft white cards on the lavender background; in the dark theme a thin border instead of a shadow
    Paper: {
      defaultProps: { withBorder: true, radius: 'lg' },
      styles: { root: { borderColor: 'var(--cp-card-border)', boxShadow: 'var(--cp-card-shadow)', backgroundColor: 'var(--cp-surface)' } },
    },
    Card: {
      defaultProps: { radius: 'lg' },
      styles: { root: { borderColor: 'var(--cp-card-border)', boxShadow: 'var(--cp-card-shadow)', backgroundColor: 'var(--cp-surface)' } },
    },
    Button: { defaultProps: { radius: 'md' } },
    Badge: {
      defaultProps: { variant: 'light', radius: 'sm' },
      styles: {
        root: { textTransform: 'none', fontWeight: 600, overflow: 'visible', flexShrink: 0 },
        label: { overflow: 'visible' },
      },
    },
    Title: { styles: { root: { color: 'var(--cp-ink)' } } },
    // Toasts: card with a coloured stripe on the left and the icon in a tinted circle
    Notification: Notification.extend({
      defaultProps: { radius: 'lg', withBorder: true },
      styles: (_theme, props) => {
        const color = props.color ?? 'indigo';
        return {
          root: {
            padding: '12px 14px 12px 16px',
            backgroundColor: 'var(--cp-surface)',
            boxShadow: `inset 4px 0 0 var(--mantine-color-${color}-filled), var(--cp-toast-shadow)`,
          },
          icon: {
            width: 36,
            height: 36,
            backgroundColor: `var(--mantine-color-${color}-light)`,
            color: `var(--mantine-color-${color}-light-color)`,
          },
          title: { fontWeight: 600, fontSize: 14, marginBottom: 2, color: 'var(--cp-ink)' },
          description: { fontSize: 13, lineHeight: 1.45, color: 'var(--mantine-color-dimmed)' },
        };
      },
    }),
  },
});

/** Colours that differ between the light and the dark scheme; components use them as var(--cp-*). */
export const cssVariablesResolver: CSSVariablesResolver = () => ({
  // Gradients of the key figure cards and the menu, as in the bright dashboard style
  variables: {
    '--cp-grad-indigo': 'linear-gradient(135deg, #6366F1 0%, #4338CA 100%)',
    '--cp-grad-emerald': 'linear-gradient(135deg, #34D399 0%, #059669 100%)',
    '--cp-grad-coral': 'linear-gradient(135deg, #FB7185 0%, #E11D48 100%)',
    '--cp-grad-amber': 'linear-gradient(135deg, #FBBF24 0%, #D97706 100%)',
    '--cp-grad-violet': 'linear-gradient(135deg, #A78BFA 0%, #7C3AED 100%)',
    '--cp-grad-sky': 'linear-gradient(135deg, #38BDF8 0%, #0369A1 100%)',
  },
  light: {
    '--cp-ink': BRAND.ink,
    '--cp-app-bg': '#EEF0FB',
    '--cp-surface': '#ffffff',
    '--cp-soft': 'var(--mantine-color-indigo-0)',
    '--cp-muted': 'var(--mantine-color-gray-1)',
    '--cp-success-soft': 'var(--mantine-color-green-0)',
    '--cp-success-text': 'var(--mantine-color-green-8)',
    '--cp-accent-text': 'var(--mantine-color-indigo-7)',
    '--cp-strong-text': 'var(--mantine-color-indigo-9)',
    '--cp-divider': 'var(--mantine-color-gray-2)',
    '--cp-toast-shadow': '0 10px 30px rgba(30, 27, 75, 0.14)',
    '--cp-card-border': 'transparent',
    '--cp-card-shadow': '0 8px 28px rgba(79, 70, 229, 0.08)',
    '--cp-nav-bg': 'linear-gradient(180deg, #4F46E5 0%, #3730A3 100%)',
  },
  dark: {
    '--cp-ink': 'var(--mantine-color-dark-0)',
    '--cp-app-bg': 'var(--mantine-color-dark-8)',
    '--cp-surface': 'var(--mantine-color-dark-7)',
    '--cp-soft': 'rgba(99, 102, 241, 0.14)',
    '--cp-muted': 'var(--mantine-color-dark-6)',
    '--cp-success-soft': 'rgba(64, 192, 87, 0.12)',
    '--cp-success-text': 'var(--mantine-color-green-4)',
    '--cp-accent-text': 'var(--mantine-color-indigo-3)',
    '--cp-strong-text': '#FFFFFF',
    '--cp-divider': 'var(--mantine-color-dark-5)',
    '--cp-toast-shadow': '0 10px 30px rgba(0, 0, 0, 0.45)',
    '--cp-card-border': 'var(--mantine-color-dark-5)',
    '--cp-card-shadow': 'none',
    '--cp-nav-bg': 'linear-gradient(180deg, #3730A3 0%, #1E1B4B 100%)',
    // Grey badges ("New", "Off") would be almost black on the navy background
    '--mantine-color-gray-light': 'rgba(145, 149, 176, 0.18)',
    '--mantine-color-gray-light-color': 'var(--mantine-color-dark-1)',
  },
});
