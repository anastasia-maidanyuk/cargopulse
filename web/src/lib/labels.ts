import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { getLocale, localeFormats, t } from './i18n';
import type { OptimizationMethod, OrderStatus, ProofStatus, TripStatus, UserRole, VehicleStatus, VehicleType } from './types';

dayjs.extend(utc);
dayjs.extend(timezone);

// Trips are planned in Kyiv time, so timestamps are shown in Kyiv time whatever the browser timezone is
export const APP_TIMEZONE = 'Europe/Kyiv';

/** Labels are kept in Ukrainian and translated when read, so a language switch needs no other changes. */
function translated<K extends string>(map: Record<K, string>): Record<K, string> {
  const out = {} as Record<K, string>;
  for (const key of Object.keys(map) as K[]) Object.defineProperty(out, key, { enumerable: true, get: () => t(map[key]) });
  return out;
}

function statuses<K extends string>(map: Record<K, [label: string, color: string]>): Record<K, { label: string; color: string }> {
  const out = {} as Record<K, { label: string; color: string }>;
  for (const key of Object.keys(map) as K[]) {
    const [label, color] = map[key];
    out[key] = {
      color,
      get label() {
        return t(label);
      },
    };
  }
  return out;
}

export const ROLE_LABELS = translated<UserRole>({
  admin: 'Адміністратор',
  manager: 'Менеджер',
  driver: 'Водій',
});

export const VEHICLE_TYPE_LABELS = translated<VehicleType>({
  van: 'Фургон',
  truck_3_5t: 'Вантажівка 3,5 т',
  truck_7_5t: 'Вантажівка 7,5 т',
  truck_12t: 'Вантажівка 12 т',
  refrigerator: 'Рефрижератор',
  semi_trailer: 'Напівпричіп',
});

export const VEHICLE_STATUS = statuses<VehicleStatus>({
  available: ['Вільний', 'green'],
  on_trip: ['У рейсі', 'coral'],
  maintenance: ['На ТО', 'orange'],
});

export const ORDER_STATUS = statuses<OrderStatus>({
  new: ['Нове', 'gray'],
  planned: ['Заплановано', 'indigo'],
  in_transit: ['В дорозі', 'coral'],
  delivered: ['Доставлено', 'green'],
  delayed: ['Затримано', 'orange'],
  cancelled: ['Скасовано', 'red'],
});

export const TRIP_STATUS = statuses<TripStatus>({
  planned: ['Заплановано', 'indigo'],
  in_progress: ['В дорозі', 'coral'],
  completed: ['Завершено', 'green'],
  cancelled: ['Скасовано', 'red'],
});

export const PROOF_STATUS = statuses<ProofStatus>({
  pending: ['Перевіряється', 'gray'],
  approved: ['Підтверджено', 'green'],
  needs_review: ['На перевірці', 'orange'],
  rejected: ['Відхилено', 'red'],
});

export const toOptions = <K extends string>(labels: Record<K, string | { label: string }>) =>
  Object.entries(labels).map(([value, label]) => ({
    value,
    label: typeof label === 'string' ? label : (label as { label: string }).label,
  }));

const numberFormats = new Map<string, Intl.NumberFormat>();
export const formatNumber = (value: number | null | undefined) => {
  if (value == null) return '—';
  const intl = localeFormats().intl;
  if (!numberFormats.has(intl)) numberFormats.set(intl, new Intl.NumberFormat(intl, { maximumFractionDigits: 2 }));
  return numberFormats.get(intl)!.format(value);
};
export const formatDate = (value: string | null | undefined) => (value ? dayjs(value).format('DD.MM.YYYY') : '—');
export const formatDateTime = (value: string | null | undefined) =>
  value ? dayjs(value).tz(APP_TIMEZONE).format('DD.MM.YYYY HH:mm') : '—';

export const formatTime = (value: string | null | undefined) => (value ? dayjs(value).tz(APP_TIMEZONE).format('HH:mm') : '—');

/** 101 -> "1 год 41 хв" / "1 h 41 min" */
export const formatDuration = (minutes: number | null | undefined) => {
  if (minutes == null) return '—';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return t('{m} хв', { m });
  return m ? t('{h} год {m} хв', { h, m }) : t('{h} год', { h });
};

