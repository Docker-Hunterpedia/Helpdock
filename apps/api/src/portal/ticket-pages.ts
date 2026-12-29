import { type HcLocale, PORTAL_REPLY_MAX } from '@helpdock/schemas';
import { icon } from '../help-center/site/render/icons.js';
import { esc, formatDate, type Translate } from '../help-center/site/render/text.js';
import { isolateDigitGroups, plainTextToHtml } from '../widget/plain-text.js';
import { formatAgo, formatMessageTime } from './portal-format.js';
import { heading } from './portal-pages.js';
import type { ListScope, ListState } from './ticket-list-rules.js';
import type {
  PortalAuthor,
  PortalMessage,
  PortalOpenedBy,
  PortalTicket,
  PortalTicketList,
  PortalTicketRow,
} from './ticket-views.js';

/**
 * The ticket list and the ticket page (M21-03, artboards
 * `HelpCenter/Portal-Tickets` and `HelpCenter/Portal-Ticket`, the read side
 * only). They draw the allow-listed shapes of `ticket-views.ts` and nothing
 * else, so there is no field here to leak. Every string the shapes carry goes
 * through `esc`; a message body goes through `plainTextToHtml`, which escapes it.
 *
 * M21-04 adds what the board draws around the thread: Mark as solved, the reply box
 * with Attach files, the solved card with the rating, the closed card with
 * "New ticket about this", and the New ticket button of the list. Each control is drawn
 * only when the ticket's `actions` allow it, and every one is a plain form that posts
 * and redirects, so none needs a script.
 */

const SEARCH_ICON = icon('search', 16);

export interface ListView {
  readonly t: Translate;
  readonly locale: HcLocale;
  readonly timeZone: string;
  readonly now: Date;
  /** The list's own address, below the help center's base. */
  readonly listPath: string;
  readonly ticketPath: (reference: string) => string;
  /** The account's name, when the customer may switch to the company's tickets. */
  readonly company: string | null;
  readonly scope: ListScope;
  readonly state: ListState;
  readonly q: string;
  readonly list: PortalTicketList;
  readonly notice: 'all' | 'manager' | null;
  /** The New ticket form's address. A brand that shows no department answers there with a note. */
  readonly newTicketHref: string;
}

const listHref = (
  view: Pick<ListView, 'listPath' | 'locale'>,
  next: { scope: ListScope; state: ListState; q?: string; cursor?: string },
): string => {
  const params = new URLSearchParams({ lang: view.locale });
  if (next.scope === 'company') {
    params.set('scope', 'company');
  }
  if (next.state === 'solved') {
    params.set('state', 'solved');
  }
  if (next.q !== undefined && next.q !== '') {
    params.set('q', next.q);
  }
  if (next.cursor !== undefined) {
    params.set('cursor', next.cursor);
  }
  return `${view.listPath}?${params.toString()}`;
};

const countText = (count: number): string => (count >= 100 ? '99+' : String(count));

/**
 * A value somebody typed, inside one of our sentences: isolated, so a name, a
 * company or a search in the other script keeps its own order (WCAG 1.3.2).
 */
export const isolate = (value: string): string => `<bdi>${esc(value)}</bdi>`;

/** `label` is markup: a word of ours, or an isolated name. */
const switchLink = (href: string, current: boolean, label: string, count?: number): string =>
  `<a class="hd-pt-seg" href="${esc(href)}"${current ? ' aria-current="true"' : ''}>${label}${count === undefined ? '' : `<span class="hd-pt-count">${esc(countText(count))}</span>`}</a>`;

const openedByText = (t: Translate, openedBy: PortalOpenedBy): string =>
  openedBy.kind === 'you'
    ? esc(t('portal.list.openedByYou'))
    : openedBy.kind === 'person'
      ? t('portal.list.openedBy', { name: isolate(openedBy.name) })
      : esc(t('portal.list.openedByUnknown'));

