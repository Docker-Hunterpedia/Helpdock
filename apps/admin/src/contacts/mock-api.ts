import type { CustomerLocale } from '@helpdock/i18n';
import type {
  Account,
  AccountCreateRequest,
  AccountDetail,
  AccountList,
  AccountPortal,
  AccountPortalUpdate,
  AccountRole,
  AccountSearchQuery,
  AccountUpdateRequest,
  ContactCreateRequest,
  ContactDetail,
  ContactDuplicateReason,
  ContactDuplicateSuggestion,
  ContactIdentity,
  ContactIdentityInput,
  ContactIdentityKind,
  ContactList,
  ContactMergePreview,
  ContactMergeRequest,
  ContactMergeSummary,
  ContactNote,
  ContactNoteRequest,
  ContactPortalAccess,
  ContactPortalSession,
  ContactPortalSignOut,
  ContactSearchQuery,
  ContactStats,
  ContactSummary,
  ContactTimeline,
  ContactUpdateRequest,
  CustomFieldDef,
} from '@helpdock/schemas';
import {
  CONTACT_PAGE_SIZE,
  customerSees,
  customValuesSchema,
  mergeCustomValues,
  normaliseIdentity,
  type PortalVisibility,
  portalSeesBecause,
} from '@helpdock/schemas';
import { isMockEmpty } from '../auth/mock-empty.js';
import {
  MOCK_CONTACT_DANIEL,
  MOCK_CONTACT_MESSENGER_USER,
  MOCK_CONTACT_SARA,
} from '../meta/mock-conversations.js';
import { MockTicketingApi } from '../ticketing/mock-api.js';
import { renamedValue } from '../ticketing/mock-contact-fields.js';
import { ContactError, type ContactsApi } from './api.js';
import { type MockContactFields, matchedFieldOf, seededValues } from './mock-fields.js';

/**
 * The fixture the contact screens run against until an install is in front of
 * them, and the one the browser suite drives.
 *
 * It is deliberately the whole of `ContactsApi` including the refusals, so the
 * screens exercise the same states the real service produces: a verified
 * address beside an unverified one, an anonymous visitor with nothing but a
 * visitor id, an open duplicate suggestion, an erased contact, and the two
 * answers an identifier can get wrong.
 *
 * The rows are the ones on the `Admin/Contacts` and `Admin/Contact` artboards,
 * so a screenshot of the fixture and the drawing are the same picture.
 */

export const MOCK_BRAND = '0192c3f0-1a2b-7c3d-8e4f-000000000001';

const ACME = '0192c3f0-1a2b-7c3d-8e4f-0000000000a1';
const NORDWIND = '0192c3f0-1a2b-7c3d-8e4f-0000000000a2';

export const MOCK_CONTACT_MONA = '0192c3f0-1a2b-7c3d-8e4f-0000000000c1';
export const MOCK_CONTACT_GMAIL = '0192c3f0-1a2b-7c3d-8e4f-0000000000c2';
export const MOCK_CONTACT_ARABIC = '0192c3f0-1a2b-7c3d-8e4f-0000000000c3';
export const MOCK_CONTACT_ACCOUNT = '0192c3f0-1a2b-7c3d-8e4f-0000000000c4';
export const MOCK_CONTACT_VISITOR = '0192c3f0-1a2b-7c3d-8e4f-0000000000c5';

export { MOCK_CONTACT_DANIEL, MOCK_CONTACT_MESSENGER_USER, MOCK_CONTACT_SARA };

export const MOCK_DUPLICATE = '0192c3f0-1a2b-7c3d-8e4f-0000000000d1';

/** The address the "already taken" refusal is demonstrated with. */
export const MOCK_TAKEN_EMAIL = 'mona@example.com';

const iso = (daysAgo: number): string =>
  new Date(Date.UTC(2026, 8, 19, 9, 0, 0) - daysAgo * 24 * 60 * 60 * 1000).toISOString();

