/**
 * The dates a customer reads (help center, portal, emails), in the brand's time
 * zone with Latin digits (DESIGN §7). English and Arabic are built from parts,
 * day first, because `en-GB` spells September "Sept" and the artboards do not;
 * every other language is formatted by `Intl` in the registry's locale, which
 * gives Persian its own calendar.
 */
import { type CustomerLocale, LOCALE_REGISTRY } from './locales.js';

/** A zone `Intl` accepts: the one given, or UTC for one it does not know. */
export const zoneOrUtc = (timeZone: string): string => {
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return timeZone;
  } catch {
    return 'UTC';
  }
};

const format = (
  tag: string,
  options: Intl.DateTimeFormatOptions,
  date: Date,
  timeZone: string,
): string => new Intl.DateTimeFormat(tag, { ...options, timeZone }).format(date);

/** `12 Sep` / `12 سبتمبر`, for English and Arabic only. */
const dayMonth = (date: Date, locale: 'en' | 'ar', zone: string): string => {
  const day = format('en-US', { day: 'numeric' }, date, zone);
  const month =
    locale === 'ar'
      ? format('ar-u-nu-latn', { month: 'long' }, date, zone)
      : format('en-US', { month: 'short' }, date, zone);
  return `${day} ${month}`;
};

const TIME: Intl.DateTimeFormatOptions = {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
};

/** `12 Sep 2026` · `12 سبتمبر 2026` · `12 septembre 2026` · `21 شهریور 1405`. */
export const formatCustomerDate = (
  date: Date,
  locale: CustomerLocale,
  timeZone: string,
): string => {
  const zone = zoneOrUtc(timeZone);
  if (locale === 'en' || locale === 'ar') {
    return `${dayMonth(date, locale, zone)} ${format('en-US', { year: 'numeric' }, date, zone)}`;
  }
  return format(
    LOCALE_REGISTRY[locale].intlLocale,
    { day: 'numeric', month: 'long', year: 'numeric' },
    date,
    zone,
  );
};

/** The same, with the time and the zone's name. */
export const formatCustomerDateTime = (
  date: Date,
  locale: CustomerLocale,
  timeZone: string,
): string => {
  const zone = zoneOrUtc(timeZone);
  return `${formatCustomerDate(date, locale, zone)} ${format('en-US', TIME, date, zone)} (${zone})`;
};

/** `10 Nov, 11:48`: a message's time, the year left to whatever heads the thread. */
export const formatCustomerMessageTime = (
  date: Date,
  locale: CustomerLocale,
  timeZone: string,
): string => {
  const zone = zoneOrUtc(timeZone);
  if (locale === 'en' || locale === 'ar') {
    const separator = locale === 'ar' ? '،' : ',';
    return `${dayMonth(date, locale, zone)}${separator} ${format('en-US', TIME, date, zone)}`;
  }
  return format(
    LOCALE_REGISTRY[locale].intlLocale,
    { day: 'numeric', month: 'short', ...TIME },
    date,
    zone,
  );
};

/** The `Intl` locale for "2 hours ago" and other numbers a customer reads. */
export const customerNumberLocale = (locale: CustomerLocale): string =>
  locale === 'ar' ? 'ar-u-nu-latn' : LOCALE_REGISTRY[locale].intlLocale;
