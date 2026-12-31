import { createHash } from 'node:crypto';
import type { PowChallenge } from '@helpdock/channels';
import type { CustomerLocale } from '@helpdock/i18n';
import type { RateLimitRule } from '../auth/rate-limit.js';
import type {
  ConfirmOutcome,
  PortalCaptcha,
  PortalSecurityLog,
  PortalStore,
} from '../portal/portal-site.js';
import type { LiveSession, TokenState } from '../portal/portal-store.js';
import type {
  NewTicketForm,
  PortalWrites,
  RateOutcome,
  ReplyOutcome,
  SolveOutcome,
} from '../portal/portal-writes.js';
import type { TicketListQuery } from '../portal/ticket-list-rules.js';
import type { TicketReference } from '../portal/ticket-reference.js';
import type {
  AttachmentLookup,
  PortalMessage,
  PortalOpenedBy,
  PortalTicket,
  PortalTicketList,
  PortalTicketRow,
  TicketLookup,
} from '../portal/ticket-views.js';

/**
 * The portal's store, limiter and CAPTCHA held in memory, for the pages' unit
 * suite and the Playwright server (`apps/api/e2e/help-center-server.ts`), which
 * drive `PortalSite` without a database. The rules it applies are the real
 * store's (`db-portal-store.ts`), which the integration suite proves against
 * Postgres: a link for a known address (or any address when new customers may
 * sign in), single use, 15 minutes, a session bound to brand and host.
 */

// Local copies of the pure rules, as plain values: the Playwright server runs this
// file straight from source, where a `.js` import of a sibling `.ts` does not
// resolve. `session-rules.test.ts` proves the real constants.
const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');
const isExpired = (expiresAt: Date, now: Date): boolean => expiresAt.getTime() <= now.getTime();
const signInExpiry = (now: Date): Date => new Date(now.getTime() + 15 * 60_000);
const sessionExpiry = (now: Date): Date => new Date(now.getTime() + 30 * 86_400_000);

export interface SentLink {
  readonly to: string;
  readonly url: string;
  readonly locale: string;
}

interface Link {
  readonly brandId: string;
  readonly email: string;
  readonly hash: string;
  expiresAt: Date;
  spentAt: Date | null;
}

interface Session {
  readonly id: string;
  readonly brandId: string;
  readonly contactId: string;
  readonly address: string;
  readonly hash: string;
  readonly host: string;
  expiresAt: Date;
  lastSeenAt: Date;
}

/** What the memory store knows of a customer: who, which company, and what the account lets them see. */
export interface KnownCustomer {
  contactId: string;
  companyName: string | null;
  /** The account's id when there is one; tickets with the same `company` belong to it. */
  accountId?: string;
  visibility?: 'own' | 'managers' | 'all';
  role?: 'member' | 'manager';
}

/** A ticket fixture. `author` is relative to nobody: the store turns it into "you", "coworker" and so on per viewer. */
export interface MemoryTicket {
  readonly reference: string;
  readonly subject: string;
  status: PortalTicketRow['status'];
  updatedAt: Date;
  /** When it was solved; a solved fixture without one was solved at its last update. */
  closedAt?: Date;
  /** A rating given in the portal, once. */
  rated?: number;
  readonly createdAt: Date;
  readonly channel: PortalTicket['channel'];
  /** The contact who opened it. */
  readonly opener: { readonly contactId: string; readonly name: string };
  /** The account whose members may see it under "all"; null for a ticket with no company. */
  readonly accountId: string | null;
  readonly private: boolean;
  readonly messages: {
    readonly id: string;
    readonly by:
      | { readonly kind: 'contact'; readonly contactId: string; readonly name: string }
      | { readonly kind: 'staff'; readonly name: string }
      | { readonly kind: 'brand' };
    readonly at: Date;
    readonly text: string;
    /** M24-09: an answer from this contact's records; anybody else sees that there is one. */
    readonly recordsForContact?: string;
    readonly files?: readonly {
      readonly id: string;
      readonly name: string;
      readonly mime: string;
      readonly size: number;
    }[];
  }[];
}

const PAGE = 20;

/** What a reply or a new ticket stored, for a test to read back. */
export interface StoredReply {
  readonly reference: string;
  readonly contactId: string;
  readonly text: string;
  readonly files: readonly string[];
  readonly messageId: string;
}

const DAY = 86_400_000;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_FILES = 5;
const ACCEPT = ['image/png', 'application/pdf', 'text/plain'];

