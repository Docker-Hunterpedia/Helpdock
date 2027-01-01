import { type RenderResult, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, StrictMode } from 'react';
import { MemoryRouter, type MemoryRouterProps } from 'react-router';
import type { AiApi } from '../ai/api.js';
import { MockAiApi } from '../ai/mock-api.js';
import { AppProviders, createAdminQueryClient } from '../app/providers.tsx';
import type { AssistApi } from '../assist/api.js';
import { MockAssistApi } from '../assist/mock-api.js';
import type { AuthApi } from '../auth/api.js';
import { MockAuthApi } from '../auth/mock-api.js';
import type { AutomationApi } from '../automation/api.js';
import { MockAutomationApi } from '../automation/mock-api.js';
import type { ChannelsApi } from '../channels/api.js';
import { MockChannelsApi } from '../channels/mock-api.js';
import type { ConnectionsApi } from '../connections/api.js';
import { MockConnectionsApi } from '../connections/mock-api.js';
import type { ContactsApi } from '../contacts/api.js';
import { MockContactsApi } from '../contacts/mock-api.js';
import type { DevelopersApi } from '../developers/api.js';
import { MockDevelopersApi } from '../developers/mock-api.js';
import type { DomainsApi } from '../domains/api.js';
import { MockDomainsApi } from '../domains/mock-api.js';
import type { EmailApi } from '../email/api.js';
import { MockEmailApi } from '../email/mock-api.js';
import type { HelpCenterApi } from '../help-center/api.js';
import { MockHelpCenterApi } from '../help-center/mock-api.js';
import type { ImportsApi } from '../imports/api.js';
import { MockImportsApi } from '../imports/mock-api.js';
import { type Installable, MockInstallable } from '../install/installable.js';
import { type KeyboardApi, MockKeyboardApi } from '../keyboard/api.js';
import type { KnowledgeApi } from '../knowledge/api.js';
import { MockKnowledgeApi } from '../knowledge/mock-api.js';
import { MockAttachmentUploader } from '../media/mock-uploader.js';
import type { AttachmentUploader } from '../media/upload.js';
import type { MetaApi } from '../meta/api.js';
import { MockMetaApi } from '../meta/mock-api.js';
import type { NotificationsApi } from '../notifications/api.js';
import { type BrowserPush, MockBrowserPush } from '../notifications/browser-push.js';
import { MockNotificationsApi } from '../notifications/mock-api.js';
import { MockQuickSearchApi, type QuickSearchApi } from '../palette/api.js';
import type { ReportsApi } from '../reports/api.js';
import { fakeSystemApi } from '../screens/admin/system/fixtures.js';
import type { SystemApi } from '../screens/admin/system/system-api.js';
import { fakeReportsApi } from '../screens/reports/fixtures.js';
import type { SettingsApi } from '../settings/api.js';
import { MockSettingsApi } from '../settings/mock-api.js';
import type { SsoApi } from '../sso/api.js';
import { MockSsoApi } from '../sso/mock-api.js';
import type { StaffApi } from '../staff/api.js';
import { MockStaffApi } from '../staff/mock-api.js';
import type { TelegramApi } from '../telegram/api.js';
import { MockTelegramApi } from '../telegram/mock-api.js';
import type { TicketingApi } from '../ticketing/api.js';
import { MockTicketingApi } from '../ticketing/mock-api.js';
import type { TicketsApi } from '../tickets/api.js';
import { MockTicketsApi } from '../tickets/mock-api.js';

export interface RenderAppOptions {
  readonly strictMode?: boolean;
  readonly authApi?: AuthApi;
  readonly ssoApi?: SsoApi;
  readonly importsApi?: ImportsApi;
  /** Defaults to a fresh fixture, so a screen that reads it always has one. */
  readonly staffApi?: StaffApi;
  readonly contactsApi?: ContactsApi;
  /** Defaults to a fresh fixture, for the Ticketing screens. */
  readonly ticketingApi?: TicketingApi;
  readonly ticketsApi?: TicketsApi;
  readonly uploader?: AttachmentUploader;
  readonly emailApi?: EmailApi;
  readonly channelsApi?: ChannelsApi;
  /** Defaults to a fresh fixture, for `Admin/Automation`. */
  readonly automationApi?: AutomationApi;
  readonly notificationsApi?: NotificationsApi;
  readonly helpCenterApi?: HelpCenterApi;
  readonly browserPush?: BrowserPush;
  readonly installable?: Installable;
  readonly domainsApi?: DomainsApi;
  readonly aiApi?: AiApi;
  readonly knowledgeApi?: KnowledgeApi;
  /** Defaults to the reports fixture, so no test reaches for a real api. */
  readonly reportsApi?: ReportsApi;
  readonly settingsApi?: SettingsApi;
  /** Defaults to the System fixture: a brand that is not being deleted. */
  readonly systemApi?: SystemApi;
  readonly telegramApi?: TelegramApi;
  readonly metaApi?: MetaApi;
  readonly assistApi?: AssistApi;
  readonly developersApi?: DevelopersApi;
  readonly connectionsApi?: ConnectionsApi;
  readonly keyboardApi?: KeyboardApi;
  /** Defaults to a fixture reading the tickets, contacts and help center above. */
  readonly quickSearchApi?: QuickSearchApi;
  readonly initialEntries?: NonNullable<MemoryRouterProps['initialEntries']>;
}

