import dayjs from 'dayjs';
import 'dayjs/locale/uk';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import type { OrderStatus, ProofStatus, TripStatus, UserRole, VehicleStatus, VehicleType } from './types';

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

export const PROOF_STATUS: Record<ProofStatus, { label: string; color: string }> = {
  pending: { label: 'Перевіряється', color: 'gray' },
  approved: { label: 'Підтверджено', color: 'green' },
  needs_review: { label: 'На перевірці', color: 'orange' },
  rejected: { label: 'Відхилено', color: 'red' },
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

export const formatTime = (value: string | null | undefined) => (value ? dayjs(value).tz(APP_TIMEZONE).format('HH:mm') : '—');

/** 101 -> "1 год 41 хв" */
export const formatDuration = (minutes: number | null | undefined) => {
  if (minutes == null) return '—';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h} год${m ? ` ${m} хв` : ''}` : `${m} хв`;
};

export const DISTANCE_SOURCE_LABELS: Record<'osrm' | 'haversine', string> = {
  osrm: 'дорогами (OSRM)',
  haversine: 'по прямій',
};

// Server messages are in English; the ones a user can actually trigger are translated here
const ERROR_TRANSLATIONS: Record<string, string> = {
  'Incorrect email or password': 'Неправильний email або пароль',
  'Too many login attempts, try again in 15 minutes': 'Забагато спроб входу. Спробуйте через 15 хвилин',
  'Record with such value already exists': 'Запис з таким значенням уже існує',
  'Record is used by other data': 'Запис використовується в інших даних, його не можна видалити',
  'Record is used by other data or references a missing record': 'Запис пов’язаний з іншими даними',
  'Validation failed': 'Перевірте правильність заповнення полів',
  Forbidden: 'Недостатньо прав для цієї дії',
  'Incorrect code': 'Неправильний код',
  'Login session expired, enter the password again': 'Час на введення коду минув. Увійдіть ще раз',
  'Too many attempts, try again in 15 minutes': 'Забагато спроб. Спробуйте через 15 хвилин',
  'Current password is incorrect': 'Поточний пароль неправильний',
  'Two-factor authentication is already enabled': 'Двофакторну автентифікацію вже увімкнено',
  'Two-factor authentication is not enabled': 'Двофакторну автентифікацію не увімкнено',
  'Start the setup first': 'Спочатку розпочніть налаштування',
  'QR code has expired, start the setup again': 'Час дії QR-коду минув. Отримайте новий QR-код',
  'File is too large (max 10 MB)': 'Файл завеликий (максимум 10 МБ)',
  'Only JPEG and PNG photos are accepted': 'Приймаються лише фото у форматі JPEG або PNG',
  'File is not a valid image': 'Файл не є зображенням',
  'Photo can be uploaded only during the trip': 'Фото можна завантажити лише під час рейсу',
  'Trip has no orders': 'У рейсі немає замовлень',
  'Only photos waiting for review can be reviewed': 'Це фото вже розглянуто',
  'Could not send the code, try again later': 'Не вдалося надіслати код. Спробуйте пізніше',
  'E-mail sending is not configured': 'Надсилання листів не налаштовано на сервері',
  'Two-factor authentication by e-mail is not enabled': 'Коди на пошту не увімкнено',
};

export const translateError = (message: string) => {
  const wait = /^A new code can be requested in (\d+) s$/.exec(message);
  if (wait) return `Новий код можна запросити через ${wait[1]} с`;
  return ERROR_TRANSLATIONS[message] ?? message;
};

export const OPTIMIZATION_METHOD_LABELS: Record<import('./types').OptimizationMethod, string> = {
  current: 'Поточний порядок',
  nearest_neighbour: 'Найближчий сусід',
  two_opt: 'Найближчий сусід + 2-opt',
  two_opt_or_opt: 'Найближчий сусід + 2-opt + Or-opt',
  exact: 'Точний розв’язок (Гелд–Карп)',
};
