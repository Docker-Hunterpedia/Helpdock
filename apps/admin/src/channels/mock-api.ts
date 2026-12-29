import type {
  ContentPolicy,
  ImapTestRequest,
  ImapTestResult,
  InboundParseSecret,
  InboundParseSettings,
  Mailbox,
  MailboxCreateRequest,
  MailboxList,
  MailboxUpdateRequest,
  WebFormField,
  WebFormSettings,
  WebFormSettingsUpdate,
  WidgetAccessUpdate,
  WidgetAppearance,
  WidgetConversationSettings,
  WidgetSettings,
  WidgetSignedIdentity,
  WidgetSigningSecret,
} from '@helpdock/schemas';
import { DEFAULT_CONTENT_POLICY, WIDGET_SETTINGS_DEFAULTS } from '@helpdock/schemas';
import { MOCK_DEPARTMENTS } from '../staff/mock-api.js';
import { type ChannelsApi, ChannelsError } from './api.js';

/**
 * The fixture behind Channels › Mailboxes in the unit tests and the mock
 * Playwright projects: the four mailboxes of the `Admin · email channel`
 * artboard, one in each health state, and a "Test IMAP" that answers the way a
 * server would.
 *
 * | Typed | Test IMAP answers |
 * |---|---|
 * | password `wrong` | the server refused the sign-in |
 * | a host containing `unreachable` | no answer within 15 s |
 * | a folder other than `INBOX` | the folder does not exist |
 * | anything else | connected, 1,284 messages, 3 unread |
 */

const [SUPPORT, BILLING, ONBOARDING] = MOCK_DEPARTMENTS;
const ADMIN_NAME = 'Lina Haddad';

const minutesAgo = (now: number, minutes: number): string =>
  new Date(now - minutes * 60_000).toISOString();

/** A 1×1 teal pixel: what the proxy hands back in the fixture. */
export const MOCK_REMOTE_IMAGE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEBgIApD5fRAAAAABJRU5ErkJggg==';

const departmentName = (id: string): string =>
  MOCK_DEPARTMENTS.find((department) => department.id === id)?.name ?? 'Support';

const imap = (
  host: string,
  overrides: Partial<NonNullable<Mailbox['imap']>> = {},
): NonNullable<Mailbox['imap']> => ({
  host,
  port: 993,
  security: 'tls',
  username: 'support@helpdock.io',
  folder: 'INBOX',
  pollIntervalSeconds: 60,
  passwordSet: true,
  passwordUpdatedAt: '2026-09-14T09:00:00.000Z',
  passwordUpdatedByName: ADMIN_NAME,
  ...overrides,
});

/** The api sends a stored password only to the server it was saved for (#399). */
const sameServer = (
  saved: NonNullable<Mailbox['imap']>,
  next: { host: string; port: number; security: string; username: string },
): boolean =>
  saved.host.toLowerCase() === next.host.toLowerCase() &&
  saved.port === next.port &&
  saved.security === next.security &&
  saved.username === next.username;

const health = (overrides: Partial<Mailbox['health']>): Mailbox['health'] => ({
  state: 'healthy',
  lastPolledAt: null,
  lastSuccessAt: null,
  lastReceivedAt: null,
  lastError: null,
  lastErrorKind: null,
  lastErrorAt: null,
  ...overrides,
});