interface MockContact {
  id: string;
  name: string;
  accountId: string | null;
  locale: CustomerLocale | null;
  timezone: string | null;
  externalId: string | null;
  custom: Record<string, unknown>;
  identities: ContactIdentity[];
  notes: ContactNote[];
  stats: ContactStats;
  anonymised: boolean;
  /** M1-13: set while this contact is merged into another. */
  mergedIntoId?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A merge the fixture can take back, holding exactly what it moved. */
interface MockMerge {
  readonly summary: ContactMergeSummary;
  readonly survivorId: string;
  readonly mergedId: string;
  readonly identityIds: readonly string[];
  readonly noteIds: readonly string[];
  readonly stats: ContactStats;
  readonly suggestion: MockDuplicate | undefined;
  undone: boolean;
}

interface MockDuplicate {
  id: string;
  contactId: string;
  otherContactId: string;
  reason: ContactDuplicateReason;
  createdAt: string;
}

/** The merge undo window of DOMAIN-RULES §4.4. */
const MERGE_UNDO_MS = 24 * 60 * 60 * 1000;

const stats = (overrides: Partial<ContactStats> = {}): ContactStats => ({
  openTickets: 0,
  totalTickets: 0,
  csat: null,
  averageFirstReplySeconds: null,
  lastTicketAt: null,
  ...overrides,
});

const identity = (
  id: string,
  kind: ContactIdentityKind,
  value: string,
  verified = false,
  source: ContactIdentity['source'] = verified ? 'email.inbound' : 'agent',
): ContactIdentity => ({
  id,
  kind,
  value,
  verified,
  verifiedAt: verified ? iso(30) : null,
  source,
});

const seedAccounts = (): Account[] => [
  {
    id: ACME,
    name: 'Acme GmbH',
    domain: 'acme.example',
    custom: {},
    contactCount: 2,
    createdAt: iso(120),
  },
  {
    id: NORDWIND,
    name: 'Nordwind AG',
    domain: null,
    custom: {},
    contactCount: 0,
    createdAt: iso(60),
  },
];

const seedContacts = (): MockContact[] => [
  {
    id: MOCK_CONTACT_MONA,
    name: 'Mona Khalil',
    accountId: ACME,
    locale: 'en',
    timezone: 'Europe/Berlin',
    externalId: 'CUST-10492',
    custom: { plan: 'Business', tag: 'vip' },
    identities: [
      identity('0192c3f0-1a2b-7c3d-8e4f-0000000000e1', 'email', MOCK_TAKEN_EMAIL, true),
      identity('0192c3f0-1a2b-7c3d-8e4f-0000000000e2', 'phone', '+49301234567'),
      identity(
        '0192c3f0-1a2b-7c3d-8e4f-0000000000e3',
        'visitor',
        '0192c3f0-1a2b-7c3d-8e4f-7f3a000000c2',
      ),
    ],
    notes: [
      {
        id: '0192c3f0-1a2b-7c3d-8e4f-0000000000f1',
        bodyText: 'Prefers a call before any billing change.',
        authorId: '0192c3f0-1a2b-7c3d-8e4f-00000000000a',
        authorName: 'Lina Haddad',
        createdAt: iso(4),
      },
    ],
    stats: stats({
      openTickets: 2,
      totalTickets: 6,
      csat: 92,
      averageFirstReplySeconds: 2_700,
      lastTicketAt: iso(1),
    }),
    anonymised: false,
    createdAt: iso(200),
    updatedAt: iso(1),
  },
  {
    id: MOCK_CONTACT_GMAIL,
    name: 'M. Khalil',
    accountId: null,
    locale: null,
    timezone: null,
    externalId: null,
    custom: {},
    identities: [identity('0192c3f0-1a2b-7c3d-8e4f-0000000000e4', 'email', 'mona.k@gmail.com')],
    notes: [],
    stats: stats({ totalTickets: 1 }),
    anonymised: false,
    createdAt: iso(8),
    updatedAt: iso(8),
  },
  {
    id: MOCK_CONTACT_ARABIC,
    name: 'سارة الحسن',
    accountId: null,
    locale: 'ar',
    timezone: 'Asia/Damascus',
    externalId: null,
    custom: {},
    identities: [
      identity('0192c3f0-1a2b-7c3d-8e4f-0000000000e5', 'phone', '+963931234567'),
      identity('0192c3f0-1a2b-7c3d-8e4f-0000000000e6', 'telegram', '884413201', true),
    ],
    notes: [],
    stats: stats({ openTickets: 1, totalTickets: 3, csat: 80 }),
    anonymised: false,
    createdAt: iso(40),
    updatedAt: iso(2),
  },
  {
    id: MOCK_CONTACT_ACCOUNT,
    name: 'Jonas Weber',
    accountId: ACME,
    locale: 'en',
    timezone: 'Europe/Berlin',
    externalId: 'CUST-10500',
    custom: { plan: 'Business' },
    identities: [
      identity('0192c3f0-1a2b-7c3d-8e4f-0000000000e7', 'email', 'jonas@acme.example', true),
    ],
    notes: [],
    stats: stats({ totalTickets: 4, csat: 100 }),
    anonymised: false,
    createdAt: iso(90),
    updatedAt: iso(6),
  },
  {
    id: MOCK_CONTACT_VISITOR,
    name: 'Visitor 7f3a…c2',
    accountId: null,
    locale: null,
    timezone: null,
    externalId: null,
    custom: {},
    identities: [
      identity(
        '0192c3f0-1a2b-7c3d-8e4f-0000000000e8',
        'visitor',
        '0192c3f0-1a2b-7c3d-8e4f-7f3a000000c3',
      ),
    ],
    notes: [],
    stats: stats(),
    anonymised: false,
    createdAt: iso(0),
    updatedAt: iso(0),
  },
  // M10-08: the customers of the three Meta tickets. Their identifiers are
  // the platforms' own ids, verified by the platform, and none has an email.
  {
    id: MOCK_CONTACT_DANIEL,
    name: 'Daniel Reyes',
    accountId: null,
    locale: 'en',
    timezone: null,
    externalId: null,
    custom: {},
    identities: [
      identity(
        '0192c3f0-1a2b-7c3d-8e4f-0000000000e9',
        'whatsapp',
        'US.13491208655302741918',
        true,
        'whatsapp.cloud',
      ),
      identity(
        '0192c3f0-1a2b-7c3d-8e4f-0000000000ea',
        'phone',
        '+447700900123',
        true,
        'whatsapp.cloud',
      ),
    ],
    notes: [],
    stats: stats({ openTickets: 1, totalTickets: 2 }),
    anonymised: false,
    createdAt: iso(3),
    updatedAt: iso(0),
  },
  {
    id: MOCK_CONTACT_MESSENGER_USER,
    name: 'Messenger user',
    accountId: null,
    locale: null,
    timezone: null,
    externalId: null,
    custom: {},
    identities: [
      identity(
        '0192c3f0-1a2b-7c3d-8e4f-0000000000eb',
        'messenger',
        '104857223916604:7120458839201457',
        true,
        'messenger.page',
      ),
    ],
    notes: [],
    stats: stats({ openTickets: 1, totalTickets: 1 }),
    anonymised: false,
    createdAt: iso(2),
    updatedAt: iso(2),
  },
  {
    id: MOCK_CONTACT_SARA,
    name: 'Sara M.',
    accountId: null,
    locale: 'en',
    timezone: null,
    externalId: null,
    custom: {},
    identities: [
      identity(
        '0192c3f0-1a2b-7c3d-8e4f-0000000000ec',
        'instagram',
        '17841405822304914:6829104477310925',
        true,
        'instagram.account',
      ),
    ],
    notes: [],
    stats: stats({ openTickets: 1, totalTickets: 1 }),
    anonymised: false,
    createdAt: iso(9),
    updatedAt: iso(9),
  },
];

const seedDuplicates = (): MockDuplicate[] => [
  {
    id: MOCK_DUPLICATE,
    contactId: MOCK_CONTACT_GMAIL,
    otherContactId: MOCK_CONTACT_MONA,
    reason: 'email',
    createdAt: iso(8),
  },
];

/**
 * The seeded contacts' names, for a fixture that has no `MockContactsApi` of
 * its own to ask: the ticket fixture embeds a ticket's contact the way the api
 * does (M1-15), and a test that builds one without the other still gets names.
 */
const SEED_CONTACT_NAMES: ReadonlyMap<string, string> = new Map(
  seedContacts().map((contact) => [contact.id, contact.name]),
);

export const seedContactName = (contactId: string): string | undefined =>
  SEED_CONTACT_NAMES.get(contactId);

/**
 * What the ticket fixture holds for one contact, which the timeline reads. The
 * contact fixture knows no tickets of its own, so the app wires the two
 * together and a test that does not gets the empty timeline.
 */
export type MockTicketHistory = (
  contactId: string,
) => Pick<ContactTimeline, 'items' | 'visibleCount' | 'hiddenCount'>;

const NO_TICKETS: MockTicketHistory = () => ({ items: [], visibleCount: 0, hiddenCount: 0 });

/** One portal browser of a mock contact, last used `hoursAgo` hours before the fixture was built. */
const portalSession = (id: string, family: string, hoursAgo: number): ContactPortalSession => ({
  id,
  userAgentFamily: family,
  lastSeenAt: new Date(Date.now() - hoursAgo * 60 * 60 * 1000).toISOString(),
  host: 'help.helpdock.example',
});

const seedPortalSessions = (): Map<string, ContactPortalSession[]> =>
  new Map([
    [
      MOCK_CONTACT_MONA,
      [
        portalSession('0192c3f0-1a2b-7c3d-8e4f-0000000000b1', 'Chrome on macOS', 2),
        portalSession('0192c3f0-1a2b-7c3d-8e4f-0000000000b2', 'Safari on iPhone', 120),
      ],
    ],
  ]);

export class MockContactsApi implements ContactsApi {
  readonly #history: MockTicketHistory;
  #portalVisibility = new Map<string, PortalVisibility>();
  #roles = new Map<string, AccountRole>();
  #portalSessions = seedPortalSessions();
  #accounts = seedAccounts();
  #contacts = seedContacts().map((contact) => {
    const values = seededValues()[contact.name];