const row = (view: ListView, entry: PortalTicketRow): string => {
  const { t } = view;
  const opened = entry.openedBy === null ? '' : `<span>${openedByText(t, entry.openedBy)}</span>`;
  const only = entry.onlyYou
    ? `<span class="hd-pt-only">${icon('lock', 12)}${esc(t('portal.list.onlyYou'))}</span>`
    : '';
  const updated = t('portal.list.updated', {
    when: formatAgo(new Date(entry.updatedAt), view.now, view.locale, view.timeZone),
  });
  return `<li><a class="hd-pt-row" href="${esc(view.ticketPath(entry.reference))}"><span class="hd-pt-main"><span class="hd-pt-subject" dir="auto">${esc(entry.subject)}</span><span class="hd-pt-sub"><span class="hd-pt-ref" dir="ltr">${esc(entry.reference)}</span>${opened}${only}<span>${esc(updated)}</span></span></span>${pill(t, entry.status)}</a></li>`;
};

const pill = (t: Translate, status: PortalTicketRow['status']): string =>
  `<span class="hd-pt-pill hd-pt-pill-${status}">${esc(t(`portal.status.${status}`))}</span>`;

const empty = (view: ListView): string => {
  const { t } = view;
  const newTicket = `<a class="hd-button hd-button-lg" href="${esc(view.newTicketHref)}">${icon('plus', 16)}${esc(view.t('portal.list.newTicket'))}</a>`;
  const [title, body] =
    view.q !== ''
      ? [
          t('portal.list.emptySearchTitle', { q: isolate(view.q) }),
          t('portal.list.emptySearchBody'),
        ]
      : view.state === 'solved'
        ? [esc(t('portal.list.emptySolvedTitle')), t('portal.list.emptySolvedBody')]
        : [esc(t('portal.list.emptyOpenTitle')), t('portal.list.emptyOpenBody')];
  return `<section class="hd-pt-empty"><span class="hd-tile" aria-hidden="true">${icon('ticket', 20)}</span><h2 class="hd-pt-empty-title">${title}</h2><p class="hd-pt-empty-body">${esc(body)}</p>${view.q === '' && view.state === 'open' ? newTicket : ''}</section>`;
};

export const ticketListMain = (view: ListView): string => {
  const { t, list } = view;
  const scopes =
    view.company === null
      ? ''
      : `<div class="hd-pt-switch" role="group" aria-label="${esc(t('portal.list.scopeLabel'))}">${switchLink(listHref(view, { scope: 'mine', state: view.state, q: view.q }), view.scope === 'mine', esc(t('portal.list.mine')), list.counts.mine)}${switchLink(listHref(view, { scope: 'company', state: view.state, q: view.q }), view.scope === 'company', isolate(view.company), list.counts.company ?? 0)}</div>`;
  const states = `<div class="hd-pt-switch" role="group" aria-label="${esc(t('portal.list.stateLabel'))}">${switchLink(listHref(view, { scope: view.scope, state: 'open', q: view.q }), view.state === 'open', esc(t('portal.list.open')))}${switchLink(listHref(view, { scope: view.scope, state: 'solved', q: view.q }), view.state === 'solved', esc(t('portal.list.solved')))}</div>`;
  const hidden = [
    `<input type="hidden" name="lang" value="${view.locale}">`,
    view.scope === 'company' ? '<input type="hidden" name="scope" value="company">' : '',
    view.state === 'solved' ? '<input type="hidden" name="state" value="solved">' : '',
  ].join('');
  const search = `<form class="hd-pt-search" role="search" method="get" action="${esc(view.listPath)}">${hidden}<label class="hd-pt-field">${SEARCH_ICON}<input type="search" name="q" maxlength="100" aria-label="${esc(t('portal.list.searchLabel'))}" placeholder="${esc(t('portal.list.searchPlaceholder'))}" value="${esc(view.q)}"></label></form>`;
  const notice =
    view.notice === null || view.company === null
      ? ''
      : `<div class="hd-pt-notice" role="status">${icon('info', 16)}<span>${t(view.notice === 'all' ? 'portal.list.noticeAll' : 'portal.list.noticeManager', { company: isolate(view.company) })}</span></div>`;
  const more =
    list.nextCursor === null
      ? ''
      : `<div class="hd-pt-more"><a class="hd-button-secondary" href="${esc(listHref(view, { scope: view.scope, state: view.state, q: view.q, cursor: list.nextCursor }))}">${esc(t('portal.list.showMore'))}</a></div>`;
  const rows =
    list.rows.length === 0
      ? empty(view)
      : `<ul class="hd-pt-list" aria-label="${esc(t('portal.list.listLabel'))}">${list.rows.map((entry) => row(view, entry)).join('')}</ul>${more}`;
  return `<main class="hd-portal-page" id="hd-main" tabindex="-1"><div class="hd-pt-head">${heading(t('portal.nav.tickets'))}<a class="hd-button hd-button-lg hd-pt-new" href="${esc(view.newTicketHref)}">${icon('plus', 16)}${esc(t('portal.list.newTicket'))}</a></div><div class="hd-pt-bar">${scopes}${states}${search}</div>${notice}${rows}</main>`;
};

