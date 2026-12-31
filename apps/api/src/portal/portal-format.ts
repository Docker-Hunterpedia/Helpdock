import { customerNumberLocale, formatCustomerMessageTime } from '@helpdock/i18n';
import type { HcLocale } from '@helpdock/schemas';
import { formatDate } from '../help-center/site/render/text.js';

/**
 * Times as the portal's pages print them: in the brand's time zone, with Latin
 * digits in both languages (DESIGN §7), never the viewer's machine's zone, so a
 * page reads the same wherever it is opened.
 */

/** `10 Nov, 11:48` / `10 نوفمبر، 11:48`: a message's time, the year left to the ticket's header. */
export const formatMessageTime = (date: Date, locale: HcLocale, timeZone: string): string =>
  formatCustomerMessageTime(date, locale, timeZone);

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * "2 hours ago", "yesterday", "3 days ago"; a date once it is a month old. The
 * words come from `Intl`, so Arabic gets its own plurals ("قبل ساعتين").
 */
export const formatAgo = (date: Date, now: Date, locale: HcLocale, timeZone: string): string => {
  const elapsed = Math.max(0, now.getTime() - date.getTime());
  const rtf = new Intl.RelativeTimeFormat(customerNumberLocale(locale), {
    numeric: 'auto',
  });
  if (elapsed < MINUTE) {
    return rtf.format(0, 'second');
  }
  if (elapsed < HOUR) {
    return rtf.format(-Math.floor(elapsed / MINUTE), 'minute');
  }
  if (elapsed < DAY) {
    return rtf.format(-Math.floor(elapsed / HOUR), 'hour');
  }
  if (elapsed < 30 * DAY) {
    return rtf.format(-Math.floor(elapsed / DAY), 'day');
  }
  return formatDate(date, locale, timeZone);
};
