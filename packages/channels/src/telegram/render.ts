import type { InlineKeyboardMarkup } from 'grammy/types';
import { TELEGRAM_MESSAGE_MAX_LENGTH } from './bot-api.js';
import { csatCallbackData, type TelegramPoint } from './update.js';

/**
 * Text going out to a chat, and the text a location comes in as (M6-02,
 * M6-03, M6-04). Telegram is sent plain text — no `parse_mode` — so nothing an
 * agent typed can be read as markup.
 */

/**
 * A reply in parts Telegram accepts: at most 4096 characters each, cut at a
 * paragraph, then a line, then a space, and only mid-word when a single word is
 * longer than a message. Counted in code points so a cut never splits a
 * surrogate pair.
 */
export const splitTelegramText = (
  text: string,
  limit: number = TELEGRAM_MESSAGE_MAX_LENGTH,
): string[] => {
  const parts: string[] = [];
  let rest = [...text.trim()];

  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    const cut = ['\n\n', '\n', ' ']
      .map((separator) => lastIndexOf(window, separator))
      .find((index) => index > limit / 2);
    const at = cut ?? limit;
    parts.push(rest.slice(0, at).join('').trimEnd());
    rest = [...rest.slice(at).join('').trimStart()];
  }

  const last = rest.join('');
  if (last !== '') {
    parts.push(last);
  }

  return parts;
};

/** Where `separator` last starts in a run of code points, or -1. */
const lastIndexOf = (points: readonly string[], separator: string): number => {
  const needle = [...separator];
  for (let index = points.length - needle.length; index >= 0; index -= 1) {
    if (needle.every((point, offset) => points[index + offset] === point)) {
      return index;
    }
  }
  return -1;
};

/** OpenStreetMap, which needs no key and tracks nobody who follows the link. */
export const mapLinkFor = ({ latitude, longitude }: TelegramPoint): string =>
  `https://www.openstreetmap.org/?mlat=${String(latitude)}&mlon=${String(longitude)}#map=17/${String(latitude)}/${String(longitude)}`;

/**
 * "Location: 52.52, 13.405" and the map link (REQUIREMENTS §4.4: "locations
 * (stored as text)"). `label` is the word for "Location" in the contact's
 * language; a venue adds its name and address.
 */
export const locationText = (point: TelegramPoint, label: string): string =>
  [
    `${label}: ${String(point.latitude)}, ${String(point.longitude)}`,
    ...(point.title === null ? [] : [point.title]),
    ...(point.address === null ? [] : [point.address]),
    mapLinkFor(point),
  ].join('\n');

/** A language button: the code the press sends back, and the language's own name. */
export interface LanguageButton {
  readonly locale: string;
  readonly name: string;
}

const DEFAULT_LANGUAGE_BUTTONS: readonly LanguageButton[] = [
  { locale: 'en', name: 'English' },
  { locale: 'ar', name: 'العربية' },
];

/** M6-04: the languages under the prompt, two to a row, each naming itself. */
export const languageKeyboard = (
  buttons: readonly LanguageButton[] = DEFAULT_LANGUAGE_BUTTONS,
): InlineKeyboardMarkup => ({
  inline_keyboard: Array.from({ length: Math.ceil(buttons.length / 2) }, (_, row) =>
    buttons
      .slice(row * 2, row * 2 + 2)
      .map((button) => ({ text: button.name, callback_data: `lang:${button.locale}` })),
  ),
});

/**
 * M8-06's survey (`Telegram/Chat-EN`, panel 5): "1"–"5" in one row, each
 * recording its score in one tap, then a URL button that opens the rating page
 * for a comment.
 */
export const csatKeyboard = (
  surveyId: string,
  comment: { readonly label: string; readonly url: string },
): InlineKeyboardMarkup => ({
  inline_keyboard: [
    [1, 2, 3, 4, 5].map((rating) => ({
      text: String(rating),
      callback_data: csatCallbackData(surveyId, rating),
    })),
    [{ text: comment.label, url: comment.url }],
  ],
});

/** After a tap the scores go and the comment button stays, while the link is open. */
export const csatCommentKeyboard = (comment: {
  readonly label: string;
  readonly url: string;
}): InlineKeyboardMarkup => ({ inline_keyboard: [[{ text: comment.label, url: comment.url }]] });