// ---------------------------------------------------------------- one ticket

/** What the reply box carries back after a refusal: the text kept, and the one error. */
export type ReplyError =
  | { readonly kind: 'required' }
  | { readonly kind: 'too_long' }
  | {
      readonly kind: 'file';
      readonly code: 'too_many_files' | 'file_type' | 'file_too_large';
      readonly name: string | null;
    };

export interface ReplyDraft {
  /** The form's hidden one-time key: a double submit with it stores one message. */
  readonly key: string;
  readonly text: string;
  readonly error: ReplyError | null;
}

export interface TicketView {
  readonly t: Translate;
  readonly locale: HcLocale;
  readonly timeZone: string;
  readonly brandName: string;
  readonly listHref: string;
  readonly attachmentPath: (reference: string, attachmentId: string) => string;
  readonly ticket: PortalTicket;
  /** The signed-in forms' CSRF token, masked for this response. */
  readonly csrf: string;
  readonly actions: {
    readonly reply: string;
    readonly solve: string;
    readonly rating: string;
    /** `/tickets/new?about=<reference>`: the closed card's button. */
    readonly newAbout: string;
  };
  readonly draft: ReplyDraft;
}

/** Who wrote a message: the words for the article's label, and the markup for the line above it. */
const authorLine = (
  view: TicketView,
  author: PortalAuthor,
): { name: string; shown: string; tag: string | null } => {
  const { t } = view;
  const one = (name: string, tag: string | null) => ({ name, shown: isolate(name), tag });
  switch (author.kind) {
    case 'you':
      return one(t('portal.ticket.you'), null);
    case 'coworker':
      return one(author.name, t('portal.ticket.coworker'));
    case 'other':
      return one(author.name ?? t('portal.ticket.someone'), null);
    case 'staff': {
      // Each name is isolated on its own: one isolate around the sentence would take the
      // agent's direction and order our words by it.
      const from = (name: string, brand: string) => t('portal.ticket.from', { name, brand });
      return {
        name: from(author.name, view.brandName),
        shown: from(isolate(author.name), isolate(view.brandName)),
        tag: t('portal.ticket.support'),
      };
    }
    case 'brand':
      return one(view.brandName, t('portal.ticket.support'));
  }
};

const FILE_ICON = icon('file', 14);

const body = (view: TicketView, entry: PortalMessage): string => {
  if (entry.hidden) {
    return `<p class="hd-pt-quiet">${esc(view.t('portal.ticket.answerHidden'))}</p>`;
  }
  const html = plainTextToHtml(entry.text);
  // An assistant's answer may quote a spaced tracking number.
  return entry.author.kind === 'brand' ? isolateDigitGroups(html) : html;
};

