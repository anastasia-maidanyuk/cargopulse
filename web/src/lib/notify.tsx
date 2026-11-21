import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconBell, IconCircleCheck, IconExclamationCircle, IconInfoCircle } from '@tabler/icons-react';
import { ApiError } from './api';
import { translateError } from './labels';

export type ToastKind = 'success' | 'error' | 'warning' | 'info' | 'event';

const KINDS: Record<ToastKind, { color: string; title: string; icon: React.ReactNode; autoClose: number }> = {
  success: { color: 'green', title: 'Готово', icon: <IconCircleCheck size={20} stroke={1.8} />, autoClose: 4000 },
  error: { color: 'red', title: 'Помилка', icon: <IconExclamationCircle size={20} stroke={1.8} />, autoClose: 7000 },
  warning: { color: 'orange', title: 'Зверніть увагу', icon: <IconAlertTriangle size={20} stroke={1.8} />, autoClose: 8000 },
  info: { color: 'indigo', title: 'До відома', icon: <IconInfoCircle size={20} stroke={1.8} />, autoClose: 5000 },
  // Real-time notifications from the server (SSE)
  event: { color: 'indigo', title: 'Нове сповіщення', icon: <IconBell size={20} stroke={1.8} />, autoClose: 6000 },
};

/** One look for every toast in the app: a tinted icon, a title and an optional message. */
export function toast(kind: ToastKind, message?: string, title?: string) {
  const k = KINDS[kind];
  notifications.show({
    color: k.color,
    icon: k.icon,
    title: title ?? k.title,
    message,
    autoClose: k.autoClose,
  });
}

export const notifySuccess = (message: string, title?: string) => toast('success', message, title);

/** Shows an error toast and, for validation errors, highlights the fields in the form. */
export function notifyError(error: unknown, form?: { setErrors: (errors: Record<string, string>) => void }) {
  if (error instanceof ApiError) {
    if (form && error.errors.length) {
      form.setErrors(Object.fromEntries(error.errors.map((e) => [e.path, e.message])));
    }
    toast('error', translateError(error.message));
    return;
  }
  toast('error', 'Не вдалося виконати запит. Перевірте з’єднання');
}
