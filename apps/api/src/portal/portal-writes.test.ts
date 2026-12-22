import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normaliseHost } from '../domains/brand-host.js';
import { NoPageCache } from '../help-center/site/page-cache.js';
import {
  HelpCenterSite,
  PRIVATE_CACHE_CONTROL,
  type SiteRequest,
  type SiteResponse,
} from '../help-center/site/site.js';
import { HC_BRAND, memorySiteContent } from '../testing/help-center-site.js';
import {
  MemoryCaptcha,
  MemoryLimiter,
  MemoryPortalStore,
  type MemoryTicket,
  silentSecurityLog,
} from '../testing/memory-portal.js';
import { PORTAL_NEW_TICKET_RULE, PORTAL_REPLY_RULE, PortalSite } from './portal-site.js';
import { csrfKeyFrom } from './session-rules.js';

/**
 * The customer's writes (M21-04) through `HelpCenterSite` over the in-memory
 * store: the routes, the guard, the redirects, the pages' controls for each
 * state and the errors a refused form comes back with. What the same code does
 * against Postgres and row-level security is `portal-actions.integration.test.ts`.
 */

const HOST = 'help.example.com';
const KNOWN = 'mona@acme.example';
const NOW = new Date('2026-11-26T12:00:00Z');
const ACME = 'account-acme';
const OMAR = { contactId: 'contact-omar', name: 'Omar Saleh' };
const KEY = '0192c3f0-1a2b-7c3d-8e4f-0000000000aa';

const ticket = (over: Partial<MemoryTicket> & { reference: string }): MemoryTicket => ({
  subject: `Subject of ${over.reference}`,
  status: 'open',
  updatedAt: new Date('2026-11-26T10:00:00Z'),
  createdAt: new Date('2026-11-10T11:48:00Z'),
  channel: 'email',
  opener: { contactId: 'contact-mona', name: 'Mona' },
  accountId: ACME,
  private: false,
  messages: [],
  ...over,
});

// The reopen window is measured from the clock, so the clock is the fixtures'.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const fixtures = (): MemoryTicket[] => [
  ticket({ reference: 'HD-1', status: 'waiting_you' }),
  ticket({
    reference: 'HD-2',
    status: 'solved',
    closedAt: new Date('2026-11-25T12:00:00Z'),
  }),
  ticket({
    reference: 'HD-3',
    status: 'solved',
    closedAt: new Date('2026-10-01T12:00:00Z'),
  }),
  ticket({ reference: 'HD-4', opener: OMAR, subject: 'Bulk order discount' }),
  ticket({ reference: 'HD-5', opener: OMAR, private: true }),
  ticket({
    reference: 'HD-6',
    accountId: 'account-other',
    opener: { contactId: 'contact-x', name: 'Xavier' },
  }),
  ticket({
    reference: 'HD-7',
    opener: OMAR,
    status: 'solved',
    closedAt: new Date('2026-11-25T12:00:00Z'),
  }),
];

const setup = (
  customer: Partial<Parameters<MemoryPortalStore['known']['set']>[1]> = {},
  limiter?: ConstructorParameters<typeof PortalSite>[0]['limiter'],
) => {
  const store = new MemoryPortalStore();
  store.known.set(KNOWN, {
    contactId: 'contact-mona',
    companyName: 'Acme Trading',
    accountId: ACME,
    visibility: 'all',
    role: 'member',
    ...customer,
  });
  store.seedBrandId = HC_BRAND;
  store.fixtures.push(...fixtures());
  const portal = new PortalSite({
    store,
    captcha: new MemoryCaptcha(),
    limiter: limiter ?? new MemoryLimiter(),
    csrfKey: csrfKeyFrom(Buffer.alloc(32, 7)),
    log: silentSecurityLog(),
    now: () => NOW,
  });
  const site = new HelpCenterSite({
    content: memorySiteContent({ portalEnabled: true }).content,
    hosts: { brandOf: async (host) => (normaliseHost(host) === HOST ? HC_BRAND : null) },
    search: { search: async () => ({ hits: [], total: 0 }) },
    feedback: {
      recordView: async () => undefined,
      recordVote: async () => undefined,
      popular: async () => [],
    },
    cache: new NoPageCache(),
    staff: { readerOf: async () => null, spendPass: async () => null, cookieFor: async () => '' },
    appUrl: 'https://desk.example.com',
    imageSources: [],
    visitorSecret: 'secret',
    feedbackBudget: async () => true,
    portal,
    log: { warn: vi.fn() },
  });
  return { site, store };
};