const message = (view: TicketView, entry: PortalMessage): string => {
  const { t } = view;
  const who = authorLine(view, entry.author);
  const time = formatMessageTime(new Date(entry.at), view.locale, view.timeZone);
  const team = entry.author.kind === 'staff' || entry.author.kind === 'brand';
  const files =
    entry.attachments.length === 0
      ? ''
      : `<ul class="hd-pt-files" aria-label="${esc(t('portal.ticket.attachments'))}">${entry.attachments
          .map(
            (file) =>
              `<li><a class="hd-pt-file" href="${esc(view.attachmentPath(view.ticket.reference, file.id))}">${FILE_ICON}<bdi dir="ltr">${esc(file.name)}</bdi></a></li>`,
          )
          .join('')}</ul>`;
  return `<article class="hd-pt-msg" id="m-${esc(entry.id)}" tabindex="-1" aria-label="${esc(t('portal.ticket.articleLabel', { sender: who.name, time }))}"><div class="hd-pt-who"><strong>${who.shown}</strong>${who.tag === null ? '' : `<span class="hd-pt-tag">${esc(who.tag)}</span>`}<time datetime="${esc(entry.at)}">${esc(time)}</time></div><div class="hd-pt-bubble${team ? ' hd-pt-bubble-team' : ''}" dir="auto">${body(view, entry)}${entry.truncated ? `<p class="hd-pt-quiet">${esc(t('portal.ticket.truncated'))}</p>` : ''}${files}${entry.moreFiles > 0 ? `<p class="hd-pt-quiet">${esc(t('portal.ticket.moreFiles', { count: entry.moreFiles }))}</p>` : ''}</div></article>`;
};

const hiddenFields = (view: TicketView): string =>
  `<input type="hidden" name="csrf" value="${esc(view.csrf)}"><input type="hidden" name="lang" value="${view.locale}">`;

const firstWord = (name: string): string => name.trim().split(/\s+/)[0] ?? name;

const replyErrorText = (view: TicketView, error: ReplyError, max: number): string => {
  const { t } = view;
  switch (error.kind) {
    case 'required':
      return t('portal.ticket.reply.errorRequired');
    case 'too_long':
      return t('portal.ticket.reply.errorTooLong', { max: String(PORTAL_REPLY_MAX) });
    case 'file':
      if (error.code === 'too_many_files') {
        return t('portal.ticket.files.too_many_files', { max: String(max) });
      }
      return error.name === null
        ? t(`portal.ticket.files.${error.code}_any`)
        : t(`portal.ticket.files.${error.code}`, {
            name: `<bdi dir="ltr">${esc(error.name)}</bdi>`,
          });
  }
};

const ATTACH_ICON = icon('paperclip', 16);

/** The attach control: a label styled as the board's secondary button over the native file input. */
const attachControl = (
  view: TicketView,
  attachments: NonNullable<PortalTicket['actions']['attachments']>,
  error: ReplyError | null,
): string => {
  const { t } = view;
  const hint = 'hd-reply-files-hint';
  const fileError = error?.kind === 'file' ? error : null;
  const described = [hint, ...(fileError === null ? [] : ['hd-reply-files-error'])].join(' ');
  return `<div class="hd-pt-attach"><label class="hd-button-secondary hd-button-lg hd-pt-attach-btn">${ATTACH_ICON}<span>${esc(t('portal.ticket.reply.attach'))}</span><input class="hd-pt-file-input" type="file" name="attachments" id="hd-reply-files"${attachments.max > 1 ? ' multiple' : ''} accept="${esc(attachments.accept.join(','))}" aria-describedby="${described}"${fileError === null ? '' : ' aria-invalid="true"'} data-files-label="${esc(t('portal.ticket.files.chosen', { names: '{names}' }))}"></label><span class="hd-pt-hint" id="${hint}">${esc(attachments.hint)}</span><span class="hd-pt-chosen" id="hd-reply-files-chosen" role="status"></span></div>`;
};

