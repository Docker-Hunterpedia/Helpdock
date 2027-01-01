import { type ReactNode, useMemo } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { RequireSession } from '../auth/require-session.tsx';
import { readPublicInstallInfo } from '../install/public-info.js';
import { useServiceWorkerNavigation } from '../install/service-worker.js';
import { UpdateProvider } from '../install/update-strip.tsx';
import { SearchPage } from '../palette/search-page.tsx';
import { AcceptInvite } from '../screens/accept-invite.tsx';
import { YourAccountPage } from '../screens/account/account-page.tsx';
import { AiPage } from '../screens/admin/ai/ai-page.tsx';
import { AutomationPage } from '../screens/admin/automation/automation-page.tsx';
import { BrandPage } from '../screens/admin/brand/brand-page.tsx';
import { ChannelsPage } from '../screens/admin/channels/channels-page.tsx';
import { MailboxFormPage } from '../screens/admin/channels/mailbox-form-page.tsx';
import { DevelopersPage } from '../screens/admin/developers/developers-page.tsx';
import { InboxPage } from '../screens/admin/inbox/inbox-page.tsx';
import { SettingsPage } from '../screens/admin/settings/settings-page.tsx';
import { SsoConnectionPage } from '../screens/admin/settings/sso-connection-page.tsx';
import { AuditLogPage } from '../screens/admin/system/audit-log-page.tsx';
import { SystemPage } from '../screens/admin/system/system-page.tsx';
import { SystemQueuesPage } from '../screens/admin/system/system-queues-page.tsx';
import { AuthComplete } from '../screens/auth-complete.tsx';
import { AccountPage } from '../screens/contacts/account-page.tsx';
import { ContactPage } from '../screens/contacts/contact-page.tsx';
import { ContactsPage } from '../screens/contacts/contacts-page.tsx';
import { NewContactPage } from '../screens/contacts/new-contact-page.tsx';
import { ArticleEditorRoute } from '../screens/help-center/article-editor-route.tsx';
import { HelpCenterPage } from '../screens/help-center/help-center-page.tsx';
import { OpenHelpCenter } from '../screens/help-center/site/open-help-center.tsx';
import { MagicLinkConfirm } from '../screens/magic-link-confirm.tsx';
import { MagicLinkSent } from '../screens/magic-link-sent.tsx';
import { NotFoundOrRedirect } from '../screens/not-found.tsx';
import { PasswordReset, PasswordResetSent } from '../screens/password-reset.tsx';
import { ReportsPage } from '../screens/reports/reports-page.tsx';
import { SetupPage } from '../screens/setup/setup-page.tsx';
import { SignIn } from '../screens/sign-in.tsx';
import { StaffScreen } from '../screens/staff.tsx';
import { TicketsPage } from '../screens/tickets/tickets-page.tsx';
import { Totp } from '../screens/totp.tsx';
import { TotpEnrolment } from '../screens/totp-enrolment.tsx';
import { AppShell } from '../shell/app-shell.tsx';
import { NotificationsPage } from '../shell/notifications-page.tsx';
import { SettingsLanding, SettingsShell } from '../shell/settings-shell.tsx';
import { YouPage } from '../shell/you-page.tsx';
import { ROUTES } from './route-paths.js';

/**
 * Two groups: the public auth screens, and everything else behind
 * `RequireSession` inside the shell. An unknown path goes to the default
 * screen, which redirects to sign-in when there is no session.
 *
 * `AuthComplete` is mounted twice because the api redirects an SSO sign-in and
 * an OAuth callback to different paths and the screen handles both the same
 * way. A sign-in link opens `MagicLinkConfirm`, which spends it only on a click.
 *
 * `/invite/:token` is public for the same reason the sign-in screens are: the
 * token in the path is the credential, and somebody following it has no session
 * to require.
 *
 * A **fresh install has one screen**: nobody can sign in to an install with no
 * accounts in it, so every path goes to the wizard until it has been finished
 * (M0-08). On a configured install `/setup` is not a route at all, and the
 * catch-all below sends it where every other unknown path goes.
 */
export function AppRoutes(): ReactNode {
  // M17-06: a notification clicked while this window is open arrives here.
  useServiceWorkerNavigation();

  return (
    <UpdateProvider>
      <Screens />
    </UpdateProvider>
  );
}