const seed = (now: number): Mailbox[] => [
  {
    id: '0192c3f0-1a2b-7c3d-8e4f-0000000000e1',
    address: 'billing@helpdock.io',
    displayName: 'Helpdock Billing',
    departmentId: BILLING?.id ?? '',
    departmentName: 'Billing',
    method: 'imap',
    imap: imap('imap.fastmail.com', { username: 'billing@helpdock.io' }),
    inboundProvider: null,
    remoteImages: 'block',
    authFailureIsSpam: true,
    automatedAllowlist: ['alerts@statuspage.io'],
    health: health({
      state: 'failing',
      lastPolledAt: minutesAgo(now, 1),
      lastSuccessAt: minutesAgo(now, 90),
      lastError: 'A1 NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)',
      lastErrorKind: 'auth',
      lastErrorAt: minutesAgo(now, 30),
    }),
    createdAt: '2026-09-01T09:00:00.000Z',
  },
  {
    id: '0192c3f0-1a2b-7c3d-8e4f-0000000000e2',
    address: 'hello@helpdock.io',
    displayName: 'Helpdock',
    departmentId: ONBOARDING?.id ?? '',
    departmentName: 'Onboarding',
    method: 'inbound_parse',
    imap: null,
    inboundProvider: 'postmark',
    remoteImages: 'proxy',
    authFailureIsSpam: false,
    automatedAllowlist: [],
    health: health({ lastSuccessAt: minutesAgo(now, 3), lastReceivedAt: minutesAgo(now, 3) }),
    createdAt: '2026-09-01T09:00:00.000Z',
  },
  {
    id: '0192c3f0-1a2b-7c3d-8e4f-0000000000e3',
    address: 'returns@helpdock.io',
    displayName: 'Helpdock Returns',
    departmentId: SUPPORT?.id ?? '',
    departmentName: 'Support',
    method: 'imap',
    imap: imap('mail.helpdock.io', { username: 'returns@helpdock.io' }),
    inboundProvider: null,
    remoteImages: 'block',
    authFailureIsSpam: false,
    automatedAllowlist: [],
    health: health({
      state: 'behind',
      lastPolledAt: minutesAgo(now, 6),
      lastSuccessAt: minutesAgo(now, 6),
    }),
    createdAt: '2026-09-01T09:00:00.000Z',
  },
  {
    id: '0192c3f0-1a2b-7c3d-8e4f-0000000000e4',
    address: 'support@helpdock.io',
    displayName: 'Helpdock Support',
    departmentId: SUPPORT?.id ?? '',
    departmentName: 'Support',
    method: 'imap',
    imap: imap('imap.fastmail.com'),
    inboundProvider: null,
    remoteImages: 'block',
    authFailureIsSpam: false,
    automatedAllowlist: [],
    health: health({ lastPolledAt: minutesAgo(now, 0.2), lastSuccessAt: minutesAgo(now, 0.2) }),
    createdAt: '2026-09-01T09:00:00.000Z',
  },
];

let nextId = 100;

const builtin = (
  field: 'name' | 'email' | 'subject' | 'message',
  type: WebFormField['type'],
  locked: boolean,
): WebFormField => ({
  field,
  kind: 'builtin',
  label: '',
  labelAr: null,
  type,
  shown: true,
  required: locked,
  locked,
});

const custom = (
  key: string,
  label: string,
  labelAr: string,
  type: WebFormField['type'],
  shown: boolean,
  required = false,
): WebFormField => ({
  field: `custom:${key}`,
  kind: 'custom',
  label,
  labelAr,
  type,
  shown,
  required,
  locked: false,
});

/** The `AdminWebForm` artboard: four built-in fields, four custom ones, two of them shown. */
export const MOCK_WEB_FORM: WebFormSettings = {
  enabled: true,
  publicUrl: 'https://help.helpdock.io/contact',
  departmentId: null,
  captcha: { enabled: true, ready: true, provider: 'turnstile' },
  thankYou: {
    en: 'Thanks, we have your message. Your reference is {{ticket.number}}; we reply by email, usually within a day.',
    ar: 'شكراً، وصلتنا رسالتك. رقم طلبك {{ticket.number}}، وسنرد عليك بالبريد الإلكتروني خلال يوم عادةً.',
  },
  fields: [
    builtin('name', 'name', false),
    builtin('email', 'email', true),
    builtin('subject', 'subject', false),
    builtin('message', 'long_text', true),
    custom('order_number', 'Order number', 'رقم الطلب', 'text', true),
    custom('product', 'Product', 'المنتج', 'select', true, true),
    custom('plan', 'Plan', 'الخطة', 'select', false),
    custom('country', 'Country', 'الدولة', 'select', false),
  ],
  updatedAt: '2026-09-20T09:00:00.000Z',
};

export class MockChannelsApi implements ChannelsApi {
  readonly #now: () => number;
  #mailboxes: Mailbox[];
  #settings: InboundParseSettings;
  #passwords = new Map<string, string>();
  #widget: WidgetSettings;
  #webForm: WebFormSettings = MOCK_WEB_FORM;