/** The bytes a type must start with, for the few types the memory store takes. */
const startsWith = (content: Buffer, mime: string): boolean => {
  switch (mime) {
    case 'image/png':
      return content.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    case 'application/pdf':
      return content.subarray(0, 5).toString('latin1') === '%PDF-';
    default:
      return true;
  }
};

const checkFiles = (
  files: readonly { filename: string; contentType: string; content: Buffer }[],
): { code: 'too_many_files' | 'file_type' | 'file_too_large'; fileName: string | null } | null => {
  const chosen = files.filter((file) => file.filename !== '' || file.content.length > 0);
  if (chosen.length > MAX_FILES) {
    return { code: 'too_many_files', fileName: null };
  }
  for (const file of chosen) {
    const mime = file.contentType.split(';')[0]?.trim().toLowerCase() ?? '';
    if (!ACCEPT.includes(mime) || !startsWith(file.content, mime)) {
      return { code: 'file_type', fileName: file.filename };
    }
    if (file.content.length > MAX_FILE_BYTES) {
      return { code: 'file_too_large', fileName: file.filename };
    }
  }
  return null;
};

export class MemoryPortalStore implements PortalStore, PortalWrites {
  /** Known addresses of the brand, by address. */
  readonly known = new Map<string, KnownCustomer>();
  /** Every ticket of the brand, for the list and the page. */
  readonly fixtures: MemoryTicket[] = [];
  newCustomers = false;
  /** The brand's reopen policy, as `brands.settings.reopenPolicy`. */
  reopenPolicy: { kind: 'within_days'; days: number } | { kind: 'always' } | { kind: 'never' } = {
    kind: 'within_days',
    days: 7,
  };
  /** The brand asks for a rating after a close. */
  csatEnabled = true;
  /** The departments the portal shows; one hides the choice, none hides the form. */
  departments: { id: string; name: string }[] = [
    { id: 'dept-orders', name: 'Orders and delivery' },
    { id: 'dept-billing', name: 'Billing' },
  ];
  readonly replies: StoredReply[] = [];
  /** `[reference, contactId]` of every coworker made a participant by replying. */
  readonly participants: [string, string][] = [];
  readonly #keys = new Map<string, string>();
  #serial = 0;
  /** The brand `seed` signs sessions in to. */
  seedBrandId = '';
  readonly sent: SentLink[] = [];
  readonly links: Link[] = [];
  readonly sessions: Session[] = [];
  #counter = 0;

  issueLink(input: Parameters<PortalStore['issueLink']>[0]): Promise<'issued' | 'skipped'> {
    if (!this.known.has(input.email) && !this.newCustomers) {
      return Promise.resolve('skipped');
    }
    this.links.push({
      brandId: input.brandId,
      email: input.email,
      hash: input.tokenHash,
      expiresAt: signInExpiry(input.now),
      spentAt: null,
    });
    this.sent.push({ to: input.email, url: input.confirmUrl(input.token), locale: input.locale });
    return Promise.resolve('issued');
  }

  readLink(brandId: string, token: string, now: Date): Promise<TokenState> {
    const link = this.links.find((candidate) => candidate.hash === hashToken(token));
    if (link === undefined || link.brandId !== brandId) {
      return Promise.resolve({ state: 'expired' });
    }
    if (link.spentAt !== null) {
      return Promise.resolve({ state: 'used' });
    }
    return Promise.resolve(
      isExpired(link.expiresAt, now)
        ? { state: 'expired' }
        : { state: 'live', id: link.hash, email: link.email, contactId: null },
    );
  }

  async confirm(input: Parameters<PortalStore['confirm']>[0]): Promise<ConfirmOutcome> {
    const link = await this.readLink(input.brandId, input.token, input.now);
    if (link.state !== 'live') {
      return { kind: link.state };
    }
    const found = this.links.find((candidate) => candidate.hash === link.id);
    if (found !== undefined) {
      found.spentAt = input.now;
    }
    this.#counter += 1;
    const contactId = this.known.get(link.email)?.contactId ?? `contact-${String(this.#counter)}`;
    this.sessions.push({
      id: `session-${String(this.#counter)}`,
      brandId: input.brandId,
      contactId,
      address: link.email,
      hash: input.sessionTokenHash,
      host: input.host,
      expiresAt: sessionExpiry(input.now),
      lastSeenAt: input.now,
    });
    return { kind: 'signed-in', contactId };
  }