function Screens(): ReactNode {
  const install = useMemo(() => readPublicInstallInfo(), []);

  if (install.installState === 'fresh') {
    return (
      <Routes>
        <Route path={ROUTES.setup} element={<SetupPage />} />
        <Route path="*" element={<Navigate to={ROUTES.setup} replace />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route path={ROUTES.signIn} element={<SignIn />} />
      <Route path={ROUTES.totp} element={<Totp />} />
      <Route path={ROUTES.magicLinkSent} element={<MagicLinkSent />} />
      <Route path={ROUTES.magicLink} element={<MagicLinkConfirm />} />
      <Route path={ROUTES.authComplete} element={<AuthComplete />} />
      <Route path={ROUTES.oauthCallback} element={<AuthComplete />} />
      <Route path={ROUTES.passwordResetSent} element={<PasswordResetSent />} />
      <Route path={ROUTES.passwordReset} element={<PasswordReset />} />
      <Route path={ROUTES.totpEnrolment} element={<TotpEnrolment />} />
      <Route path={ROUTES.acceptInvite} element={<AcceptInvite />} />

      <Route element={<RequireSession />}>
        {/* M14-21. Every settings page lives under /settings and is listed in the
            sidebar's Settings tree; SettingsShell only frames the page. */}
        <Route element={<AppShell />}>
          <Route element={<SettingsShell />}>
            <Route path={ROUTES.settings} element={<SettingsLanding />} />

            {/* Your account: Profile (M14-12), Notifications (M3-07), Security
                (M0-06) and Email signature (M2-05). */}
            <Route path={ROUTES.myAccount} element={<Navigate to={ROUTES.meProfile} replace />} />
            <Route path={ROUTES.myAccountTab} element={<YourAccountPage />} />

            {/* General, Domains (M5-07), Data retention (M1-14) and Danger zone (M8-07). */}
            <Route path={ROUTES.brand} element={<BrandPage />} />
            <Route path={ROUTES.brandTab} element={<BrandPage />} />

            {/* The ticketing settings (M1-01) and automation (M3-03 to
                M3-06) share the prefix. The builder's path is deeper than a
                page's, so the two never compete for a url. */}
            <Route path={ROUTES.inbox} element={<InboxPage />} />
            <Route path={ROUTES.inboxTab} element={<InboxPage />} />
            <Route path={ROUTES.automationRule} element={<AutomationPage />} />

            {/* M2-08. The mailbox form is static-first (`new`) and deeper than
                the tab route, so neither shadows the other. */}
            <Route path={ROUTES.channels} element={<ChannelsPage />} />
            <Route path={ROUTES.channelsTab} element={<ChannelsPage />} />
            <Route path={ROUTES.mailboxNew} element={<MailboxFormPage />} />
            <Route path={ROUTES.mailbox} element={<MailboxFormPage />} />
            <Route path={ROUTES.telegramBot} element={<ChannelsPage />} />
            <Route path={ROUTES.metaAccount} element={<ChannelsPage />} />

            {/* M7-10. `/settings/ai` alone opens the first page the reader has. */}
            <Route path={ROUTES.ai} element={<AiPage />} />
            <Route path={ROUTES.aiTab} element={<AiPage />} />

            {/* M8-01, M8-03: API keys and Webhooks. */}
            <Route path={ROUTES.developers} element={<DevelopersPage />} />
            <Route path={ROUTES.developersTab} element={<DevelopersPage />} />

            {/* Install. M0-02: install-wide settings, with environment locks
                and write-only secrets. The nav item is install-admin only, but
                the route is not hidden: a non-admin who types the path gets
                the api's 403 drawn as "Not allowed", which is one answer in
                one place. */}
            <Route path={ROUTES.authentication} element={<SettingsPage />} />
            <Route path={ROUTES.sso} element={<SettingsPage page="sso" />} />
            <Route path={ROUTES.ssoConnection} element={<SsoConnectionPage />} />
            <Route path={ROUTES.staff} element={<StaffScreen />} />
            <Route path={ROUTES.system} element={<SystemPage />} />
            <Route path={ROUTES.systemQueues} element={<SystemQueuesPage />} />
            {/* M3-08. Install-wide like the rest of System; the api refuses anybody else. */}
            <Route path={ROUTES.systemAuditLog} element={<AuditLogPage />} />
            <Route path={ROUTES.imports} element={<BrandPage imports />} />
            <Route path={ROUTES.importRun} element={<BrandPage imports />} />
          </Route>

          {/* M17-07. The phone layout's destinations; they draw at any width, so
              turning a phone loses nothing. */}
          <Route path={ROUTES.search} element={<SearchPage />} />
          <Route path={ROUTES.notifications} element={<NotificationsPage />} />
          <Route path={ROUTES.you} element={<YouPage />} />
          {/* M8-04. Offered to the roles holding `report:read`; the api refuses anyone else. */}
          <Route path={ROUTES.reports} element={<ReportsPage />} />
          {/* M1-04. `new` and `accounts/:id` are static-first, which React
              Router ranks above `:contactId`, so a contact can never be
              shadowed by a word. */}
          <Route path={ROUTES.contacts} element={<ContactsPage />} />
          <Route path={ROUTES.contactsAccounts} element={<ContactsPage />} />
          <Route path={ROUTES.contactNew} element={<NewContactPage />} />
          <Route path={ROUTES.account} element={<AccountPage />} />
          <Route path={ROUTES.contact} element={<ContactPage />} />
          {/* M5-01, M5-02, M5-09. `/help-center` alone opens Articles. */}
          <Route path={ROUTES.helpCenter} element={<HelpCenterPage />} />
          <Route path={ROUTES.helpCenterTab} element={<HelpCenterPage />} />
          {/* M5-03: "View help center", "Preview" and the internal-only wall land here. */}
          <Route path={ROUTES.helpCenterOpen} element={<OpenHelpCenter />} />
          {/* An address from before the Settings area redirects, `/` opens the default
              screen, and anything else is a page of its own inside the shell. */}
          <Route path="*" element={<NotFoundOrRedirect />} />
        </Route>

        {/* M1-15. Its own shell, without the page padding: the workspace is
            three columns inside one viewport-high frame (DESIGN §6.5). One
            route for the list and the ticket, because they are one screen. */}
        <Route element={<AppShell flush />}>
          <Route path={ROUTES.ticketWorkspace} element={<TicketsPage />} />
          {/* M5-02. The editor fills the frame as the workspace does: a top
              bar, the page and the settings panel (\`Admin/HelpCenter-Editor\`).
              Its path is deeper than a tab's, so the two never compete. */}
          <Route path={ROUTES.helpCenterArticle} element={<ArticleEditorRoute />} />
        </Route>
      </Route>
    </Routes>
  );
}