export interface RenderedApp extends RenderResult {
  readonly user: ReturnType<typeof userEvent.setup>;
  readonly queryClient: ReturnType<typeof createAdminQueryClient>;
  readonly authApi: AuthApi;
  readonly ssoApi: SsoApi;
  readonly importsApi: ImportsApi;
  readonly staffApi: StaffApi;
  readonly contactsApi: ContactsApi;
  readonly ticketingApi: TicketingApi;
  readonly ticketsApi: TicketsApi;
  readonly uploader: AttachmentUploader;
  readonly emailApi: EmailApi;
  readonly channelsApi: ChannelsApi;
  readonly automationApi: AutomationApi;
  readonly notificationsApi: NotificationsApi;
  readonly helpCenterApi: HelpCenterApi;
  readonly browserPush: BrowserPush;
  readonly domainsApi: DomainsApi;
  readonly aiApi: AiApi;
  readonly knowledgeApi: KnowledgeApi;
  readonly settingsApi: SettingsApi;
  readonly telegramApi: TelegramApi;
  readonly metaApi: MetaApi;
  readonly assistApi: AssistApi;
  readonly developersApi: DevelopersApi;
  readonly connectionsApi: ConnectionsApi;
  readonly keyboardApi: KeyboardApi;
  readonly quickSearchApi: QuickSearchApi;
}

/**
 * The app's real provider stack with the router swapped for an in-memory one,
 * so a test exercises the same theme, catalogs and query client the browser
 * gets.
 */
export function renderApp(ui: ReactNode, options: RenderAppOptions = {}): RenderedApp {
  const staffApi = options.staffApi ?? new MockStaffApi();
  const authApi =
    options.authApi ?? new MockAuthApi(staffApi instanceof MockStaffApi ? staffApi : undefined);
  const ssoApi =
    options.ssoApi ?? new MockSsoApi(authApi instanceof MockAuthApi ? authApi : undefined);
  const ticketingApi = options.ticketingApi ?? new MockTicketingApi();
  const contactsApi = options.contactsApi ?? new MockContactsApi(undefined, ticketingApi);
  const importsApi =
    options.importsApi ?? new MockImportsApi('happy', { ticketing: ticketingApi, staff: staffApi });
  const ticketsApi = options.ticketsApi ?? new MockTicketsApi();
  const uploader = options.uploader ?? new MockAttachmentUploader();
  const emailApi = options.emailApi ?? new MockEmailApi();
  const channelsApi = options.channelsApi ?? new MockChannelsApi();
  const automationApi = options.automationApi ?? new MockAutomationApi();
  const notificationsApi = options.notificationsApi ?? new MockNotificationsApi();
  const helpCenterApi = options.helpCenterApi ?? new MockHelpCenterApi();
  const browserPush = options.browserPush ?? new MockBrowserPush();
  const domainsApi = options.domainsApi ?? new MockDomainsApi();
  const aiApi = options.aiApi ?? new MockAiApi();
  const knowledgeApi = options.knowledgeApi ?? new MockKnowledgeApi();
  const settingsApi = options.settingsApi ?? new MockSettingsApi();
  const telegramApi = options.telegramApi ?? new MockTelegramApi();
  const metaApi = options.metaApi ?? new MockMetaApi();
  const assistApi =
    options.assistApi ?? new MockAssistApi({ tickets: ticketsApi, helpCenter: helpCenterApi });
  const developersApi = options.developersApi ?? new MockDevelopersApi();
  const connectionsApi = options.connectionsApi ?? new MockConnectionsApi();
  const keyboardApi =
    options.keyboardApi ??
    new MockKeyboardApi(authApi instanceof MockAuthApi ? authApi : undefined);
  const quickSearchApi =
    options.quickSearchApi ??
    new MockQuickSearchApi({
      tickets: ticketsApi,
      contacts: contactsApi,
      helpCenter: helpCenterApi,
    });
  const initialEntries = [...(options.initialEntries ?? ['/'])];
  const queryClient = createAdminQueryClient();

  const tree = (
    <AppProviders
      authApi={authApi}
      ssoApi={ssoApi}
      importsApi={importsApi}
      staffApi={staffApi}
      contactsApi={contactsApi}
      ticketingApi={ticketingApi}
      ticketsApi={ticketsApi}
      uploader={uploader}
      emailApi={emailApi}
      channelsApi={channelsApi}
      automationApi={automationApi}
      notificationsApi={notificationsApi}
      helpCenterApi={helpCenterApi}
      browserPush={browserPush}
      installable={options.installable ?? new MockInstallable()}
      domainsApi={domainsApi}
      aiApi={aiApi}
      knowledgeApi={knowledgeApi}
      settingsApi={settingsApi}
      reportsApi={options.reportsApi ?? fakeReportsApi()}
      systemApi={options.systemApi ?? fakeSystemApi()}
      telegramApi={telegramApi}
      metaApi={metaApi}
      assistApi={assistApi}
      developersApi={developersApi}
      connectionsApi={connectionsApi}
      keyboardApi={keyboardApi}
      quickSearchApi={quickSearchApi}
      queryClient={queryClient}
      router={({ children }) => (
        <MemoryRouter initialEntries={initialEntries}>{children}</MemoryRouter>
      )}
    >
      {ui}
    </AppProviders>
  );

  const result = render(options.strictMode ? <StrictMode>{tree}</StrictMode> : tree);

  return {
    ...result,
    user: userEvent.setup(),
    queryClient,
    authApi,
    ssoApi,
    importsApi,
    staffApi,
    contactsApi,
    ticketingApi,
    ticketsApi,
    uploader,
    emailApi,
    channelsApi,
    automationApi,
    notificationsApi,
    helpCenterApi,
    browserPush,
    domainsApi,
    aiApi,
    knowledgeApi,
    settingsApi,
    telegramApi,
    metaApi,
    assistApi,
    developersApi,
    connectionsApi,
    keyboardApi,
    quickSearchApi,
  };
}