type Setup = ReturnType<typeof setup>;

const onHost = (path: string, extra: Partial<SiteRequest> = {}): SiteRequest => ({
  method: 'GET',
  host: HOST,
  path,
  byHost: true,
  query: {},
  headers: { origin: undefined },
  cookies: {},
  ip: '203.0.113.9',
  ...extra,
});

const signedIn = (s: Setup): Record<string, string> => {
  const cookie = 'a'.repeat(43);
  s.store.seed(cookie, KNOWN, HOST, NOW);
  return { '__Host-hd_cs': cookie };
};

const get = (s: Setup, path: string, query: Record<string, string> = {}, cookies = signedIn(s)) =>
  s.site.handle(onHost(path, { query, cookies }));

const csrfOf = (response: SiteResponse): string =>
  /name="csrf" value="([^"]+)"/.exec(response.body)?.[1] ?? '';

interface PostedFile {
  readonly filename: string;
  readonly contentType: string;
  readonly content: Buffer;
}

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(16)]);

/** A post as the controller hands it over: decoded fields and files. */
const post = async (
  s: Setup,
  path: string,
  fields: Record<string, string>,
  options: {
    files?: PostedFile[];
    token?: string | null;
    cookies?: Record<string, string>;
    origin?: string;
  } = {},
): Promise<SiteResponse> => {
  const cookies = options.cookies ?? signedIn(s);
  const token =
    options.token === undefined
      ? csrfOf(await s.site.handle(onHost('/tickets', { cookies })))
      : options.token;
  const all: Record<string, string> = { lang: 'en', key: KEY, ...fields };
  if (token !== null) {
    all.csrf = token;
  }
  return s.site.handle(
    onHost(path, {
      method: 'POST',
      cookies,
      headers: { origin: options.origin },
      body: {
        fields: new Map(Object.entries(all).map(([name, value]) => [name, [value]])),
        files: options.files ?? [],
      },
    }),
  );
};