const replyForm = (view: TicketView): string => {
  const { t, ticket, draft } = view;
  const attachments = ticket.actions.attachments;
  const coworker = ticket.openedBy.kind === 'person' ? ticket.openedBy.name : null;
  const note =
    coworker === null
      ? ''
      : `<p class="hd-pt-quiet">${t('portal.ticket.reply.coworkerNote', { name: isolate(coworker), first: isolate(firstWord(coworker)) })}</p>`;
  const textError = draft.error !== null && draft.error.kind !== 'file' ? draft.error : null;
  const fileError = draft.error?.kind === 'file' ? draft.error : null;
  const errorLine = (id: string, text: string): string =>
    `<p class="hd-error" id="${id}" role="alert">${icon('alert', 14)}<span>${text}</span></p>`;
  return `<form class="hd-pt-form" method="post" action="${esc(view.actions.reply)}" enctype="multipart/form-data" novalidate>${hiddenFields(view)}<input type="hidden" name="key" value="${esc(draft.key)}">${note}<div class="hd-field"><label class="hd-label" for="hd-reply-text">${esc(t('portal.ticket.reply.label'))}</label><textarea class="hd-input hd-pt-text" id="hd-reply-text" name="text" rows="5" dir="auto"${textError === null ? '' : ' aria-invalid="true" aria-describedby="hd-reply-text-error"'}>${esc(draft.text)}</textarea>${textError === null ? '' : errorLine('hd-reply-text-error', esc(replyErrorText(view, textError, 0)))}</div><div class="hd-pt-actions">${attachments === null ? '<span></span>' : attachControl(view, attachments, draft.error)}<button class="hd-button hd-button-lg" type="submit">${esc(t('portal.ticket.reply.send'))}</button></div>${fileError === null ? '' : errorLine('hd-reply-files-error', replyErrorText(view, fileError, attachments?.max ?? 0))}</form>`;
};

const stars = (view: TicketView): string => {
  const { t, ticket } = view;
  const rating = ticket.actions.rating;
  if (rating === null) {
    return '';
  }
  if (rating.state === 'rated') {
    return `<p class="hd-pt-quiet hd-pt-thanks" role="status">${esc(t('portal.ticket.rating.thanks', { n: String(rating.rating) }))}</p>`;
  }
  const buttons = [1, 2, 3, 4, 5]
    .map(
      (n) =>
        `<button class="hd-pt-star" type="submit" name="rating" value="${String(n)}" aria-label="${esc(t('portal.ticket.rating.star', { n: String(n) }))}">${icon('star', 20)}</button>`,
    )
    .join('');
  return `<form class="hd-pt-rating" method="post" action="${esc(view.actions.rating)}">${hiddenFields(view)}<span class="hd-pt-rating-label" id="hd-rating-label">${esc(t('portal.ticket.rating.label'))}</span><div class="hd-pt-stars" role="group" aria-labelledby="hd-rating-label">${buttons}</div></form>`;
};

/** The card under the thread: the reply box, the solved card, or the closed card (artboard `HelpCenter/Portal-Ticket`). */
const footerCard = (view: TicketView): string => {
  const { t, ticket } = view;
  const { reply } = ticket.actions;
  if (reply.kind === 'closed') {
    const body =
      reply.days === null
        ? t('portal.ticket.closed.bodyNever')
        : t('portal.ticket.closed.body', { count: reply.days });
    const button = ticket.actions.newAbout
      ? `<a class="hd-button hd-button-lg" href="${esc(view.actions.newAbout)}">${esc(t('portal.ticket.closed.new'))}</a>`
      : '';
    return `<section class="hd-pt-card" aria-labelledby="hd-closed-h"><h2 class="hd-pt-card-title" id="hd-closed-h">${esc(t('portal.ticket.closed.title'))}</h2><p class="hd-pt-quiet">${esc(body)}</p>${button}</section>`;
  }
  if (reply.kind === 'reopens') {
    // A reply reopens it: native disclosure, so the Reply button opens the box without a script.
    return `<section class="hd-pt-card" aria-labelledby="hd-solved-h"><h2 class="hd-pt-card-title" id="hd-solved-h">${icon('check', 18)}${esc(t('portal.ticket.solved.title'))}</h2><p class="hd-pt-quiet">${esc(t('portal.ticket.solved.body'))}</p><div class="hd-pt-solved-row">${stars(view)}<details class="hd-pt-reopen" id="reply"${view.draft.error === null ? '' : ' open'}><summary class="hd-button-secondary hd-button-lg">${esc(t('portal.ticket.solved.reply'))}</summary>${replyForm(view)}</details></div></section>`;
  }
  return `<section class="hd-pt-card" id="reply" aria-labelledby="hd-reply-h"><h2 class="hd-pt-card-title" id="hd-reply-h">${esc(t('portal.ticket.reply.heading'))}</h2>${replyForm(view)}</section>`;
};

