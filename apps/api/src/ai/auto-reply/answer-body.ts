import { escapeHtml, type SanitizedBody, sanitizeMessageBody } from '@helpdock/channels';
import type { CustomerLocale } from '@helpdock/i18n';
import { createI18n } from '@helpdock/i18n/server';
import { isolateDigitGroups, plainTextToHtml } from '../../widget/plain-text.js';
import {
  type ArticleCitation,
  isRecordCitation,
  isShopOrder,
  type RecordCitation,
  type StoredCitation,
} from './ai-meta.js';

/**
 * The body an assistant message is stored with, which is what email and
 * Telegram send (M7-06): the answer, then its public sources by number so a
 * reader without the widget can still follow `[1]`, and a line for each of the
 * customer's records it is based on (M24-09), with no link. Built as HTML and run
 * through the message sanitiser like every other body, which also derives the
 * text.
 */
export const answerBody = (
  answer: string,
  citations: readonly StoredCitation[],
  locale: CustomerLocale,
): SanitizedBody => {
  const articles = citations.filter(
    (citation): citation is ArticleCitation =>
      !isRecordCitation(citation) && citation.visibility === 'public',
  );
  const records = citations.filter(isRecordCitation);
  const answerHtml = isolateDigitGroups(plainTextToHtml(answer));
  if (articles.length === 0 && records.length === 0) {
    return sanitizeMessageBody(answerHtml);
  }
  const t = createI18n({ lng: locale }).getFixedT(locale, 'ticket');
  const sources = articles.map(({ marker, title, url }) => {
    const label = escapeHtml(title === '' ? `[${String(marker)}]` : title);
    const linked = url === null ? label : `<a href="${escapeHtml(url)}">${label}</a>`;
    return `<p>[${String(marker)}] ${linked}</p>`;
  });
  const basedOn = records.map((citation: RecordCitation) => {
    const { type, title: number } = citation.record;
    const line = isShopOrder(citation)
      ? t('system.aiBasedOnOrder', { number })
      : t('system.aiBasedOnRecord', { type, number });
    return `<p>${escapeHtml(line)}</p>`;
  });
  const heading = sources.length === 0 ? '' : `<p>${escapeHtml(t('system.aiSources'))}</p>`;
  return sanitizeMessageBody(`${answerHtml}${basedOn.join('')}${heading}${sources.join('')}`);
};