describe('POST /tickets/<ref>/reply', () => {
  it('stores the reply, redirects to it so a refresh sends nothing twice, and moves a waiting ticket on', async () => {
    const s = setup();
    const sent = await post(s, '/tickets/HD-1/reply', { text: '  It arrived, thanks.  ' });

    expect(sent.status).toBe(303);
    expect(sent.headers['cache-control']).toBe(PRIVATE_CACHE_CONTROL);
    const stored = s.store.replies[0];
    expect(stored).toMatchObject({
      reference: 'HD-1',
      contactId: 'contact-mona',
      text: 'It arrived, thanks.',
    });
    expect(sent.headers.location).toBe(`/tickets/HD-1?lang=en#m-${stored?.messageId}`);
    const page = (await get(s, '/tickets/HD-1')).body;
    expect(page).toContain(`id="m-${stored?.messageId}"`);
    expect(page).toContain('It arrived, thanks.');
  });

  it('stores one message for a double submit with the same key', async () => {
    const s = setup();
    const first = await post(s, '/tickets/HD-1/reply', { text: 'once' });
    const second = await post(s, '/tickets/HD-1/reply', { text: 'once' });

    expect(second.headers.location).toBe(first.headers.location);
    expect(s.store.replies).toHaveLength(1);
  });

  it('keeps the text and says so in a field error tied to the box when it is empty or too long', async () => {
    const s = setup();
    const empty = await post(s, '/tickets/HD-1/reply', { text: '   ' });
    expect(empty.status).toBe(422);
    expect(empty.body).toContain('Write a message before sending.');
    expect(empty.body).toContain('aria-invalid="true" aria-describedby="hd-reply-text-error"');
    expect(empty.body).toContain('id="hd-reply-text-error" role="alert"');
    expect(s.store.replies).toHaveLength(0);

    const text = `${'long '.repeat(4001)}`;
    const long = await post(s, '/tickets/HD-1/reply', { text });
    expect(long.status).toBe(422);
    expect(long.body).toContain('This message is too long.');
    expect(long.body).toContain('long long long');
  });

  it('names the file and the reason when a file is refused, keeps the text and stores nothing', async () => {
    const s = setup();
    const wrongBytes = await post(
      s,
      '/tickets/HD-1/reply',
      { text: 'my words' },
      {
        files: [{ filename: 'fake.png', contentType: 'image/png', content: Buffer.from('nope') }],
      },
    );
    expect(wrongBytes.status).toBe(422);
    expect(wrongBytes.body).toContain('<bdi dir="ltr">fake.png</bdi> is a type we cannot accept.');
    expect(wrongBytes.body).toContain('my words');

    const tooMany = await post(
      s,
      '/tickets/HD-1/reply',
      { text: 'x' },
      {
        files: Array.from({ length: 6 }, (_, index) => ({
          filename: `a${String(index)}.png`,
          contentType: 'image/png',
          content: PNG,
        })),
      },
    );
    expect(tooMany.status).toBe(422);
    expect(tooMany.body).toContain('Attach no more than 5 files.');
    expect(s.store.replies).toHaveLength(0);

    const fine = await post(
      s,
      '/tickets/HD-1/reply',
      { text: 'with file', key: '0192c3f0-1a2b-7c3d-8e4f-0000000000ab' },
      { files: [{ filename: 'ok.png', contentType: 'image/png', content: PNG }] },
    );
    expect(fine.status).toBe(303);
    expect(s.store.replies[0]?.files).toEqual(['ok.png']);
  });

  it('answers the 404 page for a ticket that is not the customer’s, however it is asked', async () => {
    const s = setup();
    for (const reference of ['HD-5', 'HD-6', 'HD-99', 'nope']) {
      const response = await post(s, `/tickets/${reference}/reply`, { text: 'hi' });
      expect(response.status, reference).toBe(404);
    }
    expect(s.store.replies).toHaveLength(0);
  });

  it('lets a coworker reply under "all", as a participant, and not under "own"', async () => {
    const all = setup();
    const sent = await post(all, '/tickets/HD-4/reply', { text: 'adding detail' });
    expect(sent.status).toBe(303);
    expect(all.store.participants).toEqual([['HD-4', 'contact-mona']]);

    const own = setup({ visibility: 'own' });
    const refused = await post(own, '/tickets/HD-4/reply', { text: 'adding detail' });
    expect(refused.status).toBe(404);
    expect(own.store.replies).toHaveLength(0);
  });

  it('refuses a reply past the reopen window and sends the customer to the closed card', async () => {
    const s = setup();
    const refused = await post(s, '/tickets/HD-3/reply', { text: 'too late' });
    expect(refused.status).toBe(303);
    expect(refused.headers.location).toBe('/tickets/HD-3?lang=en');
    expect(s.store.replies).toHaveLength(0);
  });

  it('refuses a missing or wrong token with 403, and a cross-origin post', async () => {
    const s = setup();
    expect((await post(s, '/tickets/HD-1/reply', { text: 'x' }, { token: null })).status).toBe(403);
    expect((await post(s, '/tickets/HD-1/reply', { text: 'x' }, { token: 'nope' })).status).toBe(
      403,
    );
    expect(
      (await post(s, '/tickets/HD-1/reply', { text: 'x' }, { origin: 'https://evil.example' }))
        .status,
    ).toBe(403);
    expect(s.store.replies).toHaveLength(0);
  });

  it('sends a signed-out post to sign in', async () => {
    const s = setup();
    const response = await post(
      s,
      '/tickets/HD-1/reply',
      { text: 'x' },
      { cookies: {}, token: 'x' },
    );
    expect(response.status).toBe(303);
    expect(String(response.headers.location)).toContain('/sign-in');
  });

  it('says how long is left when the session is over its budget', async () => {
    const s = setup(
      {},
      {
        consume: async (rule) => rule.bucket !== PORTAL_REPLY_RULE.bucket,
        retryAfter: async () => 42,
      },
    );
    const response = await post(s, '/tickets/HD-1/reply', { text: 'x' });
    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBe('42');
  });

  it('falls back to the whole window when the limiter cannot say', async () => {
    const s = setup({}, { consume: async (rule) => rule.bucket !== PORTAL_REPLY_RULE.bucket });
    const response = await post(s, '/tickets/HD-1/reply', { text: 'x' });
    expect(response.headers['retry-after']).toBe(String(PORTAL_REPLY_RULE.windowSeconds));
  });
});

