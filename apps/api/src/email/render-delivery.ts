import {
  AUTO_REPLY_HEADERS,
  type CustomerEmailViewLink,
  type EmailMessage,
  escapeHtml,
  paragraphsToHtml,
  renderCsatSurveyBody,
  renderCustomerEmail,
} from '@helpdock/channels';
import type { EmailDelivery } from '@helpdock/db';
import {
  type BrandLocales,
  type CustomerLocale,
  LOCALE_REGISTRY,
  resolveStoredText,
  writtenTextFor,
} from '@helpdock/i18n';
import {
  type AutoReplyKind,
  type AutoReplyTemplate,
  type AutoReplyTemplates,
  agentPlaceholderValues,
  CSAT_TOKEN_TTL_DAYS,
  publicNameOf,
  renderSignature,
} from '@helpdock/schemas';
import { jobTitleIn } from '../brands/brand-locales.js';
import { SiteLinks } from '../help-center/site/paths.js';
import { helpCenterSiteUrl } from '../help-center/site/site-url.js';
import { parseTicketReference } from '../portal/ticket-reference.js';
import type { SendFacts } from './email.repository.js';
import {
  type CustomerCopy,
  csatSurveyCopy,
  customerCopy,
  defaultAutoReplyTemplate,
  fillPlaceholders,
  firstNameOf,
  transcriptCopy,
} from './email-copy.js';
import { buildReplyQuote } from './reply-quote.js';

/**
 * One delivery row, rendered to the message Nodemailer sends (artboard
 * `EmailCustomer`). An agent's reply carries the reply marker, the body as the
 * agent wrote it (stored sanitised), their signature in the customer's
 * language, and "Agent via Department" as the display name; an auto-reply
 * carries the Admin's template, the automatic-reply note and M2-06's
 * loop-protection headers instead.
 *
 * Rendered when sent rather than when queued, from the message and the ticket
 * as they are then. The addressing and the `Message-ID` are the row's, frozen
 * at creation, so a retry is the same message to the same people.
 */

export interface RenderInput {
  readonly delivery: EmailDelivery;
  readonly facts: SendFacts;
  /** `APP_URL`, which the help center of a brand with no domain is served under. */
  readonly appUrl: string;
  readonly thread: {
    readonly inReplyTo: string | undefined;
    readonly references: readonly string[];
  };
  /** The brand's auto-reply wording; only read for an auto-reply. */
  readonly templates: (kind: 'acknowledgment' | 'outOfHours') => AutoReplyTemplates;
  /** M8-06: what a survey email links to and names. Only read for a `csat` delivery. */
  readonly survey?: CsatSurveyEmail | undefined;
}

export interface CsatSurveyEmail {
  /** The rating page with each score pressed, 1 first. */
  readonly links: readonly string[];
  /** The public name of the agent who closed the ticket, when the page may name them. */
  readonly closedBy: string | null;
}

/** RFC 3834: a survey is sent by the system, not in reply to anything the customer sent. */
const SURVEY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Auto-Submitted': 'auto-generated',
});

/** What a signature's placeholders may name beyond the author. */
export interface SignatureContext {
  readonly brandLocale?: CustomerLocale;
  readonly enabledLocales?: readonly CustomerLocale[] | undefined;
  readonly brandName: string;
  readonly departmentName: string;
}

/** The languages of the brand a message goes out for. */
const brandOf = (of: {
  readonly brandLocale?: CustomerLocale;
  readonly enabledLocales?: readonly CustomerLocale[] | undefined;
}): BrandLocales => {
  const defaultLocale = of.brandLocale ?? 'en';
  return { defaultLocale, enabledLocales: of.enabledLocales ?? [defaultLocale] };
};

/**
 * The signature in the customer's language, with its placeholders filled in
 * (M14-12): `{{agent.name}}`, `{{agent.title}}`, `{{agent.phone}}`,
 * `{{department.name}}` and `{{brand.name}}`. An Arabic reply falls back to the
 * English signature when there is no Arabic one; a line whose placeholder is
 * empty (no phone) is dropped.
 */
export const signatureFor = (
  author: SendFacts['author'],
  locale: CustomerLocale,
  context: SignatureContext,
): string | null => {
  if (author === null) {
    return null;
  }
  const brand = brandOf(context);
  // The English signature stands in for a missing one, as it did with two languages.
  const chosen = resolveStoredText(
    { en: author.signatureEn, ar: author.signatureAr, translations: author.signatureTranslations },
    locale,
    brand,
    () => author.signatureEn,
  );
  if (chosen === undefined || chosen.trim() === '') {
    return null;
  }

  const rendered = renderSignature(
    chosen,
    new Map<string, string>([
      ...agentPlaceholderValues(
        {
          fullName: author.name,
          publicName: author.publicName,
          jobTitleEn: jobTitleIn(author, locale, brand),
          phone: author.publicPhone,
        },
        'en',
        context.departmentName,
      ),
      ['brand.name', context.brandName],
    ]),
  );

  return rendered.trim() === '' ? null : rendered;
};