  session(input: Parameters<PortalStore['session']>[0]): Promise<LiveSession | null> {
    const found = this.sessions.find((candidate) => candidate.hash === hashToken(input.token));
    if (
      found === undefined ||
      found.brandId !== input.brandId ||
      found.host !== input.host ||
      isExpired(found.expiresAt, input.now)
    ) {
      return Promise.resolve(null);
    }
    // As the real store: the expiry slides, and `lastSeenAt` is written, at most every 15 minutes.
    const touched = input.now.getTime() - found.lastSeenAt.getTime() >= 15 * 60_000;
    if (touched) {
      found.lastSeenAt = input.now;
      found.expiresAt = sessionExpiry(input.now);
    }
    const customer = this.known.get(found.address);
    const visibility = customer?.visibility ?? 'own';
    const role = customer?.role ?? 'member';
    const sees =
      customer?.accountId !== undefined &&
      (visibility === 'all' || (visibility === 'managers' && role === 'manager'))
        ? 'account'
        : 'own';
    return Promise.resolve({
      id: found.id,
      brandId: found.brandId,
      contactId: found.contactId,
      // This store holds no identity rows and draws no record answer.
      identityId: found.contactId,
      address: found.address,
      companyName: customer?.companyName ?? null,
      touched,
      scope: {
        brandId: found.brandId,
        contactId: found.contactId,
        accountId: customer?.accountId ?? null,
        sees,
        visibility,
        role,
        departmentIds: 'all',
      },
    });
  }

