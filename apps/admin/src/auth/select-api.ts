import type { AiApi } from '../ai/api.js';
import { HttpAiApi } from '../ai/http-api.js';
import { MockAiApi } from '../ai/mock-api.js';
import type { AssistApi } from '../assist/api.js';
import { HttpAssistApi } from '../assist/http-api.js';
import { MockAssistApi } from '../assist/mock-api.js';
import type { AutomationApi } from '../automation/api.js';
import { HttpAutomationApi } from '../automation/http-api.js';
import { MockAutomationApi } from '../automation/mock-api.js';
import type { ChannelsApi } from '../channels/api.js';
import { HttpChannelsApi } from '../channels/http-api.js';
import { MockChannelsApi } from '../channels/mock-api.js';
import type { ConnectionsApi } from '../connections/api.js';
import { HttpConnectionsApi } from '../connections/http-api.js';
import { MockConnectionsApi } from '../connections/mock-api.js';
import type { ContactsApi } from '../contacts/api.js';
import { HttpContactsApi } from '../contacts/http-api.js';
import { MockContactsApi } from '../contacts/mock-api.js';
import type { DevelopersApi } from '../developers/api.js';
import { HttpDevelopersApi } from '../developers/http-api.js';
import { MockDevelopersApi } from '../developers/mock-api.js';
import type { DomainsApi } from '../domains/api.js';
import { HttpDomainsApi } from '../domains/http-api.js';
import { MockDomainsApi } from '../domains/mock-api.js';
import type { EmailApi } from '../email/api.js';
import { HttpEmailApi } from '../email/http-api.js';
import { MockEmailApi } from '../email/mock-api.js';
import type { HelpCenterApi } from '../help-center/api.js';
import { HttpHelpCenterApi } from '../help-center/http-api.js';
import { MockHelpCenterApi } from '../help-center/mock-api.js';
import type { ImportsApi } from '../imports/api.js';
import { HttpImportsApi } from '../imports/http-api.js';
import { MockImportsApi } from '../imports/mock-api.js';
import { HttpKeyboardApi, type KeyboardApi, MockKeyboardApi } from '../keyboard/api.js';
import type { KnowledgeApi } from '../knowledge/api.js';
import { HttpKnowledgeApi } from '../knowledge/http-api.js';
import { MockKnowledgeApi } from '../knowledge/mock-api.js';
import { MockAttachmentUploader } from '../media/mock-uploader.js';
import type { AttachmentUploader } from '../media/upload.js';
import { HttpAttachmentUploader } from '../media/upload.js';
import type { MetaApi } from '../meta/api.js';
import { HttpMetaApi } from '../meta/http-api.js';
import { MockMetaApi } from '../meta/mock-api.js';
import type { NotificationsApi } from '../notifications/api.js';
import {
  type BrowserPush,
  MockBrowserPush,
  NavigatorBrowserPush,
} from '../notifications/browser-push.js';
import { HttpNotificationsApi } from '../notifications/http-api.js';
import { MockNotificationsApi } from '../notifications/mock-api.js';
import { HttpQuickSearchApi, MockQuickSearchApi, type QuickSearchApi } from '../palette/api.js';
import { HttpReportsApi, type ReportsApi } from '../reports/api.js';
import { HttpSystemApi, type SystemApi } from '../screens/admin/system/system-api.js';
import type { SettingsApi } from '../settings/api.js';
import { HttpSettingsApi } from '../settings/http-api.js';
import { MockSettingsApi } from '../settings/mock-api.js';
import type { SsoApi } from '../sso/api.js';
import { HttpSsoApi } from '../sso/http-api.js';
import { MockSsoApi } from '../sso/mock-api.js';
import type { StaffApi } from '../staff/api.js';
import { HttpStaffApi } from '../staff/http-api.js';
import { MockStaffApi } from '../staff/mock-api.js';
import type { TelegramApi } from '../telegram/api.js';
import { HttpTelegramApi } from '../telegram/http-api.js';
import { MockTelegramApi } from '../telegram/mock-api.js';
import type { TicketingApi } from '../ticketing/api.js';
import { HttpTicketingApi } from '../ticketing/http-api.js';
import { MockTicketingApi } from '../ticketing/mock-api.js';
import { MockBlockList } from '../ticketing/mock-block-list.js';
import type { TicketsApi } from '../tickets/api.js';
import { HttpTicketsApi } from '../tickets/http-api.js';
import { MockTicketsApi } from '../tickets/mock-api.js';
import type { Installable } from '../install/installable.js';
import { MockInstallable, NavigatorInstallable } from '../install/installable.js';
import type { AuthApi } from './api.js';
import { HttpAuthApi } from './http-api.js';
import { HttpTransport } from './http-transport.js';
import { MockAuthApi } from './mock-api.js';