/** M21-07: never a transcript (DOMAIN-RULES §4.1), and any new kind has to be added on purpose. */
const VIEW_LINK_KINDS: ReadonlySet<EmailDelivery['kind']> = new Set([
  'reply',
  'acknowledgment',
  'out_of_hours',
  'csat',
]);

/**
 * The "View this ticket" link, only for the ticket's own customer and only
 * while the portal would show them the ticket. The address carries the
 * reference and the language and nothing else: opening it asks for sign-in.
 * A base that makes no valid address costs the link, never the email.
 */
const viewLinkFor = (
  { delivery, facts, appUrl }: RenderInput,
  copy: CustomerCopy,
): CustomerEmailViewLink | undefined => {
  const { portal, ticket } = facts;
  if (
    !VIEW_LINK_KINDS.has(delivery.kind) ||
    portal === null ||
    !portal.ticketEligible ||
    ticket.contactId === null ||
    portal.recipientContactId !== ticket.contactId ||
    (portal.departmentIds !== 'all' && !portal.departmentIds.includes(portal.ticketDepartmentId)) ||
    parseTicketReference(ticket.reference) === null
  ) {
    return undefined;
  }
  const { brandId } = delivery;
  const site = helpCenterSiteUrl(appUrl, { brandId, primaryDomain: portal.primaryDomain });
  const links = new SiteLinks({ base: '', origin: site, brandId });
  const url = links.url(links.portalTicket(ticket.reference, delivery.locale));

  return URL.canParse(url) ? { label: copy.viewTicket, url, note: copy.viewTicketNote } : undefined;
};

export const renderDelivery = (input: RenderInput): EmailMessage =>
  input.delivery.kind === 'csat' ? renderSurvey(input) : renderMessage(input);

const renderMessage = (input: RenderInput): EmailMessage => {
  const { delivery, facts, thread, templates } = input;
  const locale = delivery.locale;
  const copy = customerCopy(locale, facts.brandName);
  const auto = delivery.kind !== 'reply';
  const transcript = delivery.kind === 'transcript';

  const content = transcript
    ? transcriptContent(delivery, facts)
    : auto
      ? autoReplyContent(delivery, facts, templates)
      : {
          subject: copy.replySubject(facts.ticket.reference, facts.ticket.subject),
          bodyHtml: facts.message?.bodyHtml ?? '',
          bodyText: facts.message?.bodyText ?? '',
        };

  const { html, text } = renderCustomerEmail({
    locale,
    dir: copy.dir,
    brandName: facts.brandName,
    replyMarker: auto ? null : copy.replyMarker,
    bodyHtml: content.bodyHtml,
    bodyText: content.bodyText,
    signature: auto
      ? null
      : signatureFor(facts.author, locale, {
          brandLocale: facts.brandLocale ?? 'en',
          enabledLocales: facts.enabledLocales,
          brandName: facts.brandName,
          departmentName: facts.departmentName,
        }),
    quote:
      facts.replyTarget === null || delivery.kind !== 'reply'
        ? undefined
        : buildReplyQuote(locale, facts.brandName, {
            name: facts.replyTarget.senderName,
            at: facts.replyTarget.sentAt,
            text: facts.replyTarget.text,
          }),
    note: transcript
      ? transcriptCopy(locale, { brandName: facts.brandName, reference: facts.ticket.reference })
          .note
      : auto
        ? copy.autoReplyNote
        : null,
    reference: {
      label: copy.referenceLabel,
      token: `[${facts.ticket.reference}]`,
      subject: facts.ticket.subject,
      hint: auto ? copy.autoReplyHint : copy.replyHint,
      view: viewLinkFor(input, copy),
    },
    footer: copy.footer,
  });

  const displayName =
    !auto && facts.author !== null
      ? copy.fromVia(
          publicNameOf({ fullName: facts.author.name, publicName: facts.author.publicName }),
          delivery.fromName,
        )
      : delivery.fromName;

  return {
    from: { address: delivery.fromAddress, name: displayName },
    to: { address: delivery.toAddress, ...(delivery.toName ? { name: delivery.toName } : {}) },
    cc: delivery.ccAddresses.map((address) => ({ address })),
    ...(delivery.replyTo === null ? {} : { replyTo: delivery.replyTo }),
    subject: content.subject,
    text,
    html,
    locale,
    messageId: delivery.messageId,
    ...(thread.inReplyTo === undefined ? {} : { inReplyTo: thread.inReplyTo }),
    references: [...thread.references],
    // A transcript is asked for, not automatic; RFC 3834's headers are for
    // mail nobody asked for.
    ...(auto && !transcript ? { headers: AUTO_REPLY_HEADERS } : {}),
  };
};

/**
 * M8-06 (`Email/CSAT-EN-AR`): the question as the h1, five link cells, the
 * once-only validity line as the note. No reply marker — it asks for a click —
 * though a reply still threads into the request by its reference.
 */
