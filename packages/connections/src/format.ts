import type { RecordField, RecordFieldKey } from '@helpdock/schemas';

/** How a shop connector writes its words into the shared record shape. */

export const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

/** `awaiting-pickup` or `ON_HOLD` as words, for a status nobody gave a label. */
export const sentenceFrom = (code: string): string => {
  const words = code.replaceAll(/[-_]/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** In the currency's own decimals: `JPY 4,900`, `KWD 12.500`. */
export const money = (amount: string, currency: string): string => {
  const value = Number(amount);
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
      currencyDisplay: 'code',
    })
      .format(value)
      .replace(/\u00a0/g, ' ');
  } catch {
    // A shop's own currency code that is not three letters.
    return `${amount} ${currency}`;
  }
};

/** A field the customer may be told: what every shop field is. */
export const field = (label: string, value: string, key?: RecordFieldKey): RecordField => ({
  ...(key === undefined ? {} : { key }),
  label: clip(label, 60),
  value: clip(value, 500),
  audience: 'customer',
});