  /** The tickets this customer may see: their own, or the company's under "all" (never a private one). */
  #visible(session: LiveSession, which: 'mine' | 'company'): MemoryTicket[] {
    const scope = session.scope;
    return this.fixtures.filter((ticket) => {
      if (ticket.opener.contactId === session.contactId) {
        return true;
      }
      return (
        which === 'company' &&
        scope?.sees === 'account' &&
        ticket.accountId !== null &&
        ticket.accountId === scope.accountId &&
        !ticket.private
      );
    });
  }

  tickets(session: LiveSession, query: TicketListQuery): Promise<PortalTicketList> {
    const inState = (ticket: MemoryTicket): boolean =>
      (ticket.status === 'solved') === (query.state === 'solved');
    const matches = (ticket: MemoryTicket): boolean => {
      if (query.search.kind === 'none') {
        return true;
      }
      const { text, reference } = query.search;
      const number = ticket.reference.split('-')[1];
      return (
        ticket.subject.toLowerCase().includes(text.toLowerCase()) ||
        (reference !== null &&
          ('prefix' in reference
            ? ticket.reference === `${reference.prefix}-${String(reference.number)}`
            : number === String(reference.number)))
      );
    };
    const sorted = this.#visible(session, query.scope)
      .filter(inState)
      .filter(matches)
      .map((ticket) => ({ ticket, number: Number(ticket.reference.split('-')[1]) }))
      .sort((a, b) => b.ticket.updatedAt.getTime() - a.ticket.updatedAt.getTime());
    const after =
      query.cursor === null
        ? sorted
        : sorted.filter(
            ({ ticket }) => ticket.updatedAt.getTime() < (query.cursor?.updatedAt.getTime() ?? 0),
          );
    const page = after.slice(0, PAGE);
    const last = page.at(-1);
    const count = (which: 'mine' | 'company'): number =>
      this.#visible(session, which).filter(inState).length;
    return Promise.resolve({
      rows: page.map(({ ticket }) => ({
        reference: ticket.reference,
        subject: ticket.subject,
        status: ticket.status,
        updatedAt: ticket.updatedAt.toISOString(),
        openedBy: query.scope === 'company' ? openedBy(session, ticket) : null,
        onlyYou: ticket.private && ticket.opener.contactId === session.contactId,
      })),
      nextCursor:
        after.length > PAGE && last !== undefined
          ? Buffer.from(
              JSON.stringify({ u: last.ticket.updatedAt.toISOString(), n: last.number }),
            ).toString('base64url')
          : null,
      counts: {
        mine: count('mine'),
        company: session.scope?.sees === 'account' ? count('company') : null,
      },
    });
  }

  /** The way a customer reaches a fixture: the opener, or a coworker through the company's setting. */
  #role(session: LiveSession, ticket: MemoryTicket): 'requester' | 'account_viewer' {
    return ticket.opener.contactId === session.contactId ? 'requester' : 'account_viewer';
  }

  #closedAt(ticket: MemoryTicket): Date {
    return ticket.closedAt ?? ticket.updatedAt;
  }

  /** §2.3 as the lifecycle decides it: an open ticket takes a reply, a closed one only inside the window. */
  #replyKind(ticket: MemoryTicket, now: Date): 'open' | 'reopens' | 'closed' {
    if (ticket.status !== 'solved') {
      return 'open';
    }
    const policy = this.reopenPolicy;
    if (policy.kind === 'always') {
      return 'reopens';
    }
    if (policy.kind === 'never') {
      return 'closed';
    }
    return now.getTime() - this.#closedAt(ticket).getTime() < policy.days * DAY
      ? 'reopens'
      : 'closed';
  }

  ticket(
    session: LiveSession,
    reference: TicketReference,
    _locale: CustomerLocale = 'en',
  ): Promise<TicketLookup> {
    const wanted = `${reference.prefix}-${String(reference.number)}`;
    const ticket = this.#visible(session, 'company').find((entry) => entry.reference === wanted);
    if (ticket === undefined) {
      return Promise.resolve({ kind: 'missing' });
    }
    const messages: PortalMessage[] = ticket.messages.map((message) => ({
      id: message.id,
      author:
        message.by.kind === 'staff'
          ? { kind: 'staff', name: message.by.name }
          : message.by.kind === 'brand'
            ? { kind: 'brand' }
            : message.by.contactId === session.contactId
              ? { kind: 'you' }
              : { kind: 'coworker', name: message.by.name },
      at: message.at.toISOString(),
      ...(message.recordsForContact === undefined || message.recordsForContact === session.contactId
        ? { text: message.text, hidden: false }
        : { text: '', hidden: true }),
      truncated: false,
      moreFiles: 0,
      attachments: (message.files ?? []).map((file) => ({ ...file, kind: 'document' })),
    }));
    const requester = this.#role(session, ticket) === 'requester';
    const replyKind = this.#replyKind(ticket, new Date());
    const solved = ticket.status === 'solved';
    return Promise.resolve({
      kind: 'found',
      ticket: {
        reference: ticket.reference,
        subject: ticket.subject,
        status: ticket.status,
        openedBy: openedBy(session, ticket),
        createdAt: ticket.createdAt.toISOString(),
        channel: ticket.channel,
        mine: requester,
        actions: {
          reply:
            replyKind === 'closed'
              ? {
                  kind: 'closed',
                  days: this.reopenPolicy.kind === 'within_days' ? this.reopenPolicy.days : null,
                }
              : { kind: replyKind },
          solve: requester && !solved,
          newAbout: requester && replyKind === 'closed',
          rating:
            requester && solved && this.csatEnabled
              ? ticket.rated === undefined
                ? { state: 'offer' }
                : { state: 'rated', rating: ticket.rated }
              : null,
          attachments: {
            max: MAX_FILES,
            accept: ACCEPT,
            hint: 'Up to 5 files, 20 MB each',
          },
        },
        messages,
      },
    });
  }

  // ------------------------------------------------------------ the writes (M21-04)

  reply(
    session: LiveSession,
    reference: TicketReference,
    input: Parameters<PortalWrites['reply']>[2],
  ): Promise<ReplyOutcome> {
    const wanted = `${reference.prefix}-${String(reference.number)}`;
    const ticket = this.#visible(session, 'company').find((entry) => entry.reference === wanted);
    if (ticket === undefined) {
      return Promise.resolve({ kind: 'missing' });
    }
    const earlier = this.#keys.get(`${wanted}:${input.key}`);
    if (earlier !== undefined) {
      return Promise.resolve({ kind: 'sent', messageId: earlier });
    }
    const problem = checkFiles(input.files);
    if (problem !== null) {
      return Promise.resolve({ kind: 'invalid', problem });
    }
    const now = new Date();
    if (this.#replyKind(ticket, now) === 'closed') {
      return Promise.resolve({ kind: 'closed' });
    }
    this.#serial += 1;
    const messageId = `0192c3f0-1a2b-7c3d-8e4f-0000000a${String(this.#serial).padStart(4, '0')}`;
    const files = input.files
      .filter((file) => file.filename !== '')
      .map((file, index) => ({
        id: `0192c3f0-1a2b-7c3d-8e4f-0000000b${String(this.#serial * 10 + index).padStart(4, '0')}`,
        name: file.filename,
        mime: file.contentType,
        size: file.content.length,
      }));
    ticket.messages.push({
      id: messageId,
      by: { kind: 'contact', contactId: session.contactId, name: 'You' },
      at: now,
      text: input.text,
      files,
    });
    ticket.status = 'open';
    ticket.updatedAt = now;
    if (this.#role(session, ticket) !== 'requester') {
      this.participants.push([wanted, session.contactId]);
    }
    this.#keys.set(`${wanted}:${input.key}`, messageId);
    this.replies.push({
      reference: wanted,
      contactId: session.contactId,
      text: input.text,
      files: files.map((file) => file.name),
      messageId,
    });
    return Promise.resolve({ kind: 'sent', messageId });
  }

  solve(session: LiveSession, reference: TicketReference): Promise<SolveOutcome> {
    const wanted = `${reference.prefix}-${String(reference.number)}`;
    const ticket = this.#visible(session, 'company').find((entry) => entry.reference === wanted);
    if (ticket === undefined || this.#role(session, ticket) !== 'requester') {
      return Promise.resolve({ kind: 'missing' });
    }
    if (ticket.status !== 'solved') {
      ticket.status = 'solved';
      ticket.closedAt = new Date();
      ticket.updatedAt = ticket.closedAt;
    }
    return Promise.resolve({ kind: 'done' });
  }

  rate(session: LiveSession, reference: TicketReference, rating: number): Promise<RateOutcome> {
    const wanted = `${reference.prefix}-${String(reference.number)}`;
    const ticket = this.#visible(session, 'company').find((entry) => entry.reference === wanted);
    if (ticket === undefined || this.#role(session, ticket) !== 'requester') {
      return Promise.resolve({ kind: 'missing' });
    }
    if (!this.csatEnabled || ticket.status !== 'solved' || ticket.rated !== undefined) {
      return Promise.resolve({ kind: 'unavailable' });
    }
    ticket.rated = rating;
    return Promise.resolve({ kind: 'done' });
  }

  newTicketForm(
    session: LiveSession,
    _locale: CustomerLocale,
    about: TicketReference | null,
  ): Promise<NewTicketForm | null> {
    if (this.departments.length === 0) {
      return Promise.resolve(null);
    }
    const customer = this.known.get(session.address);
    const wanted = about === null ? null : `${about.prefix}-${String(about.number)}`;
    const closed = this.fixtures.find(
      (ticket) =>
        ticket.reference === wanted &&
        ticket.opener.contactId === session.contactId &&
        ticket.status === 'solved',
    );
    return Promise.resolve({
      departments: this.departments,
      fields: [
        { field: 'subject', label: 'Subject', type: 'subject', required: true, options: [] },
        { field: 'message', label: 'Message', type: 'long_text', required: true, options: [] },
      ],
      attachments: { max: MAX_FILES, accept: ACCEPT, hint: 'Up to 5 files, 20 MB each' },
      privateOption:
        customer?.accountId !== undefined &&
        customer.visibility !== undefined &&
        customer.visibility !== 'own' &&
        customer.companyName !== null
          ? { company: customer.companyName }
          : null,
      about: closed === undefined ? null : { reference: closed.reference },
    });
  }

  createTicket(
    session: LiveSession,
    _locale: CustomerLocale,
    input: Parameters<PortalWrites['createTicket']>[2],
  ): ReturnType<PortalWrites['createTicket']> {
    if (this.departments.length === 0) {
      return Promise.resolve({ kind: 'unavailable' });
    }
    const earlier = this.#keys.get(`new:${session.contactId}:${input.key}`);
    if (earlier !== undefined) {
      return Promise.resolve({ kind: 'created', reference: earlier });
    }
    const errors = new Map<
      string,
      'required' | 'invalid' | 'file_type' | 'file_too_large' | 'too_many_files'
    >();
    const department =
      this.departments.length === 1 && input.department === ''
        ? this.departments[0]
        : this.departments.find((candidate) => candidate.id === input.department);
    if (department === undefined) {
      errors.set('department', 'invalid');
    }
    const subject = (input.fields.get('subject')?.[0] ?? '').trim();
    const message = (input.fields.get('message')?.[0] ?? '').trim();
    if (subject === '') {
      errors.set('subject', 'required');
    }
    if (message === '') {
      errors.set('message', 'required');
    }
    const problem = checkFiles(input.files);
    if (problem !== null) {
      errors.set('attachments', problem.code);
    }
    if (errors.size > 0) {
      return Promise.resolve({ kind: 'invalid', errors, fileName: problem?.fileName ?? null });
    }
    const customer = this.known.get(session.address);
    this.#serial += 1;
    const reference = `HD-${String(1100 + this.#serial)}`;
    const now = new Date();
    this.fixtures.push({
      reference,
      subject,
      status: 'open',
      updatedAt: now,
      createdAt: now,
      channel: 'portal',
      opener: { contactId: session.contactId, name: 'You' },
      accountId: customer?.accountId ?? null,
      private:
        input.private &&
        customer?.accountId !== undefined &&
        customer.visibility !== undefined &&
        customer.visibility !== 'own',
      messages: [
        {
          id: `0192c3f0-1a2b-7c3d-8e4f-0000000c${String(this.#serial).padStart(4, '0')}`,
          by: { kind: 'contact', contactId: session.contactId, name: 'You' },
          at: now,
          text: message,
        },
      ],
    });
    this.#keys.set(`new:${session.contactId}:${input.key}`, reference);
    return Promise.resolve({ kind: 'created', reference });
  }

  attachment(
    session: LiveSession,
    reference: TicketReference,
    attachmentId: string,
  ): Promise<AttachmentLookup> {
    const wanted = `${reference.prefix}-${String(reference.number)}`;
    const ticket = this.#visible(session, 'company').find((entry) => entry.reference === wanted);
    const file = ticket?.messages
      .flatMap((message) => message.files ?? [])
      .find((f) => f.id === attachmentId);
    return Promise.resolve(file === undefined ? null : { url: `/__e2e/file/${file.name}` });
  }

  /** For a suite that starts signed in: a session for a known address, valid for the cookie value `token`. */
  seed(token: string, email: string, host: string, now: Date): void {
    this.#counter += 1;
    this.sessions.push({
      id: `session-${String(this.#counter)}`,
      brandId: this.seedBrandId,
      contactId: this.known.get(email)?.contactId ?? `contact-${String(this.#counter)}`,
      address: email,
      hash: hashToken(token),
      host,
      expiresAt: sessionExpiry(now),
      lastSeenAt: now,
    });
  }

  /** For a browser test: every link emailed to this address is now past its fifteen minutes. */
  expireLinks(email: string): void {
    for (const link of this.links) {
      if (link.email === email) {
        link.expiresAt = new Date(0);
      }
    }
  }

  endSession(_brandId: string, sessionId: string): Promise<void> {
    const index = this.sessions.findIndex((candidate) => candidate.id === sessionId);
    if (index >= 0) {
      this.sessions.splice(index, 1);
    }
    return Promise.resolve();
  }

  endAllSessions(brandId: string, contactId: string): Promise<void> {
    for (let index = this.sessions.length - 1; index >= 0; index -= 1) {
      const session = this.sessions[index];
      if (session?.brandId === brandId && session.contactId === contactId) {
        this.sessions.splice(index, 1);
      }
    }
    return Promise.resolve();
  }
}

