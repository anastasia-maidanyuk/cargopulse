import { notifications } from '@mantine/notifications';
import { ApiError } from './api';
import { translateError } from './labels';

export const notifySuccess = (message: string) => notifications.show({ color: 'green', message });

/** Shows a notification and, for validation errors, highlights the fields in the form. */
export function notifyError(error: unknown, form?: { setErrors: (errors: Record<string, string>) => void }) {
  if (error instanceof ApiError) {
    if (form && error.errors.length) {
      form.setErrors(Object.fromEntries(error.errors.map((e) => [e.path, e.message])));
    }
    notifications.show({ color: 'red', title: 'Помилка', message: translateError(error.message) });
    return;
  }
  notifications.show({ color: 'red', title: 'Помилка', message: 'Не вдалося виконати запит. Перевірте з’єднання' });
}
