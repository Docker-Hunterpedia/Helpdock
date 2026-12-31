import type { DbTransaction } from '@helpdock/db';
import {
  type BrandLocales,
  type CustomerLocale,
  offeredTexts,
  resolveBrandText,
} from '@helpdock/i18n';
import { type MacroBodies, type RenderedMacro, renderSegments } from '@helpdock/schemas';
import { NotFoundException } from '@nestjs/common';
import { jobTitleIn, nameFor } from '../brands/brand-locales.js';
import { getTx } from '../context/request-context.js';
import { templateValues } from '../ticketing/template-render.js';
import type { TemplatesRepository } from '../ticketing/templates.repository.js';
import { type MacrosRepository, readRenderTicket } from './macros.repository.js';
import { bodiesOf } from './macros.service.js';

/**
 * A canned response filled in for one ticket (M3-06).
 *
 * This is the seam M3-03's "send canned response" action calls:
 * `render(id, { locale, ticket })`. It reads what the placeholders need through
 * the caller's transaction — the request's by default, or the worker's when a
 * rule passes its own — so a canned response of another brand, and a ticket
 * the caller cannot read, are both "not found".
 *
 * **The language.** The one asked for, else the contact's, else the brand's
 * default. An empty variant falls back to English (artboard
 * `AdminAutomationMacros`), and the result says so, so the composer can show
 * "Arabic variant empty · English used".
 *
 * **`{{agent.first_name}}`, `{{agent.name}}` and the rest of `agent.*`** are whoever sends the reply: the agent at the
 * composer, or — for a rule, which is nobody — the ticket's assignee. With
 * neither it stays spelled out, the same rule as any placeholder that has no
 * value to fill from.
 */

export interface CannedRenderOptions {
  /** Null or absent: the contact's language, then the brand's. */
  readonly locale?: CustomerLocale | null | undefined;
  /** The ticket the reply is for. Only its id is read; the rest comes from the database. */
  readonly ticket: { readonly id: string };
  /** Who sends it. Absent: the ticket's assignee. */
  readonly agent?: { readonly id: string } | undefined;
  /** A worker's own transaction. Absent: the request's. */
  readonly tx?: DbTransaction | undefined;
}

export class CannedResponsesService {
  readonly #macros: MacrosRepository;
  readonly #subjects: TemplatesRepository;

  constructor(macros: MacrosRepository, subjects: TemplatesRepository) {
    this.#macros = macros;
    this.#subjects = subjects;
  }

  /**
   * The canned responses a workflow rule may send (M3-03's builder): the
   * brand's shared ones, by name. A rule runs as nobody, so a personal one,
   * even the reader's own, is never offered.
   */
  async listShared(tx: DbTransaction): Promise<{ id: string; name: string }[]> {
    const rows = await this.#macros.list(tx, { kind: 'canned' });

    return rows.filter((row) => row.ownerId === null).map(({ id, name }) => ({ id, name }));
  }

  async render(id: string, options: CannedRenderOptions): Promise<RenderedMacro> {
    const tx = options.tx ?? getTx();

    const row = await this.#macros.find(tx, id);
    if (row === undefined) {
      throw new NotFoundException('No such macro or canned response');
    }

    const ticket = await readRenderTicket(tx, options.ticket.id);
    if (ticket === undefined) {
      throw new NotFoundException('No such ticket');
    }

    const { brandName, contact } = await this.#subjects.subject(
      tx,
      ticket.brandId,
      ticket.contactId ?? undefined,
    );

    const wanted = options.locale ?? ticket.locale;
    const bodies = bodiesOf(row);
    const { locale, body } = replyIn(bodies, wanted, ticket.brand);
    const fellBack = locale !== wanted;
    const agent =
      options.agent === undefined
        ? ticket.assignee
        : await this.#macros.staffIdentity(tx, options.agent.id);

    const { segments, unknown } = renderSegments(
      body,
      templateValues({
        brand: { name: brandName },
        contact,
        ticket: { number: ticket.reference },
        // The title is already in the reply's language, so it is read as English.
        agent:
          agent === null
            ? undefined
            : { ...agent, jobTitleEn: jobTitleIn(agent, locale, ticket.brand), jobTitleAr: null },
        // As before, the department is named in the contact's language when
        // the agent picks English or Arabic for them.
        department: {
          name: nameFor(
            ticket.department,
            ticket.locale === 'en' || ticket.locale === 'ar' ? ticket.locale : locale,
            ticket.brand,
          ),
        },
        language: 'en',
      }),
    );

    return {
      locale,
      fellBack,
      text: segments.map((segment) => segment.text).join(''),
      segments: [...segments],
      unknownPlaceholders: [...unknown],
    };
  }
}

/**
 * The reply in the language asked for, else by the order every brand text is
 * read in (M17-10). An English or Arabic variant that is empty is answered in
 * English, unless the brand's default language is another one and has it.
 */
const replyIn = (
  bodies: MacroBodies,
  wanted: CustomerLocale,
  brand: BrandLocales,
): { locale: CustomerLocale; body: string } => {
  const written = Object.fromEntries(
    Object.entries({
      ...offeredTexts(bodies.translations, brand.enabledLocales),
      en: bodies.en,
      ar: bodies.ar,
    }).filter(([, body]) => body?.trim()),
  ) as Partial<Record<CustomerLocale, string>>;
  const two = wanted === 'en' || wanted === 'ar';
  const chosen =
    two && written[wanted] === undefined && written[brand.defaultLocale] === undefined
      ? undefined
      : resolveBrandText(written, wanted, brand.defaultLocale);

  return chosen === undefined
    ? { locale: 'en', body: bodies.en }
    : { locale: chosen.locale, body: chosen.text };
};
