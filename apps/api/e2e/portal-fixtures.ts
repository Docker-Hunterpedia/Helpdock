import type { MemoryTicket } from '../src/testing/memory-portal.ts';

/**
 * What the portal's Playwright server holds for the ticket pages (M21-03): one
 * company, Acme Trading, set to show every member the company's tickets, with
 * Mona's tickets, her coworker Omar's and a stranger's. The spec reads the same
 * constants, so a subject is typed once.
 */
export const PORTAL_ACME_ACCOUNT = 'account-acme';
/** Known to the memory store, in Acme Trading, under "All members". */
export const PORTAL_MONA = 'mona@acme.example';
/** The same contact under a spelling of its own per language, so no address passes the per-address limit of five. */
export const portalMonaFor = (locale: 'en' | 'ar'): string => `mona-${locale}@acme.example`;
/** Known, in Acme Trading, under "own tickets" only: no switch, no notice. */
export const PORTAL_OWN_ONLY = 'lena-own@acme.example';
export const PORTAL_MANAGER = 'maya-manager@acme.example';

export const TICKET_MINE = {
  reference: 'HD-1042',
  subject: 'Refund not received after 10 days, order 8841',
  file: 'return-label.pdf',
  fileId: '0192c3f0-1a2b-7c3d-8e4f-0000000000f1',
};
export const TICKET_WAITING_US = { reference: 'HD-1038', subject: 'Invoice for order 8790' };
export const TICKET_PRIVATE = { reference: 'HD-1031', subject: 'Change of my delivery address' };
export const TICKET_SOLVED = { reference: 'HD-1000', subject: 'Warranty claim, closed in October' };
export const TICKET_COWORKER = { reference: 'HD-1047', subject: 'Bulk order discount for Q1' };
export const TICKET_COWORKER_PRIVATE = { reference: 'HD-1050', subject: 'Payroll question' };
export const TICKET_STRANGER = { reference: 'HD-2000', subject: 'Not Acme at all' };

const OMAR = { contactId: 'contact-omar', name: 'Omar Saleh' };
const MONA = { contactId: 'contact-mona', name: 'Mona' };
const at = (iso: string): Date => new Date(iso);

const base = {
  channel: 'email' as const,
  accountId: PORTAL_ACME_ACCOUNT,
  private: false,
  messages: [],
  createdAt: at('2026-11-10T11:48:00Z'),
};

export const portalTickets = (now: Date): MemoryTicket[] => [
  {
    ...base,
    reference: TICKET_MINE.reference,
    subject: TICKET_MINE.subject,
    status: 'waiting_you',
    opener: MONA,
    updatedAt: new Date(now.getTime() - 2 * 3_600_000),
    messages: [
      {
        id: '0192c3f0-1a2b-7c3d-8e4f-000000000001',
        by: { kind: 'contact', ...MONA },
        at: at('2026-11-10T11:48:00Z'),
        text: 'Hello, I returned order 8841 on the 2nd and got the confirmation email, but there is still no refund on my card after 10 days.',
        files: [
          { id: TICKET_MINE.fileId, name: TICKET_MINE.file, mime: 'application/pdf', size: 2048 },
        ],
      },
      {
        id: '0192c3f0-1a2b-7c3d-8e4f-000000000002',
        by: { kind: 'staff', name: 'Lina' },
        at: at('2026-11-10T14:10:00Z'),
        text: 'Hi Mona, the refund was issued on the 4th. Card refunds take 3 to 5 business days. Can you check again and tell us if it has arrived?',
      },
    ],
  },
  {
    ...base,
    reference: TICKET_WAITING_US.reference,
    subject: TICKET_WAITING_US.subject,
    status: 'waiting_us',
    opener: MONA,
    updatedAt: new Date(now.getTime() - 26 * 3_600_000),
  },
  {
    ...base,
    reference: TICKET_PRIVATE.reference,
    subject: TICKET_PRIVATE.subject,
    status: 'open',
    private: true,
    opener: MONA,
    updatedAt: new Date(now.getTime() - 3 * 86_400_000),
  },
  {
    ...base,
    reference: TICKET_SOLVED.reference,
    subject: TICKET_SOLVED.subject,
    status: 'solved',
    opener: MONA,
    updatedAt: new Date(now.getTime() - 10 * 86_400_000),
  },
  {
    ...base,
    reference: TICKET_COWORKER.reference,
    subject: TICKET_COWORKER.subject,
    status: 'waiting_us',
    opener: OMAR,
    createdAt: at('2026-11-22T09:14:00Z'),
    updatedAt: new Date(now.getTime() - 20 * 60_000),
    messages: [
      {
        id: '0192c3f0-1a2b-7c3d-8e4f-000000000010',
        by: { kind: 'contact', ...OMAR },
        at: at('2026-11-22T09:14:00Z'),
        text: 'We plan to order 400 units a month from January. Is there a volume discount?',
      },
      {
        id: '0192c3f0-1a2b-7c3d-8e4f-000000000011',
        by: { kind: 'staff', name: 'Lina' },
        at: at('2026-11-22T11:02:00Z'),
        text: 'Yes, from 300 units a month. Which delivery terms do you need?',
      },
      {
        id: '0192c3f0-1a2b-7c3d-8e4f-000000000012',
        by: { kind: 'brand' },
        at: at('2026-11-22T11:05:00Z'),
        text: 'Your order #2041 was shipped on 21 December.',
        recordsForContact: OMAR.contactId,
      },
    ],
  },
  {
    ...base,
    reference: TICKET_COWORKER_PRIVATE.reference,
    subject: TICKET_COWORKER_PRIVATE.subject,
    status: 'open',
    private: true,
    opener: OMAR,
    updatedAt: new Date(now.getTime() - 5 * 86_400_000),
  },
  {
    ...base,
    reference: TICKET_STRANGER.reference,
    subject: TICKET_STRANGER.subject,
    accountId: 'account-other',
    status: 'open',
    opener: { contactId: 'contact-stranger', name: 'Xavier' },
    updatedAt: new Date(now.getTime() - 86_400_000),
  },
];

