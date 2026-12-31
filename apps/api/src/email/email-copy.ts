import { type CustomerLocale, dir } from '@helpdock/i18n';
import { createI18n } from '@helpdock/i18n/server';
import { type AutoReplyKind, type AutoReplyTemplate, renderTemplate } from '@helpdock/schemas';

/**
 * Every sentence a customer email carries, from the `email` catalogs in the
 * customer's language (packages/i18n). Nothing here writes a sentence; it only
 * reads them.
 *
 * Auto-reply templates are read **raw**, with `getResource` rather than `t`:
 * their `{{ticket.number}}` placeholders are the template language an Admin
 * edits (artboard `AdminEmailOutgoing`), filled by {@link fillPlaceholders}
 * when the mail is sent, and i18next would otherwise interpolate them away.
 */

const i18n = createI18n();

const raw = (locale: CustomerLocale, key: string): string => {
  // A language still in beta may lack a key, which is then read in English.
  const value: unknown =
    i18n.getResource(locale, 'email', key) ?? i18n.getResource('en', 'email', key);
  if (typeof value !== 'string') {
    throw new Error(`The email catalog has no ${locale} string at ${key}.`);
  }
  return value;
};

/** The shipped wording of one auto-reply, as the template editor starts from it. */
export const defaultAutoReplyTemplate = (
  kind: AutoReplyKind,
  locale: CustomerLocale,
): AutoReplyTemplate => ({
  subject: raw(locale, `autoReply.${kind}.subject`),
  body: raw(locale, `autoReply.${kind}.body`),
});

export interface PlaceholderValues {
  readonly ticketNumber: string;
  readonly contactFirstName: string;
  readonly departmentName: string;
  readonly brandName: string;
}

/**
 * The four placeholders the editor lists, and nothing else: a brace pair the
 * Admin typed that is not one of them is left as they typed it, so a template
 * never loses text to a guess. The renderer is the one ticket templates and
 * canned responses use (`@helpdock/schemas`' `placeholders.ts`).
 */
export const fillPlaceholders = (template: string, values: PlaceholderValues): string =>
  renderTemplate(
    template,
    new Map([
      ['ticket.number', values.ticketNumber],
      ['contact.first_name', values.contactFirstName],
      ['department.name', values.departmentName],
      ['brand.name', values.brandName],
    ]),
  ).text;

/** "Mona Khalil" is addressed as "Mona"; a contact with no name as the catalog's fallback. */
export const firstNameOf = (name: string | null | undefined, locale: CustomerLocale): string => {
  const first = (name ?? '').trim().split(/\s+/u)[0] ?? '';
  return first === '' ? raw(locale, 'autoReply.fallbackName') : first;
};

export interface CustomerCopy {
  readonly dir: 'ltr' | 'rtl';
  readonly replyMarker: string;
  readonly referenceLabel: string;
  readonly replyHint: string;
  readonly autoReplyHint: string;
  readonly autoReplyNote: string;
  /** M21-07: the portal link under the reply hint, and how one signs in. */
  readonly viewTicket: string;
  readonly viewTicketNote: string;
  readonly footer: string;
  readonly replySubject: (reference: string, subject: string) => string;
  /** "Lina Haddad via Helpdock Billing", the display name of an agent's reply. */
  readonly fromVia: (agent: string, sender: string) => string;
  /** M14-31. "On Tue 10 Nov 2026 at 12:05, Mona Khalil wrote:". */
  readonly quoteIntro: (date: string, time: string, name: string) => string;
  /** Who a quote names when the quoted message has no sender name. */
  readonly quoteAnonymous: string;
}

export const customerCopy = (locale: CustomerLocale, brandName: string): CustomerCopy => {
  const t = i18n.getFixedT(locale, 'email');

  return {
    dir: dir(locale),
    replyMarker: t('customer.replyMarker'),
    referenceLabel: t('customer.referenceLabel'),
    replyHint: t('customer.replyHint'),
    autoReplyHint: t('customer.autoReplyHint'),
    autoReplyNote: t('customer.autoReplyNote'),
    viewTicket: t('customer.viewTicket'),
    viewTicketNote: t('customer.viewTicketNote'),
    footer: t('customer.footer', { brandName }),
    replySubject: (reference, subject) => t('customer.replySubject', { reference, subject }),
    fromVia: (agent, sender) => t('customer.fromVia', { agent, sender }),
    quoteIntro: (date, time, name) => t('customer.quoteIntro', { date, time, name }),
    quoteAnonymous: t('customer.quoteAnonymous'),
  };
};

/** M4-08's transcript: the conversation only, in the visitor's language. */
export interface TranscriptCopy {
  readonly subject: string;
  readonly intro: string;
  readonly you: string;
  readonly agent: string;
  readonly note: string;
  /** M24-09: stands where an answer from a customer's records was. */
  readonly withheld: string;
}

export const transcriptCopy = (
  locale: CustomerLocale,
  values: { readonly brandName: string; readonly reference: string },
): TranscriptCopy => {
  const t = i18n.getFixedT(locale, 'email');

  return {
    subject: t('transcript.subject', values),
    intro: t('transcript.intro', values),
    you: t('transcript.you'),
    agent: t('transcript.agent', values),
    note: t('transcript.note'),
    withheld: t('transcript.withheld'),
  };
};

/** M8-06's survey email (`Email/CSAT-EN-AR`), in the contact's language. */
export interface CsatSurveyCopy {
  readonly subject: string;
  readonly greeting: string;
  readonly intro: string;
  readonly question: string;
  readonly hint: string;
  readonly note: string;
  /** The five scores' words, 1 first. */
  readonly words: readonly string[];
  /** "Rate 4 out of 5, Good". */
  readonly choice: (rating: number) => string;
}

export const csatSurveyCopy = (
  locale: CustomerLocale,
  values: {
    readonly reference: string;
    readonly contactName: string | null;
    readonly closedBy: string | null;
    readonly days: number;
  },
): CsatSurveyCopy => {
  const t = i18n.getFixedT(locale, 'email');
  const scale = i18n.getFixedT(locale, 'csat');
  const words = (['ratings.1', 'ratings.2', 'ratings.3', 'ratings.4', 'ratings.5'] as const).map(
    (key) => scale(key),
  );

  return {
    subject: t('csat.subject', { reference: values.reference }),
    greeting: t('csat.greeting', { name: firstNameOf(values.contactName, locale) }),
    intro:
      values.closedBy === null
        ? t('csat.intro', { reference: values.reference })
        : t('csat.introBy', { reference: values.reference, agent: values.closedBy }),
    question: t('csat.question'),
    hint: t('csat.hint'),
    note: t('csat.note', { days: values.days }),
    words,
    choice: (rating) => t('csat.choice', { rating, label: words[rating - 1] ?? '' }),
  };
};

export interface TestMessageCopy {
  readonly subject: string;
  readonly heading: string;
  readonly body: string;
}

export const outgoingTestCopy = (
  locale: CustomerLocale,
  values: { readonly brandName: string; readonly host: string },
): TestMessageCopy => {
  const t = i18n.getFixedT(locale, 'email');

  return {
    subject: t('outgoingTest.subject', values),
    heading: t('outgoingTest.heading'),
    body: t('outgoingTest.body', values),
  };
};