export const ticketMain = (view: TicketView): string => {
  const { t, ticket } = view;
  const date = formatDate(new Date(ticket.createdAt), view.locale, view.timeZone);
  const channel = t(`portal.channel.${ticket.channel}`);
  const opened =
    ticket.openedBy.kind === 'you'
      ? esc(t('portal.ticket.openedByYou', { date, channel }))
      : ticket.openedBy.kind === 'person'
        ? t('portal.ticket.openedBy', { name: isolate(ticket.openedBy.name), date, channel })
        : esc(t('portal.ticket.openedByUnknown', { date, channel }));
  const thread =
    ticket.messages.length === 0
      ? `<p class="hd-pt-quiet">${esc(t('portal.ticket.noMessages'))}</p>`
      : ticket.messages.map((entry) => message(view, entry)).join('');
  const solve = ticket.actions.solve
    ? `<form class="hd-pt-solve" method="post" action="${esc(view.actions.solve)}">${hiddenFields(view)}<button class="hd-button-secondary hd-button-lg" type="submit">${icon('check', 16)}${esc(t('portal.ticket.solve.button'))}</button></form>`
    : '';
  return `<main class="hd-portal-page" id="hd-main" tabindex="-1"><div class="hd-pt-ticket"><a class="hd-pt-back" href="${esc(view.listHref)}">${icon('chevronLeft', 14, true)}${esc(t('portal.ticket.back'))}</a><header class="hd-pt-title"><div class="hd-pt-title-row"><h1 class="hd-display hd-portal-h1 hd-pt-h1" id="hd-h1" tabindex="-1" dir="auto">${esc(ticket.subject)}</h1>${solve}</div><div class="hd-pt-meta"><span class="hd-pt-ref" dir="ltr">${esc(ticket.reference)}</span>${pill(t, ticket.status)}<span>${opened}</span></div></header><section class="hd-pt-thread" aria-label="${esc(t('portal.ticket.thread'))}">${thread}</section>${footerCard(view)}</div></main>`;
};