/**
 * The writes (M21-04) change tickets, and the server is shared by both language
 * projects, so each language has its own customer, company and tickets.
 */
export const writerFor = (locale: 'en' | 'ar'): string => `writer-${locale}@acme.example`;
/** A manager of the writers' company, under "managers" (M21-05). */
export const leadFor = (locale: 'en' | 'ar'): string => `lead-${locale}@acme.example`;
export const writerContact = (locale: 'en' | 'ar') => `contact-writer-${locale}`;
export const writerAccount = (locale: 'en' | 'ar') => `account-writers-${locale}`;
export const writerTickets = (locale: 'en' | 'ar') => {
  const prefix = locale === 'en' ? 'HD-30' : 'HD-40';
  return {
    open: { reference: `${prefix}01`, subject: `Parcel arrived damaged (${locale})` },
    closed: { reference: `${prefix}02`, subject: `Old warranty question (${locale})` },
    coworker: { reference: `${prefix}03`, subject: `Pallet delivery slot (${locale})` },
    /** A coworker's ticket only the manager's test answers. */
    team: { reference: `${prefix}04`, subject: `Forklift service visit (${locale})` },
  };
};

export const portalWriterTickets = (now: Date): MemoryTicket[] =>
  (['en', 'ar'] as const).flatMap((locale) => {
    const tickets = writerTickets(locale);
    const mine = { contactId: writerContact(locale), name: 'Nora' };
    const own = { ...base, accountId: writerAccount(locale) };
    return [
      {
        ...own,
        ...tickets.open,
        status: 'waiting_you' as const,
        opener: mine,
        messages: [],
        updatedAt: new Date(now.getTime() - 3_600_000),
      },
      {
        ...own,
        ...tickets.closed,
        status: 'solved' as const,
        opener: mine,
        messages: [],
        updatedAt: new Date(now.getTime() - 30 * 86_400_000),
      },
      {
        ...own,
        ...tickets.coworker,
        status: 'waiting_us' as const,
        opener: OMAR,
        messages: [],
        updatedAt: new Date(now.getTime() - 7_200_000),
      },
      {
        ...own,
        ...tickets.team,
        status: 'waiting_you' as const,
        opener: OMAR,
        messages: [],
        updatedAt: new Date(now.getTime() - 10_800_000),
      },
    ];
  });

/**
 * The accessibility run's customer (M21-10, `portal-a11y.spec.ts`), one per
 * language. What other people typed (subjects, messages, names, the company) is
 * in the other script from the page's language, so every page mixes directions.
 * Nothing changes these tickets.
 */