describe('Mark as solved and the rating', () => {
  it('solves the requester’s ticket and redirects to it', async () => {
    const s = setup();
    const solved = await post(s, '/tickets/HD-1/solve', {});
    expect(solved.status).toBe(303);
    expect(solved.headers.location).toBe('/tickets/HD-1?lang=en');
    const page = (await get(s, '/tickets/HD-1')).body;
    expect(page).toContain('This ticket is solved');
    expect(page).not.toContain('Mark as solved');
  });

  it('is the requester’s only: a coworker’s ticket is 404 for it', async () => {
    const s = setup();
    expect((await post(s, '/tickets/HD-4/solve', {})).status).toBe(404);
    expect((await post(s, '/tickets/HD-6/solve', {})).status).toBe(404);
    expect((await get(s, '/tickets/HD-4')).body).not.toContain('Mark as solved');
  });

  it('rates once, from 1 to 5, as the requester', async () => {
    const s = setup();
    expect((await post(s, '/tickets/HD-2/rating', { rating: '0' })).status).toBe(400);
    expect((await post(s, '/tickets/HD-2/rating', { rating: '6' })).status).toBe(400);
    expect((await post(s, '/tickets/HD-2/rating', { rating: 'x' })).status).toBe(400);
    expect((await post(s, '/tickets/HD-2/rating', { rating: '5' })).status).toBe(303);
    expect((await post(s, '/tickets/HD-2/rating', { rating: '1' })).status).toBe(303);
    const page = (await get(s, '/tickets/HD-2')).body;
    expect(page).toContain('You rated this 5 out of 5.');
    expect(page).not.toContain('How did we do?');
    expect((await post(s, '/tickets/HD-7/rating', { rating: '5' })).status).toBe(404);
  });

  it('refuses without a token', async () => {
    const s = setup();
    expect((await post(s, '/tickets/HD-1/solve', {}, { token: null })).status).toBe(403);
    expect((await post(s, '/tickets/HD-2/rating', { rating: '5' }, { token: null })).status).toBe(
      403,
    );
  });
});

describe('what the ticket page draws', () => {
  it('draws Mark as solved and the reply box for an open ticket of the customer', async () => {
    const s = setup();
    const body = (await get(s, '/tickets/HD-1')).body;
    expect(body).toContain('Mark as solved');
    expect(body).toContain('action="/tickets/HD-1/reply"');
    expect(body).toContain('enctype="multipart/form-data"');
    expect(body).toContain('Attach files');
    expect(body).toContain('Up to 5 files, 20 MB each');
    expect(body).toContain(`name="key" value="`);
    expect(body).toContain('Send reply');
  });

  it('draws the solved card with a Reply that reopens, and the rating, inside the window', async () => {
    const s = setup();
    const body = (await get(s, '/tickets/HD-2')).body;
    expect(body).toContain('This ticket is solved');
    expect(body).toContain('Still need help with this? Reply and we will reopen it.');
    expect(body).toContain('<summary class="hd-button-secondary hd-button-lg">Reply</summary>');
    expect(body).toContain('How did we do?');
    expect(body.match(/name="rating"/g)).toHaveLength(5);
    expect(body).toContain('aria-label="3 of 5"');
  });

  it('draws the closed card with New ticket about this past the window, and no box', async () => {
    const s = setup();
    const body = (await get(s, '/tickets/HD-3')).body;
    expect(body).toContain('This ticket is closed');
    expect(body).toContain('more than 7 days ago');
    expect(body).toContain('href="/tickets/new?lang=en&amp;about=HD-3"');
    expect(body).not.toContain('name="text"');
    s.store.reopenPolicy = { kind: 'never' };
    const never = (await get(s, '/tickets/HD-2')).body;
    expect(never).toContain('It was solved and can no longer be reopened.');
  });

  it('labels a coworker’s ticket, says whose it is in the reply box, and offers no Mark as solved', async () => {
    const s = setup();
    const body = (await get(s, '/tickets/HD-4')).body;
    expect(body).toContain(
      'You are replying on <bdi>Omar Saleh</bdi>’s ticket. <bdi>Omar</bdi> and our team will see your name.',
    );
    expect(body).not.toContain('Mark as solved');
    const closed = (await get(s, '/tickets/HD-7')).body;
    expect(closed).not.toContain('How did we do?');
  });

  it('says everything in Arabic with the board’s copy', async () => {
    const s = setup();
    const open = (await get(s, '/tickets/HD-1', { lang: 'ar' })).body;
    expect(open).toContain('وضع علامة محلولة');
    expect(open).toContain('إرسال الرد');
    expect(open).toContain('إرفاق ملفات');
    const coworker = (await get(s, '/tickets/HD-4', { lang: 'ar' })).body;
    expect(coworker).toContain(
      'أنت ترد على تذكرة <bdi>Omar Saleh</bdi>. سيرى <bdi>Omar</bdi> وفريقنا اسمك.',
    );
    const solved = (await get(s, '/tickets/HD-2', { lang: 'ar' })).body;
    expect(solved).toContain('هذه التذكرة محلولة');
    expect(solved).toContain('كيف كانت خدمتنا؟');
  });

  it('draws the New ticket button on the list and in the empty state, with the board’s sentence', async () => {
    const s = setup();
    const list = (await get(s, '/tickets')).body;
    expect(list).toContain('href="/tickets/new?lang=en"');
    const empty = setup();
    empty.store.fixtures.splice(0);
    const body = (await get(empty, '/tickets')).body;
    expect(body).toContain('Tickets you send us by email, chat or this page show here.');
    expect(body.match(/href="\/tickets\/new\?lang=en"/g)).toHaveLength(2);
  });
});

