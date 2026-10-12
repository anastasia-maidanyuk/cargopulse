import dayjs from 'dayjs';
import 'dayjs/locale/uk';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import type { OrderStatus, TripStatus, UserRole, VehicleStatus, VehicleType } from './types';

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.locale('uk');

// Trips are planned in Kyiv time, so timestamps are shown in Kyiv time whatever the browser timezone is
export const APP_TIMEZONE = 'Europe/Kyiv';

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Адміністратор',
  manager: 'Менеджер',
  driver: 'Водій',
};

export const VEHICLE_TYPE_LABELS: Record<VehicleType, string> = {
  van: 'Фургон',
  truck_3_5t: 'Вантажівка 3,5 т',
  truck_7_5t: 'Вантажівка 7,5 т',
  truck_12t: 'Вантажівка 12 т',
  refrigerator: 'Рефрижератор',
  semi_trailer: 'Напівпричіп',
};

export const VEHICLE_STATUS: Record<VehicleStatus, { label: string; color: string }> = {
  available: { label: 'Вільний', color: 'green' },
  on_trip: { label: 'У рейсі', color: 'coral' },
  maintenance: { label: 'На ТО', color: 'orange' },
};

export const ORDER_STATUS: Record<OrderStatus, { label: string; color: string }> = {
  new: { label: 'Нове', color: 'gray' },
  planned: { label: 'Заплановано', color: 'indigo' },
  in_transit: { label: 'В дорозі', color: 'coral' },
  delivered: { label: 'Доставлено', color: 'green' },
  delayed: { label: 'Затримано', color: 'orange' },
  cancelled: { label: 'Скасовано', color: 'red' },
};

export const TRIP_STATUS: Record<TripStatus, { label: string; color: string }> = {
  planned: { label: 'Заплановано', color: 'indigo' },
  in_progress: { label: 'В дорозі', color: 'coral' },
  completed: { label: 'Завершено', color: 'green' },
  cancelled: { label: 'Скасовано', color: 'red' },
};

export const toOptions = <K extends string>(labels: Record<K, string | { label: string }>) =>
  Object.entries(labels).map(([value, label]) => ({
    value,
    label: typeof label === 'string' ? label : (label as { label: string }).label,
  }));

const numberFormat = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2 });
export const formatNumber = (value: number | null | undefined) => (value == null ? '—' : numberFormat.format(value));
export const formatDate = (value: string | null | undefined) => (value ? dayjs(value).format('DD.MM.YYYY') : '—');
export const formatDateTime = (value: string | null | undefined) =>
  value ? dayjs(value).tz(APP_TIMEZONE).format('DD.MM.YYYY HH:mm') : '—';

// Server messages are in English; the ones a user can actually trigger are translated here
const ERROR_TRANSLATIONS: Record<string, string> = {
  'Incorrect email or password': 'Неправильний email або пароль',
  'Too many login attempts, try again in 15 minutes': 'Забагато спроб входу. Спробуйте через 15 хвилин',
  'Record with such value already exists': 'Запис з таким значенням уже існує',
  'Record is used by other data': 'Запис використовується в інших даних, його не можна видалити',
  'Record is used by other data or references a missing record': 'Запис пов’язаний з іншими даними',
  'Validation failed': 'Перевірте правильність заповнення полів',
  Forbidden: 'Недостатньо прав для цієї дії',
};

export const translateError = (message: string) => ERROR_TRANSLATIONS[message] ?? message;