export const AUTH_API_ADAPTERS = ['mock', 'http'] as const;
export type AuthApiAdapter = (typeof AUTH_API_ADAPTERS)[number];

/** The adapters the app is built from, always from the same source. */
export interface AdminApis {
  readonly imports: ImportsApi;
  readonly sso: SsoApi;
  readonly auth: AuthApi;
  readonly staff: StaffApi;
  readonly contacts: ContactsApi;
  readonly ticketing: TicketingApi;
  readonly tickets: TicketsApi;
  /** M1-10's client half; the composer and the thread are its only callers. */
  readonly uploader: AttachmentUploader;
  /** M2-05's outbound email screens. */
  readonly email: EmailApi;
  /** M2: Channels › Mailboxes and the email card's remote images. */
  readonly channels: ChannelsApi;
  /** M3-03 to M3-05: `Admin/Automation`. */
  readonly automation: AutomationApi;
  /** M5-01, M5-02, M5-09: the Help center screens. */
  readonly helpCenter: HelpCenterApi;
  /** M3-07: the bell, its panel and the Notifications tab. */
  readonly notifications: NotificationsApi;
  /** M3-07: this browser's push half, which the mock replaces with a fixture too. */
  readonly browserPush: BrowserPush;
  /** M17-06: whether and how this browser installs the app. */
  readonly installable: Installable;
  /** M5-07: Brand › Domains. */
  readonly domains: DomainsApi;
  /** M7-10: `Admin/AI`. */
  readonly ai: AiApi;
  /** M7-10: AI › Knowledge, on M7-03's api. */
  readonly knowledge: KnowledgeApi;
  /** M8-04: `Admin/Reports`. */
  readonly reports: ReportsApi;
  /** The install-admin routes: System (M0-10, M8-05) and brand deletion (M8-07). */
  readonly system: SystemApi;
  /** M0-02: install-wide editable settings. */
  readonly settings: SettingsApi;
  /** M6: Channels › Telegram and a Telegram ticket's chat. */
  readonly telegram: TelegramApi;
  /** M10: Channels › Meta and a Meta ticket's conversation. */
  readonly meta: MetaApi;
  /** M7-05, M7-09: agent assist and transcripts on a ticket, Help center › Proposals. */
  readonly assist: AssistApi;
  /** M8-01, M8-03: the Developers page. */
  readonly developers: DevelopersApi;
  /** M24: connected systems and the customer records card. */
  readonly connections: ConnectionsApi;
  /** M14-01: the single-key shortcuts switch. */
  readonly keyboard: KeyboardApi;
  /** M14-05: the command palette's quick search. */
  readonly quickSearch: QuickSearchApi;
}

/**
 * `VITE_AUTH_API` wins when it names an adapter. Without it a production build
 * gets the real service and everything else gets the fixture, so shipping the
 * mock to an install takes a deliberate `VITE_AUTH_API=mock`.
 */
export function resolveAuthApiAdapter(
  configured: string | undefined,
  production: boolean,
): AuthApiAdapter {
  const named = AUTH_API_ADAPTERS.find((adapter) => adapter === configured);

  return named ?? (production ? 'http' : 'mock');
}

/**
 * Every adapter at once, sharing what they have to share: the http three share
 * one {@link HttpTransport}, so there is one access token and one refresh; the
 * mock auth and staff pair share one fixture, so an invitation sent on the
 * staff screen is the one the accept screen reads. The contacts and ticket
 * fixtures stand alone: nothing in auth reads either.
 */
