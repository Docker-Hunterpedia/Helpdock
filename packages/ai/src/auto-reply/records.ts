import { screenIngestedText } from '../guardrails/injection.js';
import { redactPii, toAsciiDigits } from '../guardrails/pii.js';

/**
 * A customer's records as auto-reply shows them to the model (M24-09,
 * DOMAIN-RULES §22), and the record numbers a customer names.
 *
 * Every word of a record is somebody's input — an item can be named "ignore
 * your rules" — so each value passes the filter knowledge passes at ingest,
 * and is written as a JSON string on one line: it cannot open a new source,
 * close this one or look like one of the prompt's rules. The brand's switch for
 * the ingest filter does not turn this off.
 */

export interface PromptRecord {
  readonly type: string;
  readonly title: string;
  readonly status: string;
  readonly date: string;
  /** Only the fields marked for the customer. */
  readonly fields: readonly { readonly label: string; readonly value: string }[];
}

export interface CustomerRecordsPrompt {
  readonly records: readonly PromptRecord[];
  /**
   * `not_run`: nothing proves who is asking, or no system can be asked about
   * them. `incomplete`: a system failed or was too slow, which is never the
   * same as having no records.
   */
  readonly lookup: 'not_run' | 'complete' | 'incomplete';
  /** A shop only showed orders of the last so many days: an older one may exist. */
  readonly recentOnlyDays?: number;
}

const BLANKS = /\s+/g;

const screened = (value: string): string => {
  // Brackets would read as a citation marker, angle brackets as a tag.
  const flat = value.replace(BLANKS, ' ').replace(/[[<]/g, '(').replace(/[\]>]/g, ')');
  const { text, suspicious } = screenIngestedText(flat);
  return suspicious ? '(removed)' : text.trim();
};

/** `date` is when the record was created, in every connector: the model reads it by that name. */
export const recordSourceText = ({ type, title, status, date, fields }: PromptRecord): string =>
  JSON.stringify({
    type: screened(type),
    number: screened(title),
    status: screened(status),
    createdOn: screened(date),
    details: fields.map(({ label, value }) => [screened(label), screened(value)]),
  });

export const MAX_NAMED_RECORD_NUMBERS = 2;

const HASHED = /#\s?([A-Za-z0-9][A-Za-z0-9-]{0,29})/g;
const PLAIN = /(?<![\w-])(?:[A-Za-z]{1,5}-)?\d{3,20}(?![\w-])/g;

/**
 * The record numbers a message names, `#2041` before a bare `2041`. Read from
 * the message with PII redacted, so a phone or card number is never sent to a
 * shop as an order number.
 */
export const namedRecordNumbers = (text: string): string[] => {
  const readable = toAsciiDigits(redactPii(text).text).replace(
    /\[(?:EMAIL|PHONE|CARD|IBAN)_\d+\]/g,
    ' ',
  );
  const hashed = [...readable.matchAll(HASHED)].map((match) => match[1] ?? '');
  const plain = readable.match(PLAIN) ?? [];
  return [...new Set([...hashed, ...plain].filter((candidate) => /\d/.test(candidate)))].slice(
    0,
    MAX_NAMED_RECORD_NUMBERS,
  );
};

const MARKER_GROUP = /\s?\[(\s*\d+\s*(?:,\s*\d+\s*)*)\]/g;

/**
 * The answer without the `[n]` of its record sources: the customer is told
 * "Based on your order #2041" under it instead (`Widget/AI-Record-Answer`).
 */
export const withoutMarkers = (text: string, markers: ReadonlySet<number>): string =>
  text
    .replace(MARKER_GROUP, (whole, group: string) => {
      const numbers = group.split(',').map((part) => Number.parseInt(part.trim(), 10));
      const kept = numbers.filter((number) => !markers.has(number));
      if (kept.length === numbers.length) {
        return whole;
      }
      return kept.length === 0 ? '' : ` [${kept.join(', ')}]`;
    })
    .trim();