describe('the New ticket form', () => {
  it('draws the brand’s fields and departments without an email field, and no private box without a company', async () => {
    const s = setup({ visibility: 'own' });
    const body = (await get(s, '/tickets/new')).body;
    expect(body).toContain('What is it about?');
    expect(body).toContain('Orders and delivery');
    expect(body).toContain('How can we help?');
    expect(body).toContain('We reply to <bdi>mona@acme.example</bdi> and here.');
    expect(body).not.toContain('name="email"');
    expect(body).not.toContain('Only I should see this ticket');
  });

  it('offers "Only I should see this ticket" with the company’s name when the company can see tickets', async () => {
    const s = setup();
    const body = (await get(s, '/tickets/new')).body;
    expect(body).toContain('Only I should see this ticket');
    expect(body).toContain('People at <bdi>Acme Trading</bdi> will not see it.');
  });

  it('files the ticket, then redirects to its page', async () => {
    const s = setup();
    const sent = await post(s, '/tickets/new', {
      department: 'dept-billing',
      subject: 'Wrong invoice',
      message: 'The total is off.',
      private: 'on',
    });
    expect(sent.status).toBe(303);
    expect(String(sent.headers.location)).toMatch(/^\/tickets\/HD-\d+\?lang=en$/);
    const made = s.store.fixtures.at(-1);
    expect(made).toMatchObject({
      subject: 'Wrong invoice',
      channel: 'portal',
      private: true,
      opener: { contactId: 'contact-mona' },
    });
  });

  it('shows each error under its field, keeps what was typed and files nothing', async () => {
    const s = setup();
    const before = s.store.fixtures.length;
    const sent = await post(s, '/tickets/new', {
      department: 'dept-orders',
      subject: '',
      message: '',
    });
    expect(sent.status).toBe(422);
    expect(sent.body).toContain('Add a subject, a few words are enough.');
    expect(sent.body).toContain('Tell us what you need.');
    expect(sent.body).toContain('aria-describedby="hd-nt-subject-error"');
    expect(s.store.fixtures).toHaveLength(before);
  });

  it('refuses a department the portal does not show', async () => {
    const s = setup();
    const sent = await post(s, '/tickets/new', {
      department: 'dept-hr',
      subject: 'x',
      message: 'y',
    });
    expect(sent.status).toBe(422);
    expect(sent.body).toContain('Choose what it is about.');
  });

  it('ignores a forged private mark from a customer whose company shows nothing', async () => {
    const s = setup({ visibility: 'own' });
    await post(s, '/tickets/new', {
      department: 'dept-orders',
      subject: 'Forged',
      message: 'm',
      private: 'on',
    });
    expect(s.store.fixtures.at(-1)?.private).toBe(false);
  });

  it('carries "New ticket about this" only for the customer’s own closed ticket', async () => {
    const s = setup();
    expect((await get(s, '/tickets/new', { about: 'HD-3' })).body).toContain(
      'This ticket will be linked to <bdi>HD-3</bdi>.',
    );
    expect((await get(s, '/tickets/new', { about: 'HD-7' })).body).not.toContain('linked to');
    expect((await get(s, '/tickets/new', { about: 'HD-1' })).body).not.toContain('linked to');
  });

  it('says so when the portal shows no department', async () => {
    const s = setup();
    s.store.departments = [];
    const body = (await get(s, '/tickets/new')).body;
    expect(body).toContain('New tickets are not available here');
    expect((await post(s, '/tickets/new', { subject: 'x', message: 'y' })).status).toBe(422);
  });

  it('is limited per session, as five an hour', async () => {
    const s = setup(
      {},
      {
        consume: async (rule) => rule.bucket !== PORTAL_NEW_TICKET_RULE.bucket,
        retryAfter: async () => 7,
      },
    );
    const response = await post(s, '/tickets/new', { subject: 'x', message: 'y' });
    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBe('7');
  });

  it('refuses without a token', async () => {
    const s = setup();
    expect(
      (await post(s, '/tickets/new', { subject: 'x', message: 'y' }, { token: null })).status,
    ).toBe(403);
  });
});
