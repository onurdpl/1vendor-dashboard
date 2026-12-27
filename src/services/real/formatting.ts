const DEFAULT_CURRENCY = 'TRY';
const DEFAULT_DATE_LOCALE = 'en-US';

export type SafeDateParts = {
  date: string;
  time: string;
};

export function parseSafeDate(value: string | number | Date | null | undefined) {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function getSafeTimestamp(value: string | number | Date | null | undefined, fallback = Number.POSITIVE_INFINITY) {
  return parseSafeDate(value)?.getTime() ?? fallback;
}

export function formatDateTime(
  value: string | number | Date | null | undefined,
  options: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  },
  fallback = '—',
) {
  const date = parseSafeDate(value);
  if (!date) {
    return fallback;
  }

  try {
    return new Intl.DateTimeFormat(DEFAULT_DATE_LOCALE, options).format(date);
  } catch {
    return fallback;
  }
}

export function formatDateParts(
  value: string | number | Date | null | undefined,
  fallback: SafeDateParts = { date: '—', time: '' },
) {
  const date = parseSafeDate(value);
  if (!date) {
    return fallback;
  }

  return {
    date: formatDateTime(
      date,
      {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      },
      fallback.date,
    ),
    time: formatDateTime(
      date,
      {
        hour: '2-digit',
        minute: '2-digit',
      },
      fallback.time,
    ),
  };
}

/** Human-facing event instants use the approved dashboard calendar, never runtime TZ. */
export const BUSINESS_TIME_ZONE = 'Europe/Istanbul';
export function formatBusinessDateTime(
  value: string | number | Date | null | undefined,
  options: Intl.DateTimeFormatOptions = {month:'short',day:'numeric',year:'numeric',hour:'2-digit',minute:'2-digit'},
  fallback = '—',
) {
  return formatDateTime(value, {timeZone: BUSINESS_TIME_ZONE, ...options}, fallback);
}
export function businessCalendarDay(value: string | number | Date | null | undefined) {
  const date = parseSafeDate(value);
  if (!date) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone:BUSINESS_TIME_ZONE,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);
  const get = (type:string) => parts.find(part=>part.type===type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
/** Civil-day distance is presentation only; never use it for maturity or deadlines. */
export function businessDayDistance(value: string | number | Date | null | undefined, now: Date = new Date()) {
  const day=businessCalendarDay(value),today=businessCalendarDay(now);
  return day&&today?Math.round((Date.parse(today+'T00:00:00Z')-Date.parse(day+'T00:00:00Z'))/86400000):null;
}
/** Literal reporting/document dates do not represent event instants. */
export function formatCalendarDate(value: string | null | undefined,
  options: Intl.DateTimeFormatOptions = {year:'numeric',month:'short',day:'numeric'},fallback='—') {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return fallback;
  const date=parseSafeDate(value+'T00:00:00.000Z');
  if (!date || date.toISOString().slice(0,10)!==value) return fallback;
  return formatDateTime(date,{...options,timeZone:'UTC'},fallback);
}

export function safeArray<T>(value: readonly T[] | null | undefined): T[];
export function safeArray<T = unknown>(value: unknown): T[];
export function safeArray<T = unknown>(value: unknown): T[] {
  return Array.isArray(value) ? [...(value as T[])] : [];
}

export function safeStatusLabel(value: string | null | undefined, fallback = 'Unknown') {
  return toTitleCaseLabel((value?.trim() || fallback).toLowerCase());
}

export function formatCurrency(amount: string | number | null | undefined, currency = DEFAULT_CURRENCY) {
  const value = Number(amount ?? 0);
  const safeValue = Number.isFinite(value) ? value : 0;
  const safeCurrency = /^[A-Z]{3}$/.test(currency) ? currency : DEFAULT_CURRENCY;

  try {
    return safeValue.toLocaleString('en-US', {
      style: 'currency',
      currency: safeCurrency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  } catch {
    return safeValue.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }
}

export function toTitleCaseLabel(value: string | null | undefined) {
  if (!value) {
    return 'Not available';
  }

  return value
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}