  constructor(now: () => number = Date.now) {
    this.#now = now;
    this.#widget = {
      brandId: '0192c3f0-1a2b-7c3d-8e4f-0000000000b1',
      appearance: { ...WIDGET_SETTINGS_DEFAULTS.appearance },
      conversation: {
        ...WIDGET_SETTINGS_DEFAULTS.conversation,
        prechatEnabled: true,
        prechatFields: [
          { kind: 'name', required: true },
          { kind: 'email', required: true },
          { kind: 'custom', key: 'order_number', required: false },
        ],
        transcriptEnabled: true,
      },
      contentPolicy: DEFAULT_CONTENT_POLICY,
      access: {
        allowedOrigins: ['https://www.helpdock.com', 'https://shop.helpdock.sa'],
        captchaEnabled: false,
        // A brand that never chose one starts on the built-in check (D-51).
        captchaProvider: 'pow',
        captchaSiteKey: '',
        captchaDifficulty: 'low',
        captchaSecret: null,
      },
      signedIdentity: {
        enabled: false,
        seesAllChannels: false,
        secret: { setAt: '2026-09-14T09:00:00.000Z', setBy: 'Lina Haddad' },
        signingSite: 'shop.helpdock.sa/store',
      },
      updatedAt: '2026-09-14T09:00:00.000Z',
    };
    this.#mailboxes = seed(now());
    this.#settings = {
      secretSet: true,
      secretUpdatedAt: '2026-09-10T09:00:00.000Z',
      lastRequest: { provider: 'postmark', at: minutesAgo(now(), 3), outcome: 'accepted' },
    };
  }

  async mailboxes(): Promise<MailboxList> {
    await Promise.resolve();
    return {
      mailboxes: [...this.#mailboxes].sort((a, b) => a.address.localeCompare(b.address)),
    };
  }

  async mailbox(_brandId: string, mailboxId: string): Promise<Mailbox> {
    await Promise.resolve();
    const found = this.#mailboxes.find((mailbox) => mailbox.id === mailboxId);
    if (found === undefined) {
      throw new Error('No such mailbox');
    }

    return found;
  }

  async createMailbox(_brandId: string, request: MailboxCreateRequest): Promise<Mailbox> {
    await Promise.resolve();
    this.#refuseTaken(request.address, null);
    nextId += 1;
    const id = `0192c3f0-1a2b-7c3d-8e4f-${String(nextId).padStart(12, '0')}`;
    const mailbox = this.#build(id, request, null);
    if (request.method === 'imap') {
      this.#passwords.set(id, request.imap.password);
    }
    this.#mailboxes.push(mailbox);

    return mailbox;
  }

  async updateMailbox(
    _brandId: string,
    mailboxId: string,
    request: MailboxUpdateRequest,
  ): Promise<Mailbox> {
    await Promise.resolve();
    const current = await this.mailbox('', mailboxId);
    this.#refuseTaken(request.address, mailboxId);
    if (
      request.method === 'imap' &&
      request.imap.password === undefined &&
      (current.imap === null || !sameServer(current.imap, request.imap))
    ) {
      throw new ChannelsError('password-required');
    }
    if (request.method === 'imap' && request.imap.password !== undefined) {
      this.#passwords.set(mailboxId, request.imap.password);
    }

    const updated = this.#build(mailboxId, request, current);
    this.#mailboxes = this.#mailboxes.map((mailbox) =>
      mailbox.id === mailboxId ? updated : mailbox,
    );

    return updated;
  }

  async deleteMailbox(_brandId: string, mailboxId: string): Promise<void> {
    await Promise.resolve();
    this.#mailboxes = this.#mailboxes.filter((mailbox) => mailbox.id !== mailboxId);
  }

  async testImap(_brandId: string, request: ImapTestRequest): Promise<ImapTestResult> {
    await Promise.resolve();
    const saved =
      request.mailboxId === undefined
        ? undefined
        : (await this.mailbox('', request.mailboxId)).imap;
    const storedPassword =
      request.mailboxId === undefined || (saved != null && !sameServer(saved, request))
        ? undefined
        : (this.#passwords.get(request.mailboxId) ?? 'stored');
    const password = request.password ?? storedPassword;
    if (password === undefined) {
      throw new ChannelsError('password-required');
    }
    const base = { host: request.host, port: request.port };

    if (request.host.includes('unreachable')) {
      return { ok: false, kind: 'timeout', ...base, serverResponse: null };
    }
    if (password === 'wrong') {
      return {
        ok: false,
        kind: 'auth',
        ...base,
        serverResponse: 'A1 NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)',
      };
    }
    if (request.folder !== 'INBOX') {
      return { ok: false, kind: 'folder', ...base, serverResponse: 'NO Mailbox does not exist' };
    }

    return { ok: true, ...base, folder: request.folder, messages: 1284, unseen: 3 };
  }

  async inboundParse(): Promise<InboundParseSettings> {
    await Promise.resolve();
    return this.#settings;
  }

  async replaceInboundSecret(): Promise<InboundParseSecret> {
    await Promise.resolve();
    this.#settings = {
      ...this.#settings,
      secretSet: true,
      secretUpdatedAt: new Date(this.#now()).toISOString(),
    };

    return { secret: 'hd_inbound_Qm9vdHN0cmFwLXNlY3JldC1zaG93bi1vbmNl' };
  }

  async remoteImage(): Promise<string> {
    await Promise.resolve();
    return MOCK_REMOTE_IMAGE;
  }

  async widgetSettings(): Promise<WidgetSettings> {
    await Promise.resolve();
    return this.#widget;
  }

  saveWidgetAppearance(_brandId: string, request: WidgetAppearance): Promise<WidgetSettings> {
    return this.#saveWidget({ appearance: { ...request, accent: request.accent.toUpperCase() } });
  }

  saveWidgetConversation(
    _brandId: string,
    request: WidgetConversationSettings,
  ): Promise<WidgetSettings> {
    return this.#saveWidget({ conversation: request });
  }

  saveWidgetContentPolicy(_brandId: string, request: ContentPolicy): Promise<WidgetSettings> {
    return this.#saveWidget({ contentPolicy: request });
  }

  saveWidgetAccess(_brandId: string, request: WidgetAccessUpdate): Promise<WidgetSettings> {
    const { captchaSecret, ...access } = request;
    const stamp =
      captchaSecret === undefined || captchaSecret === ''
        ? (this.#widget.access?.captchaSecret ?? null)
        : { setAt: new Date(this.#now()).toISOString(), setBy: 'Lina Haddad' };
    return this.#saveWidget({ access: { ...access, captchaSecret: stamp } });
  }

  saveWidgetSignedIdentity(
    _brandId: string,
    request: WidgetSignedIdentity,
  ): Promise<WidgetSettings> {
    return this.#saveWidget({
      signedIdentity: {
        ...request,
        secret: this.#widget.signedIdentity?.secret ?? null,
        signingSite: this.#widget.signedIdentity?.signingSite ?? null,
      },
    });
  }

  async replaceWidgetSigningSecret(): Promise<WidgetSigningSecret> {
    const stamp = { setAt: new Date(this.#now()).toISOString(), setBy: 'Lina Haddad' };
    await this.#saveWidget({
      signedIdentity: {
        enabled: this.#widget.signedIdentity?.enabled ?? false,
        seesAllChannels: this.#widget.signedIdentity?.seesAllChannels ?? false,
        secret: stamp,
        signingSite: null,
      },
    });
    return { secret: 'hdws_mock-signing-secret-shown-once', stamp };
  }

  async #saveWidget(patch: Partial<WidgetSettings>): Promise<WidgetSettings> {
    await Promise.resolve();
    this.#widget = { ...this.#widget, ...patch, updatedAt: new Date(this.#now()).toISOString() };
    return this.#widget;
  }

  // ------------------------------------------------------------------

  async webForm(): Promise<WebFormSettings> {
    await Promise.resolve();
    return this.#webForm;
  }

  /** As the api does: the list in the order sent, and the locked two always on. */
  async saveWebForm(_brandId: string, request: WebFormSettingsUpdate): Promise<WebFormSettings> {
    await Promise.resolve();
    const byField = new Map(this.#webForm.fields.map((field) => [field.field, field]));
    const fields = request.fields.flatMap((entry) => {
      const field = byField.get(entry.field);
      if (field === undefined) {
        return [];
      }
      const shown = field.locked || entry.shown;
      return [{ ...field, shown, required: field.locked || (shown && entry.required) }];
    });
    this.#webForm = {
      ...this.#webForm,
      enabled: request.enabled,
      departmentId: request.departmentId,
      captcha: { ...this.#webForm.captcha, enabled: request.captchaEnabled },
      thankYou: request.thankYou,
      fields,
      updatedAt: new Date(this.#now()).toISOString(),
    };
    return this.#webForm;
  }

  #refuseTaken(address: string, except: string | null): void {
    const lowered = address.trim().toLowerCase();
    if (this.#mailboxes.some((mailbox) => mailbox.address === lowered && mailbox.id !== except)) {
      throw new ChannelsError('address-taken');
    }
  }

  #build(
    id: string,
    request: MailboxCreateRequest | MailboxUpdateRequest,
    current: Mailbox | null,
  ): Mailbox {
    const now = new Date(this.#now()).toISOString();

    return {
      id,
      address: request.address.trim().toLowerCase(),
      displayName: request.displayName,
      departmentId: request.departmentId,
      departmentName: departmentName(request.departmentId),
      method: request.method,
      imap:
        request.method === 'imap'
          ? {
              host: request.imap.host,
              port: request.imap.port,
              security: request.imap.security,
              username: request.imap.username,
              folder: request.imap.folder,
              pollIntervalSeconds: request.imap.pollIntervalSeconds,
              passwordSet: true,
              passwordUpdatedAt:
                request.imap.password === undefined
                  ? (current?.imap?.passwordUpdatedAt ?? now)
                  : now,
              passwordUpdatedByName: ADMIN_NAME,
            }
          : null,
      inboundProvider: current?.inboundProvider ?? null,
      remoteImages: request.remoteImages,
      authFailureIsSpam: request.authFailureIsSpam,
      automatedAllowlist: [...new Set(request.automatedAllowlist)],
      health:
        current?.health ?? health({ state: request.method === 'imap' ? 'healthy' : 'waiting' }),
      createdAt: current?.createdAt ?? now,
    };
  }
}