/** The two pages' rules, after the sign-in pages'; every value a token or a DESIGN scale step. */
export const TICKET_CSS = `
.hd-pt-head { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
.hd-pt-head .hd-portal-h1 { font-size: 28px; line-height: 36px; }
.hd-portal-page { display: flex; flex-direction: column; gap: 20px; }
.hd-pt-bar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.hd-pt-switch { display: inline-flex; gap: 4px; padding: 4px; border-radius: var(--hd-radius-lg); background: var(--hd-bg-muted); }
.hd-pt-seg { min-block-size: 44px; padding-inline: 14px; border-radius: var(--hd-radius-md); display: inline-flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 500; color: var(--hd-text-primary); }
.hd-pt-seg:hover { text-decoration: none; background: var(--hd-bg-surface); }
.hd-pt-seg[aria-current="true"] { background: var(--hd-bg-surface); box-shadow: 0 0 0 1px var(--hd-border-strong); }
/* Forced colours drop the fill and the shadow that mark the current filter; a border stays. */
@media (forced-colors: active) { .hd-pt-seg[aria-current="true"] { border: 2px solid var(--hd-border-strong); } }
.hd-pt-count { font-family: var(--hd-font-mono); font-size: 12px; color: var(--hd-text-secondary); }
.hd-pt-search { margin-inline-start: auto; margin-block: 0; }
.hd-pt-field { inline-size: 280px; max-inline-size: 100%; block-size: 44px; box-sizing: border-box; padding-inline: 12px; display: flex; align-items: center; gap: 8px; border-radius: var(--hd-radius-md); border: 1px solid var(--hd-border-strong); background: var(--hd-bg-surface); color: var(--hd-text-secondary); }
.hd-pt-field:focus-within { border-color: var(--hd-border-focus); outline: var(--hd-focus-width) var(--hd-focus-style) var(--hd-border-focus); outline-offset: var(--hd-focus-offset); }
.hd-pt-field input { border: 0; outline: 0; background: transparent; font: inherit; font-size: 16px; flex-grow: 1; min-inline-size: 0; color: var(--hd-text-primary); }
.hd-pt-notice { display: flex; gap: 10px; padding: 12px; border-radius: var(--hd-radius-md); background: var(--hd-bg-muted); color: var(--hd-text-primary); font-size: 14px; line-height: 20px; }
.hd-pt-notice svg { flex-shrink: 0; margin-block-start: 2px; }
.hd-pt-list { margin: 0; padding: 0; list-style: none; border-radius: var(--hd-radius-lg); border: 1px solid var(--hd-border-default); background: var(--hd-bg-surface); overflow: hidden; }
.hd-pt-list li + li { border-block-start: 1px solid var(--hd-border-default); }
.hd-pt-row { display: flex; align-items: center; gap: 16px; min-block-size: 68px; padding: 10px 20px; color: var(--hd-text-primary); }
.hd-pt-row:hover { background: var(--hd-bg-canvas); text-decoration: none; }
.hd-pt-main { flex-grow: 1; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
.hd-pt-subject { align-self: flex-start; max-inline-size: 100%; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.hd-pt-sub { font-size: 14px; line-height: 20px; color: var(--hd-text-secondary); display: flex; gap: 12px; flex-wrap: wrap; }
.hd-pt-ref { font-family: var(--hd-font-mono); }
.hd-pt-only { display: inline-flex; align-items: center; gap: 4px; }
.hd-pt-pill { block-size: 24px; padding-inline: 10px; border-radius: var(--hd-radius-full); font-size: 14px; font-weight: 500; display: inline-flex; align-items: center; white-space: nowrap; }
.hd-pt-pill-open { background: var(--hd-action-primary-tint); color: var(--hd-status-success-text); }
.hd-pt-pill-waiting_you { background: var(--hd-status-warning-tint); color: var(--hd-status-warning-text); }
.hd-pt-pill-waiting_us { background: var(--hd-status-info-tint); color: var(--hd-status-info-text); }
.hd-pt-pill-solved { background: var(--hd-bg-muted); color: var(--hd-text-secondary); }
.hd-pt-more { display: flex; justify-content: center; }
.hd-pt-empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 48px 20px; text-align: center; border-radius: var(--hd-radius-lg); border: 1px solid var(--hd-border-default); background: var(--hd-bg-surface); }
.hd-pt-empty-title { margin: 0; font-size: 16px; line-height: 24px; font-weight: 600; }
.hd-pt-empty-body { margin: 0; font-size: 14px; line-height: 20px; color: var(--hd-text-secondary); }
.hd-pt-ticket { max-inline-size: 760px; display: flex; flex-direction: column; gap: 20px; }
.hd-pt-back { min-block-size: 44px; display: inline-flex; align-items: center; gap: 4px; font-size: 14px; }
.hd-pt-title { display: flex; flex-direction: column; gap: 6px; min-inline-size: 0; }
.hd-pt-h1 { overflow-wrap: anywhere; }
.hd-pt-meta { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; font-size: 14px; color: var(--hd-text-secondary); }
.hd-pt-thread { display: flex; flex-direction: column; gap: 16px; }
.hd-pt-title-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.hd-pt-solve { margin: 0; }
.hd-pt-new { margin-inline-start: auto; }
.hd-pt-card { padding: 20px; border-radius: var(--hd-radius-lg); border: 1px solid var(--hd-border-default); background: var(--hd-bg-surface); display: flex; flex-direction: column; align-items: flex-start; gap: 12px; }
.hd-pt-card-title { margin: 0; display: flex; align-items: center; gap: 8px; font-size: 16px; line-height: 24px; font-weight: 600; }
.hd-pt-form { inline-size: 100%; margin: 0; display: flex; flex-direction: column; gap: 12px; }
.hd-pt-text { block-size: auto; min-block-size: 120px; padding-block: 10px; resize: vertical; font-family: inherit; }
.hd-pt-actions { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.hd-pt-attach { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.hd-pt-attach-btn { position: relative; }
.hd-pt-attach-btn:focus-within { outline: 2px solid var(--hd-border-focus); outline-offset: 2px; }
.hd-pt-file-input { position: absolute; inset: 0; inline-size: 100%; block-size: 100%; opacity: 0; cursor: pointer; }
.hd-pt-hint, .hd-pt-chosen { font-size: 12px; line-height: 16px; color: var(--hd-text-secondary); }
.hd-pt-solved-row { inline-size: 100%; display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.hd-pt-rating { margin: 0; display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.hd-pt-rating-label { font-size: 14px; font-weight: 500; }
.hd-pt-stars { display: inline-flex; gap: 4px; }
.hd-pt-star { inline-size: 44px; block-size: 44px; border-radius: var(--hd-radius-md); border: 1px solid var(--hd-border-strong); background: var(--hd-bg-surface); color: var(--hd-text-secondary); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
.hd-pt-star:hover, .hd-pt-star:focus-visible { background: var(--hd-bg-muted); color: var(--hd-text-primary); }
.hd-pt-reopen { display: flex; flex-direction: column; gap: 12px; margin-inline-start: auto; }
.hd-pt-reopen[open] { inline-size: 100%; margin-inline-start: 0; }
.hd-pt-reopen > summary { list-style: none; cursor: pointer; inline-size: fit-content; margin-inline-start: auto; }
.hd-pt-reopen > summary::-webkit-details-marker { display: none; }
.hd-pt-reopen[open] > summary { display: none; }
.hd-pt-msg:target .hd-pt-bubble { border-color: var(--hd-border-focus); }
.hd-pt-msg:focus { outline: none; }
.hd-pt-quiet { margin: 0; font-size: 14px; color: var(--hd-text-secondary); }
.hd-pt-msg { display: flex; flex-direction: column; gap: 6px; }
.hd-pt-who { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 14px; color: var(--hd-text-secondary); }
.hd-pt-who strong { color: var(--hd-text-primary); font-weight: 500; }
.hd-pt-tag { font-size: 12px; line-height: 16px; padding-inline: 6px; border-radius: var(--hd-radius-sm); background: var(--hd-bg-muted); color: var(--hd-text-primary); }
.hd-pt-bubble { padding: 12px 14px; border-radius: var(--hd-radius-lg); border: 1px solid var(--hd-border-default); background: var(--hd-bg-surface); display: flex; flex-direction: column; gap: 10px; overflow-wrap: anywhere; }
.hd-pt-bubble p { margin: 0; }
.hd-pt-bubble-team { background: var(--hd-action-primary-tint); border-color: var(--hd-action-primary-tint); }
.hd-pt-files { margin: 0; padding: 0; list-style: none; display: flex; gap: 8px; flex-wrap: wrap; }
.hd-pt-file { min-block-size: 44px; padding-inline: 10px; border-radius: var(--hd-radius-md); border: 1px solid var(--hd-border-strong); background: var(--hd-bg-surface); display: inline-flex; align-items: center; gap: 6px; font-size: 14px; color: var(--hd-text-primary); }
@media (max-width: 720px) { .hd-pt-search { margin-inline-start: 0; inline-size: 100%; } .hd-pt-field { inline-size: 100%; } .hd-pt-row { padding-inline: 16px; } }
`;