export const DISTANCE_SOURCE_LABELS = translated<'osrm' | 'haversine'>({
  osrm: 'дорогами (OSRM)',
  haversine: 'по прямій',
});

// Server messages are in English; in the Ukrainian interface the ones a user can trigger are translated here
const ERROR_TRANSLATIONS: Record<string, string> = {
  'Address not found, enter the coordinates manually': 'Адресу не знайдено на карті. Перевірте адресу або вкажіть координати вручну',
  'Latitude and longitude are given together': 'Вкажіть і широту, і довготу',
  'Driver license has expired': 'Посвідчення водія прострочене',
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

/** The licence is expired when its last valid day is before today (the user's local calendar) */
export const isLicenseExpired = (date: string | null | undefined) => !!date && date < new Date().toLocaleDateString('en-CA');

export const translateError = (message: string) => {
  // The server already answers in English
  if (getLocale() === 'en') return message;
  const wait = /^A new code can be requested in (\d+) s$/.exec(message);
  if (wait) return `Новий код можна запросити через ${wait[1]} с`;
  return ERROR_TRANSLATIONS[message] ?? message;
};

export const OPTIMIZATION_METHOD_LABELS = translated<OptimizationMethod>({
  current: 'Поточний порядок',
  nearest_neighbour: 'Найближчий сусід',
  two_opt: 'Найближчий сусід + 2-opt',
  two_opt_or_opt: 'Найближчий сусід + 2-opt + Or-opt',
  exact: 'Точний розв’язок (Гелд–Карп)',
});

// Problems found by the AI check; older records may hold free Ukrainian text, which is shown as is
const ISSUE_LABELS = translated<string>({
  not_waybill: 'Документ не є товарно-транспортною накладною',
  no_stamp: 'Відсутня печатка вантажоодержувача',
  no_signature: 'Відсутній підпис вантажоодержувача',
  address_mismatch: 'Адреса розвантаження не відповідає замовленню',
  unreadable: 'Документ погано читається',
  ai_unavailable: 'Автоматична перевірка недоступна',
  ai_failed: 'Не вдалося виконати автоматичну перевірку',
  ai_interrupted: 'Автоматичну перевірку перервано',
});

/** "no_stamp" -> "No consignee stamp"; the texts of several issues are joined with "; " */
export const issuesText = (issues: readonly string[] | null | undefined) =>
  (issues ?? []).filter(Boolean).map((i) => (i in ISSUE_LABELS ? ISSUE_LABELS[i] : i)).join('; ');

// Regions as named by alerts.in.ua and stored on delivery points; translated when shown
const REGIONS = [
  'Автономна Республіка Крим',
  'Волинська область',
  'Вінницька область',
  'Дніпропетровська область',
  'Донецька область',
  'Житомирська область',
  'Закарпатська область',
  'Запорізька область',
  'Івано-Франківська область',
  'м. Київ',
  'Київська область',
  'Кіровоградська область',
  'Луганська область',
  'Львівська область',
  'Миколаївська область',
  'Одеська область',
  'Полтавська область',
  'Рівненська область',
  'м. Севастополь',
  'Сумська область',
  'Тернопільська область',
  'Харківська область',
  'Херсонська область',
  'Хмельницька область',
  'Черкаська область',
  'Чернівецька область',
  'Чернігівська область',
];

export const regionName = (region: string | null | undefined) => (!region ? '—' : REGIONS.includes(region) ? t(region) : region);

/** Options for a region select, sorted in the current language */
export const regionOptions = () =>
  REGIONS.map((value) => ({ value, label: t(value) })).sort((a, b) => a.label.localeCompare(b.label, localeFormats().intl));

/** Outage groups of the power company: 1.1, 1.2 ... 6.2 */
export const OUTAGE_GROUPS = ['1', '2', '3', '4', '5', '6'].flatMap((q) => [`${q}.1`, `${q}.2`]);

/** {from: 9, to: 12} -> "09:00–12:00" */
export const formatHours = (periods: { from: number; to: number }[]) =>
  periods.map((p) => `${String(p.from).padStart(2, '0')}:00–${String(p.to).padStart(2, '0')}:00`).join(', ');
