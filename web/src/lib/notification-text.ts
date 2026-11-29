import { t } from './i18n';
import { formatDate, issuesText, regionName } from './labels';
import type { AppNotification } from './types';

type Params = Record<string, unknown>;
const str = (v: unknown) => (v == null ? '' : String(v));

/**
 * Phrases a notification in the current language from its type and event data.
 * Older rows (without params) and unknown types fall back to the Ukrainian text stored by the server.
 */
export function notificationText(n: Pick<AppNotification, 'type' | 'title' | 'body' | 'params'>): { title: string; body: string | null } {
  const p = n.params as Params | null | undefined;
  if (!p) return { title: n.title, body: n.body };
  const number = str(p.number);
  const issues = issuesText(p.issues as string[] | undefined);

  switch (n.type) {
    case 'trip_assigned':
      return {
        title: p.created
          ? t('Новий рейс №{tripId} на {date}', { tripId: str(p.tripId), date: formatDate(str(p.date)) })
          : t('До рейсу №{tripId} додано замовлення', { tripId: str(p.tripId) }),
        body: t('{routeName}: замовлень додано {count}', { routeName: str(p.routeName), count: str(p.ordersAdded) }),
      };
    case 'trip_status':
      return {
        title:
          p.status === 'in_progress'
            ? t('Рейс №{tripId} розпочато', { tripId: str(p.tripId) })
            : t('Рейс №{tripId} завершено', { tripId: str(p.tripId) }),
        body: null,
      };
    case 'order_delayed':
      return { title: t('Затримка доставки {number}', { number }), body: str(p.clientName) || null };
    case 'proof_review':
      return {
        title: t('Фото ТТН {number} потребує перевірки', { number }),
        body: issues || t('Автоматична перевірка не підтвердила документ'),
      };
    case 'proof_sent_to_review':
      return {
        title: t('Фото ТТН {number} передано менеджеру', { number }),
        body: issues || t('Автоматична перевірка не підтвердила документ'),
      };
    case 'proof_approved':
      return p.auto
        ? { title: t('Фото ТТН {number} підтверджено автоматично', { number }), body: t('Доставку зараховано') }
        : { title: t('Фото ТТН {number} підтверджено', { number }), body: str(p.comment) || null };
    case 'proof_rejected':
      return { title: t('Фото ТТН {number} відхилено', { number }), body: str(p.comment) || null };
    case 'proofs_interrupted':
      return {
        title: t('Фото ТТН потребують перевірки: {count}', { count: str(p.count) }),
        body: t('Автоматичну перевірку перервано перезапуском сервера'),
      };
    case 'air_alert':
      return p.active
        ? {
            title: t('Повітряна тривога: {region}', { region: regionName(str(p.region)) }),
            body: p.tripId ? t('Дотримуйтесь правил безпеки, за потреби перечекайте в укритті') : null,
          }
        : { title: t('Відбій тривоги: {region}', { region: regionName(str(p.region)) }), body: null };
    default:
      return { title: n.title, body: n.body };
  }
}
