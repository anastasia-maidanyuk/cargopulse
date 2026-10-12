export const ORDER_STATUS_LABELS: Record<string, string> = {
  new: 'Нові',
  planned: 'Заплановані',
  in_transit: 'В дорозі',
  delivered: 'Доставлені',
  delayed: 'Затримані',
  cancelled: 'Скасовані',
};

export const TRIP_STATUS_LABELS: Record<string, string> = {
  planned: 'Заплановано',
  in_progress: 'В дорозі',
  completed: 'Завершено',
  cancelled: 'Скасовано',
};

export const VEHICLE_STATUS_LABELS: Record<string, string> = {
  available: 'Вільний',
  on_trip: 'У рейсі',
  maintenance: 'На ТО',
};

const dateFormat = new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', day: '2-digit', month: '2-digit', year: 'numeric' });
const dateTimeFormat = new Intl.DateTimeFormat('uk-UA', {
  timeZone: 'Europe/Kyiv',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const numberFormat = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2 });

/** Accepts a 'YYYY-MM-DD' date or a timestamp; timestamps are shown as the Kyiv calendar day. */
export const formatDate = (value: string | Date) =>
  dateFormat.format(typeof value === 'string' && value.length === 10 ? new Date(`${value}T12:00:00Z`) : new Date(value));
export const formatDateTime = (value: string | Date) => dateTimeFormat.format(new Date(value)).replace(',', '');
export const formatNumber = (value: number | null | undefined) => (value === null || value === undefined ? '—' : numberFormat.format(value));
export const formatPercent = (value: number | null | undefined) => (value === null || value === undefined ? '—' : `${numberFormat.format(value)} %`);