const openedBy = (session: LiveSession, ticket: MemoryTicket): PortalOpenedBy =>
  ticket.opener.contactId === session.contactId
    ? { kind: 'you' }
    : { kind: 'person', name: ticket.opener.name };

/** Counts per rule and subject, never expiring: a test's budget is one test long. */
export class MemoryLimiter {
  readonly #used = new Map<string, number>();

  consume(rule: RateLimitRule, subject: string): Promise<boolean> {
    const key = `${rule.bucket}:${subject}`;
    const used = (this.#used.get(key) ?? 0) + 1;
    this.#used.set(key, used);
    return Promise.resolve(used <= rule.limit);
  }
}

/** A built-in check a test can switch on; solutions are accepted when they say `ok`. */
export class MemoryCaptcha implements PortalCaptcha {
  on = false;

  required(): Promise<boolean> {
    return Promise.resolve(this.on);
  }

  challenge(): Promise<PowChallenge | null> {
    return Promise.resolve(
      this.on
        ? {
            algorithm: 'SHA-256',
            challenge: '0'.repeat(64),
            maxnumber: 1000,
            salt: 'salt',
            signature: 'signature',
            expiresIn: 900,
          }
        : null,
    );
  }

  spend(_brandId: string, token: string): Promise<boolean> {
    return Promise.resolve(token === 'ok');
  }
}

export const silentSecurityLog = (): PortalSecurityLog & {
  readonly events: Record<string, unknown>[];
} => {
  const events: Record<string, unknown>[] = [];
  return {
    events,
    info: (fields) => void events.push(fields),
    warn: (fields) => void events.push(fields),
  };
};