export const a11yWorld = (locale: 'en' | 'ar') => {
  const prefix = locale === 'en' ? 'HD-50' : 'HD-60';
  const foreign =
    locale === 'en'
      ? {
          company: 'شركة النور للتجارة',
          coworker: 'عمر صالح',
          agent: 'لينا',
          waiting: 'لم يصل المبلغ بعد 10 أيام (الطلب 8841)!',
          own: 'فاتورة الطلب 8790؟',
          coworkers: 'خصم الطلبات الكبيرة (الربع الأول).',
          solved: 'مطالبة ضمان: المضخة رقم 2!',
          closed: 'سؤال قديم عن التوصيل؟',
          rated: 'موعد تسليم المنصات.',
          message: 'أرجعت الطلب 8841 يوم 2 ولم يصلني المبلغ بعد. هل من جديد؟',
        }
      : {
          company: 'Acme Trading',
          coworker: 'Omar Saleh',
          agent: 'Lina',
          waiting: 'Refund not received after 10 days (order 8841)!',
          own: 'Invoice for order 8790?',
          coworkers: 'Bulk order discount (first quarter).',
          solved: 'Warranty claim: pump #2!',
          closed: 'Old question about delivery?',
          rated: 'Pallet delivery slot.',
          message: 'I returned order 8841 on the 2nd and have no refund yet. Any news?',
        };
  return {
    email: `maximilian.a11y-${locale}@northern-logistics.example`,
    contactId: `contact-a11y-${locale}`,
    accountId: `account-a11y-${locale}`,
    ...foreign,
    file: 'scan-of-the-signed-return-label-for-order-8841-front-and-back.pdf',
    waitingRef: `${prefix}01`,
    ownRef: `${prefix}02`,
    coworkersRef: `${prefix}03`,
    solvedRef: `${prefix}04`,
    closedRef: `${prefix}05`,
    ratedRef: `${prefix}06`,
  };
};

export const portalA11yTickets = (now: Date): MemoryTicket[] =>
  (['en', 'ar'] as const).flatMap((locale) => {
    const world = a11yWorld(locale);
    const mine = { contactId: world.contactId, name: 'Max' };
    const coworker = { contactId: 'contact-omar', name: world.coworker };
    const own = { ...base, accountId: world.accountId };
    const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
    const solved = { ...own, status: 'solved' as const, opener: mine, messages: [] };
    const thread = (by: typeof mine, suffix: string) => [
      {
        id: `0192c3f0-1a2b-7c3d-8e4f-0000000${locale === 'en' ? '5' : '6'}${suffix}1`,
        by: { kind: 'contact' as const, ...by },
        at: at('2026-11-10T11:48:00Z'),
        text: world.message,
        files: [
          {
            id: `0192c3f0-1a2b-7c3d-8e4f-0000000000${locale === 'en' ? 'a5' : 'a6'}`,
            name: world.file,
            mime: 'application/pdf',
            size: 2048,
          },
        ],
      },
      {
        id: `0192c3f0-1a2b-7c3d-8e4f-0000000${locale === 'en' ? '5' : '6'}${suffix}2`,
        by: { kind: 'staff' as const, name: world.agent },
        at: at('2026-11-10T14:10:00Z'),
        text: world.message,
      },
    ];
    return [
      {
        ...own,
        reference: world.waitingRef,
        subject: world.waiting,
        status: 'waiting_you' as const,
        opener: mine,
        messages: thread(mine, '0000'),
        updatedAt: ago(0.1),
      },
      {
        ...own,
        reference: world.ownRef,
        subject: world.own,
        status: 'waiting_us' as const,
        private: true,
        opener: mine,
        updatedAt: ago(1),
      },
      {
        ...own,
        reference: world.coworkersRef,
        subject: world.coworkers,
        status: 'waiting_us' as const,
        opener: coworker,
        messages: thread(coworker, '0001'),
        updatedAt: ago(2),
      },
      { ...solved, reference: world.solvedRef, subject: world.solved, updatedAt: ago(1) },
      { ...solved, reference: world.closedRef, subject: world.closed, updatedAt: ago(30) },
      { ...solved, reference: world.ratedRef, subject: world.rated, rated: 4, updatedAt: ago(1) },
    ];
  });