export function createApis(
  adapter: AuthApiAdapter = resolveAuthApiAdapter(
    import.meta.env.VITE_AUTH_API,
    import.meta.env.PROD,
  ),
): AdminApis {
  if (adapter === 'http') {
    const transport = new HttpTransport();

    return {
      imports: new HttpImportsApi(transport),
      sso: new HttpSsoApi(transport),
      auth: new HttpAuthApi(transport),
      staff: new HttpStaffApi(transport),
      contacts: new HttpContactsApi(transport),
      ticketing: new HttpTicketingApi(transport),
      tickets: new HttpTicketsApi(transport),
      uploader: new HttpAttachmentUploader(transport),
      email: new HttpEmailApi(transport),
      channels: new HttpChannelsApi(transport),
      automation: new HttpAutomationApi(transport),
      helpCenter: new HttpHelpCenterApi(transport),
      notifications: new HttpNotificationsApi(transport),
      browserPush: new NavigatorBrowserPush(),
      installable: new NavigatorInstallable(),
      domains: new HttpDomainsApi(transport),
      ai: new HttpAiApi(transport),
      knowledge: new HttpKnowledgeApi(transport),
      reports: new HttpReportsApi(transport),
      system: new HttpSystemApi(() => transport.currentAccessToken()),
      settings: new HttpSettingsApi(transport),
      telegram: new HttpTelegramApi(transport),
      meta: new HttpMetaApi(transport),
      assist: new HttpAssistApi(transport),
      developers: new HttpDevelopersApi(transport),
      connections: new HttpConnectionsApi(transport),
      keyboard: new HttpKeyboardApi(transport),
      quickSearch: new HttpQuickSearchApi(transport),
    };
  }

  const staff = new MockStaffApi();
  // The ticket fixture reads the uploader's rows, so a file attached in the
  // composer is the file the thread draws.
  const uploads = new MockAttachmentUploader();
  const blockList = new MockBlockList();
  // And the contact fixture, so a ticket filed against a contact created in
  // this session names them the way the api would; the contact's timeline
  // reads the ticket fixture back, which is built by the time anything asks.
  const ticketing = new MockTicketingApi(blockList);
  const contacts = new MockContactsApi((id) => tickets.contactHistory(id), ticketing);
  const tickets = new MockTicketsApi(
    uploads,
    Date.now(),
    blockList,
    (id) => contacts.nameOf(id),
    ticketing,
  );
  const helpCenter = new MockHelpCenterApi(() => ticketing.enabledLanguages());
  const auth = new MockAuthApi(staff);

  return {
    imports: new MockImportsApi('happy', { ticketing, staff }),
    sso: new MockSsoApi(auth),
    auth,
    staff,
    contacts,
    // One block list for both, so a sender blocked from a ticket is on the
    // Spam tab (M1-11); and the ticketing fixture is the ticket fixture's list
    // of tags and fields, so a tag made in Ticketing › Tags can go on a ticket.
    ticketing,
    tickets,
    uploader: uploads,
    email: new MockEmailApi(),
    channels: new MockChannelsApi(),
    automation: new MockAutomationApi(),
    helpCenter,
    notifications: new MockNotificationsApi(),
    browserPush: new MockBrowserPush(),
    installable: new MockInstallable(),
    domains: new MockDomainsApi(),
    ai: new MockAiApi(),
    knowledge: new MockKnowledgeApi(),
    // No fixtures for these two: the browser tests answer their routes with
    // Playwright, which a fixture would sit in front of.
    reports: new HttpReportsApi(),
    system: new HttpSystemApi(),
    settings: new MockSettingsApi(),
    telegram: new MockTelegramApi(),
    meta: new MockMetaApi(),
    // It reads the ticket fixture for closed tickets and their messages, and
    // files an approved proposal's draft in the help center fixture.
    assist: new MockAssistApi({ tickets, helpCenter }),
    developers: new MockDevelopersApi(),
    connections: new MockConnectionsApi(),
    keyboard: new MockKeyboardApi(auth),
    quickSearch: new MockQuickSearchApi({ tickets, contacts, helpCenter }),
  };
}

/**
 * The browser suite picks a chat up through the fixture the app is using
 * (M14-25), so the fixture says where it is once the app has settled on it: a
 * StrictMode render builds the set twice and keeps one. A real api is never a
 * `MockTicketsApi`, so nothing is exposed in production.
 */
export function exposeMockTickets(tickets: TicketsApi): void {
  if (tickets instanceof MockTicketsApi) {
    (globalThis as { __helpdockMockTickets?: MockTicketsApi }).__helpdockMockTickets = tickets;
  }
}
