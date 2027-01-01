const DAY_MS = 86_400_000;

const startOfDay = (at: Date): number =>
  new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();

export const shortDate = (iso: string, locale: string): string =>
  // Day before month in English too, as the boards write it: "12 Oct".
  new Intl.DateTimeFormat(locale === 'ar' ? 'ar-u-nu-latn' : 'en-GB', {
    day: 'numeric',
    month: 'short',
  }).format(new Date(iso));

/** How a device's last use is said: by calendar day, in the reader's own zone. */
export function lastUsedOf(iso: string, now: Date = new Date()): 'today' | 'yesterday' | 'earlier' {
  // Rounded, because a day that changes the clocks is 23 or 25 hours long.
  const days = Math.round((startOfDay(now) - startOfDay(new Date(iso))) / DAY_MS);

  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : 'earlier';
}