    return values === undefined ? contact : { ...contact, custom: values };
  });
  #duplicates = seedDuplicates();
  #merges: MockMerge[] = [];
  #sequence = 0;

  readonly #fields: MockContactFields;

  constructor(
    history: MockTicketHistory = NO_TICKETS,
    fields: MockContactFields = new MockTicketingApi(),
  ) {
    this.#history = history;
    this.#fields = fields;
    fields.onOptionsRenamed?.((target, key, renames) => {
      if (target !== 'contact') {
        return;
      }
      for (const contact of this.#contacts) {
        if (contact.custom[key] !== undefined) {
          contact.custom = { ...contact.custom, [key]: renamedValue(contact.custom[key], renames) };
        }
      }
    });
  }

  async #contactFields(brandId: string): Promise<readonly CustomFieldDef[]> {
    return (await this.#fields.customFields(brandId, 'contact')).fields;
  }

  /** The name the api would embed in a ticket naming this contact, including one created here. */
  nameOf(contactId: string): string | undefined {
    return this.#contacts.find((row) => row.id === contactId)?.name;
  }

  async listContacts(brandId: string, query: ContactSearchQuery = {}): Promise<ContactList> {
    const fields = await this.#contactFields(brandId);
    const matched = new Map<string, ContactSummary['matchedField']>();
    const term = query.search?.trim().toLowerCase() ?? '';
    const matches = (isMockEmpty('contacts') ? [] : this.#live()).filter((contact) => {
      const shown =
        contact.name.toLowerCase().includes(term) ||
        contact.identities.some((row) => row.value.toLowerCase().includes(term));
      const found = term === '' || shown ? null : matchedFieldOf(fields, contact.custom, term);
      matched.set(contact.id, found);
      const searched =
        term === '' ||
        shown ||
        found !== null ||
        (contact.externalId?.toLowerCase().includes(term) ?? false);
      const mergeable = query.mergeable !== true || !contact.anonymised;
      const account = query.accountId === undefined || contact.accountId === query.accountId;
      const open = query.hasOpenTickets !== true || contact.stats.openTickets > 0;
      const duplicate =
        query.duplicates !== true ||
        this.#duplicates.some(
          (row) => row.contactId === contact.id || row.otherContactId === contact.id,
        );

      return searched && account && open && duplicate && mergeable;
    });

    const limit = query.limit ?? CONTACT_PAGE_SIZE;
    const start = query.cursor === undefined ? 0 : Number(query.cursor);
    const page = matches.slice(start, start + limit);

    return {
      contacts: page.map((contact) => ({
        ...this.#summary(contact),
        matchedField: matched.get(contact.id) ?? null,
      })),
      total: matches.length,
      nextCursor: start + limit < matches.length ? String(start + limit) : null,
      duplicateCount: this.#duplicates.filter((row) => this.#isLivePair(row)).length,
    };
  }

  async contact(_brandId: string, contactId: string): Promise<ContactDetail> {
    return this.#detail(this.#require(contactId));
  }

  async timeline(_brandId: string, contactId: string): Promise<ContactTimeline> {
    const contact = this.#require(contactId);

    return { ...this.#history(contactId), notes: contact.notes };
  }

  async createContact(brandId: string, request: ContactCreateRequest): Promise<ContactDetail> {
    const custom =
      request.custom === undefined
        ? {}
        : mergeCustomValues(
            {},
            customValuesSchema(await this.#contactFields(brandId)).parse(request.custom),
          );
    const identities = (request.identities ?? []).map((input) => this.#normalise(input));

    for (const candidate of identities) {
      this.#refuseIfTaken(candidate, null);
    }

    const contact: MockContact = {
      id: this.#nextId('c'),
      name: request.name,
      accountId: request.accountId ?? null,
      locale: request.locale ?? null,
      timezone: request.timezone ?? null,
      externalId: request.externalId ?? null,
      custom,
      identities: identities.map((value) =>
        identity(this.#nextId('e'), value.kind, value.value, false),
      ),
      notes: [],
      stats: stats(),
      anonymised: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.#contacts = [contact, ...this.#contacts];

    return this.#detail(contact);
  }

  async updateContact(
    brandId: string,
    contactId: string,
    request: ContactUpdateRequest,
  ): Promise<ContactDetail> {
    const contact = this.#writable(contactId);
    if (request.custom !== undefined) {
      const patch = customValuesSchema(await this.#contactFields(brandId), { partial: true }).parse(
        request.custom,
      );
      contact.custom = mergeCustomValues(contact.custom, patch);
    }

    if (request.name !== undefined) {
      contact.name = request.name;
    }
    if (request.accountId !== undefined) {
      contact.accountId = request.accountId ?? null;
    }
    if (request.locale !== undefined) {
      contact.locale = request.locale ?? null;
    }
    if (request.timezone !== undefined) {
      contact.timezone = request.timezone ?? null;
    }
    if (request.externalId !== undefined) {
      contact.externalId = request.externalId ?? null;
    }
    contact.updatedAt = new Date().toISOString();

    return this.#detail(contact);
  }

  async addIdentity(
    _brandId: string,
    contactId: string,
    request: ContactIdentityInput,
  ): Promise<ContactDetail> {
    const contact = this.#writable(contactId);
    const value = this.#normalise(request);
    this.#refuseIfTaken(value, contactId);

    contact.identities = [
      ...contact.identities,
      identity(this.#nextId('e'), value.kind, value.value, false),
    ];

    return this.#detail(contact);
  }

  async removeIdentity(
    _brandId: string,
    contactId: string,
    identityId: string,
  ): Promise<ContactDetail> {
    const contact = this.#writable(contactId);
    if (contact.identities.length <= 1) {
      throw new ContactError('last-identity');
    }

    contact.identities = contact.identities.filter((row) => row.id !== identityId);

    return this.#detail(contact);
  }

  async addNote(
    _brandId: string,
    contactId: string,
    request: ContactNoteRequest,
  ): Promise<ContactDetail> {
    const contact = this.#writable(contactId);
    contact.notes = [
      {
        id: this.#nextId('f'),
        bodyText: request.bodyText,
        authorId: '0192c3f0-1a2b-7c3d-8e4f-00000000000a',
        authorName: 'Lina Haddad',
        createdAt: new Date().toISOString(),
      },
      ...contact.notes,
    ];

    return this.#detail(contact);
  }

  async dismissDuplicate(
    _brandId: string,
    contactId: string,
    suggestionId: string,
  ): Promise<ContactDetail> {
    this.#duplicates = this.#duplicates.filter((row) => row.id !== suggestionId);

    return this.#detail(this.#require(contactId));
  }

  async anonymise(_brandId: string, contactId: string): Promise<ContactDetail> {
    const contact = this.#writable(contactId);

    contact.name = 'Erased contact';
    contact.accountId = null;
    contact.externalId = null;
    contact.locale = null;
    contact.timezone = null;
    contact.custom = {};
    contact.notes = [];
    contact.anonymised = true;
    contact.identities = contact.identities.map((row) => ({
      ...row,
      value: `erased:${row.kind}:${row.id.replaceAll('-', '').slice(0, 32)}`,
      verified: false,
      verifiedAt: null,
      source: 'erasure',
    }));

    return this.#detail(contact);
  }

  async mergePreview(
    _brandId: string,
    contactId: string,
    otherContactId: string,
  ): Promise<ContactMergePreview> {
    const contact = this.#writable(contactId);
    const other = this.#writable(otherContactId);
    if (contact.id === other.id) {
      throw new ContactError('merge-self');
    }

    const side = (row: MockContact) => ({
      id: row.id,
      name: row.name,
      accountName: this.#accounts.find((account) => account.id === row.accountId)?.name ?? null,
      ticketCount: row.stats.totalTickets,
    });

    return {
      contact: side(contact),
      other: side(other),
      identities: [contact, other].flatMap((row) =>
        row.identities.map((entry) => ({ ...entry, contactId: row.id })),
      ),
    };
  }

  async mergeContacts(
    _brandId: string,
    survivorId: string,
    request: ContactMergeRequest,
  ): Promise<ContactDetail> {
    if (survivorId === request.mergedContactId) {
      throw new ContactError('merge-self');
    }
    const survivor = this.#writable(survivorId);
    const merged = this.#writable(request.mergedContactId);
    const suggestion = this.#duplicates.find(
      (row) =>
        (row.contactId === survivor.id && row.otherContactId === merged.id) ||
        (row.contactId === merged.id && row.otherContactId === survivor.id),
    );
    const now = new Date();

    this.#merges = [
      {
        summary: {
          id: this.#nextId('b'),
          mergedContact: { id: merged.id, name: merged.name },
          actorName: 'Lina Haddad',
          createdAt: now.toISOString(),
          undoUntil: new Date(now.getTime() + MERGE_UNDO_MS).toISOString(),
        },
        survivorId: survivor.id,
        mergedId: merged.id,
        identityIds: merged.identities.map((row) => row.id),
        noteIds: merged.notes.map((row) => row.id),
        stats: survivor.stats,
        suggestion,
        undone: false,
      },
      ...this.#merges,
    ];

    // Verification is carried as it is: a merge is a judgement, not proof.
    survivor.identities = [...survivor.identities, ...merged.identities];
    survivor.notes = [...merged.notes, ...survivor.notes];
    survivor.stats = {
      ...survivor.stats,
      openTickets: survivor.stats.openTickets + merged.stats.openTickets,
      totalTickets: survivor.stats.totalTickets + merged.stats.totalTickets,
    };
    merged.identities = [];
    merged.notes = [];
    merged.mergedIntoId = survivor.id;
    this.#duplicates = this.#duplicates.filter((row) => row !== suggestion);

    return this.#detail(survivor);
  }

  async undoMerge(_brandId: string, survivorId: string, mergeId: string): Promise<ContactDetail> {
    const merge = this.#merges.find(
      (row) => row.summary.id === mergeId && row.survivorId === survivorId,
    );
    if (merge === undefined) {
      throw new Error(`No merge ${mergeId} into ${survivorId}`);
    }
    if (merge.undone) {
      throw new ContactError('merge-expired');
    }

    const survivor = this.#require(merge.survivorId);
    const merged = this.#require(merge.mergedId);
    merged.identities = survivor.identities.filter((row) => merge.identityIds.includes(row.id));
    merged.notes = survivor.notes.filter((row) => merge.noteIds.includes(row.id));
    survivor.identities = survivor.identities.filter((row) => !merge.identityIds.includes(row.id));
    survivor.notes = survivor.notes.filter((row) => !merge.noteIds.includes(row.id));
    survivor.stats = merge.stats;
    merged.mergedIntoId = null;
    if (merge.suggestion !== undefined) {
      this.#duplicates = [merge.suggestion, ...this.#duplicates];
    }
    merge.undone = true;

    return this.#detail(survivor);
  }

  // ------------------------------------------------------------------

  async listAccounts(_brandId: string, query: AccountSearchQuery = {}): Promise<AccountList> {
    const term = query.search?.trim().toLowerCase() ?? '';
    const matches = (isMockEmpty('contacts') ? [] : this.#accounts).filter(
      (account) =>
        term === '' ||
        account.name.toLowerCase().includes(term) ||
        (account.domain ?? '').toLowerCase().includes(term),
    );

    return {
      accounts: matches.map((account) => ({
        ...account,
        contactCount: this.#contacts.filter((contact) => contact.accountId === account.id).length,
      })),
      total: matches.length,
      nextCursor: null,
    };
  }

  async account(_brandId: string, accountId: string): Promise<AccountDetail> {
    const account = this.#requireAccount(accountId);
    const contacts = this.#contacts.filter((contact) => contact.accountId === accountId);

    return {
      account: { ...account, contactCount: contacts.length },
      contacts: contacts.map((contact) => this.#summary(contact)),
    };
  }

  async createAccount(_brandId: string, request: AccountCreateRequest): Promise<Account> {
    const domain = request.domain?.trim().toLowerCase() ?? '';
    if (domain !== '' && this.#accounts.some((row) => row.domain === domain)) {
      throw new ContactError('domain-taken');
    }

    const account: Account = {
      id: this.#nextId('a'),
      name: request.name,
      domain: domain === '' ? null : domain,
      custom: {},
      contactCount: 0,
      createdAt: new Date().toISOString(),
    };
    this.#accounts = [...this.#accounts, account];

    return account;
  }

  async updateAccount(
    _brandId: string,
    accountId: string,
    request: AccountUpdateRequest,
  ): Promise<Account> {
    const account = this.#requireAccount(accountId);

    if (request.name !== undefined) {
      account.name = request.name;
    }
    if (request.domain !== undefined) {
      const domain = request.domain?.trim().toLowerCase() ?? '';
      if (
        domain !== '' &&
        this.#accounts.some((row) => row.domain === domain && row.id !== accountId)
      ) {
        throw new ContactError('domain-taken');
      }
      account.domain = domain === '' ? null : domain;
    }

    return { ...account };
  }

  // ------------------------------------------------------------------

  #normalise(input: ContactIdentityInput): { kind: ContactIdentityKind; value: string } {
    // The same function the api runs, so the fixture cannot accept a spelling
    // the real service would refuse (`packages/schemas/src/contact.ts`).
    const result = normaliseIdentity(input.kind, input.value, { defaultCallingCode: '49' });
    if (!result.ok) {
      throw new ContactError('identity-invalid', result.problem);
    }

    return { kind: input.kind, value: result.value };
  }

  #refuseIfTaken(
    candidate: { kind: ContactIdentityKind; value: string },
    selfId: string | null,
  ): void {
    const taken = this.#contacts.some(
      (contact) =>
        contact.id !== selfId &&
        contact.identities.some(
          (row) => row.kind === candidate.kind && row.value === candidate.value,
        ),
    );

    if (taken) {
      throw new ContactError('identity-taken');
    }
  }

  /**
   * The api answers 404 for a row this brand cannot see, and the transport
   * turns that into `unavailable` rather than a contact refusal. A plain error
   * is the fixture's equivalent.
   */
  #require(contactId: string): MockContact {
    const contact = this.#contacts.find((row) => row.id === contactId);
    if (contact === undefined) {
      throw new Error(`No contact ${contactId} in this brand`);
    }

    return contact;
  }

  // ---------------------------------------------------------------- M21-06

  async accountPortal(_brandId: string, accountId: string): Promise<AccountPortal> {
    this.#requireAccount(accountId);

    return this.#accountPortal(accountId);
  }

  async saveAccountPortal(
    _brandId: string,
    accountId: string,
    request: AccountPortalUpdate,
  ): Promise<AccountPortal> {
    this.#requireAccount(accountId);
    const members = this.#contacts.filter((row) => row.accountId === accountId);
    if (!request.managerContactIds.every((id) => members.some((row) => row.id === id))) {
      throw new Error('A manager must be a contact of this account');
    }
    this.#portalVisibility.set(accountId, request.visibility);
    for (const member of members) {
      this.#roles.set(
        member.id,
        request.managerContactIds.includes(member.id) ? 'manager' : 'member',
      );
    }

    return this.#accountPortal(accountId);
  }

  async contactPortal(_brandId: string, contactId: string): Promise<ContactPortalAccess> {
    const contact = this.#require(contactId);
    const facts = {
      hasAccount: contact.accountId !== null,
      visibility:
        contact.accountId === null
          ? ('own' as const)
          : (this.#portalVisibility.get(contact.accountId) ?? 'own'),
      role: this.#roles.get(contactId) ?? 'member',
    };
    const sessions = this.#portalSessions.get(contactId) ?? [];

    return {
      signedIn: sessions.length > 0,
      signsInWith:
        sessions.length === 0
          ? null
          : (contact.identities.find((row) => row.kind === 'email')?.value ?? null),
      sees: customerSees(facts),
      seesBecause: portalSeesBecause(facts),
      sessions: sessions.map((session) => ({ ...session })),
    };
  }

  async signOutOfPortal(_brandId: string, contactId: string): Promise<ContactPortalSignOut> {
    this.#require(contactId);
    const ended = this.#portalSessions.get(contactId)?.length ?? 0;
    this.#portalSessions.delete(contactId);

    return { ended };
  }

  #accountPortal(accountId: string): AccountPortal {
    return {
      visibility: this.#portalVisibility.get(accountId) ?? 'own',
      members: this.#contacts
        .filter((row) => row.accountId === accountId && !row.anonymised)
        .map((row) => ({
          contactId: row.id,
          name: row.name,
          email:
            row.identities.find(
              (identityRow) => identityRow.kind === 'email' && identityRow.verified,
            )?.value ?? null,
          role: this.#roles.get(row.id) ?? 'member',
          lastSignInAt: this.#portalSessions.get(row.id)?.[0]?.lastSeenAt ?? null,
        })),
    };
  }

  #requireAccount(accountId: string): Account {
    const account = this.#accounts.find((row) => row.id === accountId);
    if (account === undefined) {
      throw new Error(`No account ${accountId} in this brand`);
    }

    return account;
  }

  #writable(contactId: string): MockContact {
    const contact = this.#require(contactId);
    if (contact.anonymised) {
      throw new ContactError('anonymised');
    }
    if ((contact.mergedIntoId ?? null) !== null) {
      throw new ContactError('merged');
    }

    return contact;
  }

  #summary(contact: MockContact) {
    const account = this.#accounts.find((row) => row.id === contact.accountId);
    const primary =
      contact.identities.find((row) => row.kind === 'email' && row.verified) ??
      contact.identities.find((row) => row.verified) ??
      contact.identities.find((row) => row.kind === 'email') ??
      contact.identities[0] ??
      null;

    return {
      id: contact.id,
      name: contact.name,
      account: account === undefined ? null : { id: account.id, name: account.name },
      primaryIdentity: primary,
      channels: (['email', 'phone', 'telegram', 'visitor', 'external'] as const).filter((kind) =>
        contact.identities.some((row) => row.kind === kind),
      ),
      stats: contact.stats,
      anonymised: contact.anonymised,
      createdAt: contact.createdAt,
      updatedAt: contact.updatedAt,
      // Only a search sets it.
      matchedField: null,
    };
  }

  #detail(contact: MockContact): ContactDetail {
    return {
      ...this.#summary(contact),
      locale: contact.locale,
      timezone: contact.timezone,
      externalId: contact.externalId,
      custom: contact.custom,
      identities: contact.identities,
      notes: contact.notes,
      duplicates: this.#duplicatesOf(contact),
      mergedIntoId: contact.mergedIntoId ?? null,
      merges: this.#merges
        .filter((row) => row.survivorId === contact.id && !row.undone)
        .map((row) => row.summary),
    };
  }

  /** Everybody not merged into somebody else. */
  #live(): MockContact[] {
    return this.#contacts.filter((contact) => (contact.mergedIntoId ?? null) === null);
  }

  #isLivePair(row: MockDuplicate): boolean {
    const live = new Set(this.#live().map((contact) => contact.id));

    return live.has(row.contactId) && live.has(row.otherContactId);
  }

  #duplicatesOf(contact: MockContact): ContactDuplicateSuggestion[] {
    return this.#duplicates
      .filter((row) => row.contactId === contact.id || row.otherContactId === contact.id)
      .filter((row) => this.#isLivePair(row))
      .map((row) => {
        const otherId = row.contactId === contact.id ? row.otherContactId : row.contactId;
        const other = this.#contacts.find((candidate) => candidate.id === otherId);
        const summary = other === undefined ? null : this.#summary(other);

        return {
          id: row.id,
          reason: row.reason,
          other: {
            id: otherId,
            name: other?.name ?? 'Unknown',
            primaryIdentity: summary?.primaryIdentity ?? null,
            accountName: summary?.account?.name ?? null,
          },
          sameAccount: other?.accountId !== null && other?.accountId === contact.accountId,
          createdAt: row.createdAt,
        };
      });
  }

  #nextId(marker: string): string {
    this.#sequence += 1;

    return `0192c3f0-1a2b-7c3d-8e4f-${marker}${String(this.#sequence).padStart(11, '0')}`;
  }
}