const renderSurvey = (input: RenderInput): EmailMessage => {
  const { delivery, facts, thread, survey } = input;
  if (survey === undefined) {
    throw new Error(`The survey email ${delivery.id} was rendered without its survey.`);
  }
  const locale = delivery.locale;
  const copy = customerCopy(locale, facts.brandName);
  const words = csatSurveyCopy(locale, {
    reference: facts.ticket.reference,
    contactName: delivery.toName ?? facts.contactName,
    closedBy: survey.closedBy,
    days: CSAT_TOKEN_TTL_DAYS,
  });
  const body = renderCsatSurveyBody({
    greeting: words.greeting,
    intro: words.intro,
    reference: facts.ticket.reference,
    question: words.question,
    choices: survey.links.map((href, index) => ({
      rating: index + 1,
      word: words.words[index] ?? '',
      href,
      label: words.choice(index + 1),
    })),
    hint: words.hint,
  });
  const { html, text } = renderCustomerEmail({
    locale,
    dir: copy.dir,
    brandName: facts.brandName,
    replyMarker: null,
    bodyHtml: body.bodyHtml,
    bodyText: body.bodyText,
    signature: null,
    note: words.note,
    reference: {
      label: copy.referenceLabel,
      token: `[${facts.ticket.reference}]`,
      subject: facts.ticket.subject,
      hint: copy.replyHint,
      view: viewLinkFor(input, copy),
    },
    footer: copy.footer,
  });

  return {
    from: { address: delivery.fromAddress, name: delivery.fromName },
    to: { address: delivery.toAddress, ...(delivery.toName ? { name: delivery.toName } : {}) },
    cc: [],
    ...(delivery.replyTo === null ? {} : { replyTo: delivery.replyTo }),
    subject: words.subject,
    text,
    html,
    locale,
    messageId: delivery.messageId,
    ...(thread.inReplyTo === undefined ? {} : { inReplyTo: thread.inReplyTo }),
    references: [...thread.references],
    headers: SURVEY_HEADERS,
  };
};

/** What the brand wrote for the reader, else the shipped wording in their language. */
const templateIn = (
  kind: AutoReplyKind,
  templates: AutoReplyTemplates,
  locale: CustomerLocale,
  brand: BrandLocales,
): AutoReplyTemplate => {
  // The settings answer the shipped wording where the brand wrote none.
  const own = (pair: 'en' | 'ar') => {
    const shipped = defaultAutoReplyTemplate(kind, pair);
    const { subject, body } = templates[pair];
    return subject === shipped.subject && body === shipped.body ? null : templates[pair];
  };
  return (
    writtenTextFor<AutoReplyTemplate>(
      { ...templates.translations, en: own('en'), ar: own('ar') },
      locale,
      brand,
    ) ?? defaultAutoReplyTemplate(kind, locale)
  );
};

const autoReplyContent = (
  delivery: EmailDelivery,
  facts: SendFacts,
  templates: RenderInput['templates'],
): { subject: string; bodyHtml: string; bodyText: string } => {
  const kind = delivery.kind === 'out_of_hours' ? 'outOfHours' : 'acknowledgment';
  const template = templateIn(kind, templates(kind), delivery.locale, brandOf(facts));
  const values = {
    ticketNumber: facts.ticket.reference,
    contactFirstName: firstNameOf(delivery.toName ?? facts.contactName, delivery.locale),
    departmentName: facts.departmentName,
    brandName: facts.brandName,
  };
  const body = fillPlaceholders(template.body, values);

  return {
    subject: fillPlaceholders(template.subject, values),
    bodyHtml: paragraphsToHtml(body),
    bodyText: body,
  };
};

/**
 * M4-08. The conversation as a visitor saw it, one paragraph per message,
 * escaped rather than rendered: an agent's reply is sent as its text, so the
 * mail carries no markup and no link of ours (DOMAIN-RULES §4.1: "the email
 * contains no links that grant access").
 */
const transcriptContent = (
  delivery: EmailDelivery,
  facts: SendFacts,
): { subject: string; bodyHtml: string; bodyText: string } => {
  const copy = transcriptCopy(delivery.locale, {
    brandName: facts.brandName,
    reference: facts.ticket.reference,
  });
  // English and Arabic keep the tags they were always sent with.
  const { locale } = delivery;
  const tag = locale === 'en' || locale === 'ar' ? locale : LOCALE_REGISTRY[locale].intlLocale;
  const time = new Intl.DateTimeFormat(tag, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const lines = facts.transcript.map((line) => ({
    who: line.from === 'visitor' ? copy.you : (line.agentName ?? copy.agent),
    when: time.format(line.at),
    text: line.withheld === true ? copy.withheld : line.text,
  }));

  return {
    subject: copy.subject,
    bodyHtml: [
      `<p style="margin:0 0 16px 0">${escapeHtml(copy.intro)}</p>`,
      ...lines.map(
        (line) =>
          `<p style="margin:0 0 16px 0"><strong>${escapeHtml(line.who)}</strong> · ${escapeHtml(line.when)}<br>${line.text
            .split(/\r?\n/)
            .map(escapeHtml)
            .join('<br>')}</p>`,
      ),
    ].join(''),
    bodyText: [copy.intro, ...lines.map((line) => `${line.who} · ${line.when}\n${line.text}`)].join(
      '\n\n',
    ),
  };
};
