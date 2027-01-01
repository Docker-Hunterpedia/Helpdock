# Design screens

A rendered snapshot of every artboard on the Helpdock design canvas, so contributors can see how each screen should look without opening the canvas.

- **Canvas, the source of truth:** https://claude.ai/artifact/RQd32d1RXK8DST8SKC1VBQ (private until shared). When the canvas and this folder disagree, the canvas wins.
- **Design system:** [DESIGN.md](../../DESIGN.md) defines the tokens, components, RTL rules and the accessibility checklist every screen is built from.
- **Design-first rule:** every screen, dialog, widget mode, help center page and email template is drawn as an artboard before it is built, and an implementation PR names the artboard it was built from. See [AGENTS.md](../../AGENTS.md) and [CONTRIBUTING.md](../../CONTRIBUTING.md).

## What is here

| Path | Contents |
|---|---|
| [`artboards/`](artboards/) | The source of each artboard (`*.dc.html`) and `canvas.json`, the canvas manifest with every board's title, size and position. Diff these in a PR to review a design change. |
| [`screens/`](screens/) | One PNG per artboard at its canvas size, grouped by the canvas section it sits under: `foundations`, `applications`, then `m0` to `m11`, and the 1.1 sections `m14`, `m18`, `m17`, `m21`, `m23` and `m24`. |

The artboards are static mockups. Names, numbers, domains and size caps on them are sample values; behaviour comes from [DOMAIN-RULES.md](../planning/DOMAIN-RULES.md).

## Re-rendering

When an artboard changes, export its `*.dc.html` and `canvas.json` from the canvas into `artboards/`, then run:

```sh
pnpm design:render
```

This runs [`scripts/render-artboards.ts`](../../scripts/render-artboards.ts) with Playwright's Chromium. For each board in `canvas.json` it drops the canvas runtime, fills the `{{…}}` holes from the artboard's own values and default props (the brand `accent` renders as the default teal), replaces the Google Fonts link with the IBM Plex files self-hosted in `packages/ui/fonts`, and screenshots the board at its canvas size. It deletes and rewrites `screens/`, so a removed board loses its PNG too. If Playwright's own Chromium is not installed, set `CHROMIUM_EXECUTABLE` to the path of a Chromium binary. Update the index below by hand when a board is added, renamed or removed.

## Index

Each row links the rendered screen and its source. Deliverable ids refer to the [PRD](../planning/PRD.md); foundations boards refer to sections of DESIGN.md.


### Foundations

| Artboard | Deliverables | Screen | Source |
|---|---|---|---|
| `01 Color` | DESIGN §2 | [01-Color.png](screens/foundations/01-Color.png) | [Main.dc.html](artboards/Main.dc.html) |
| `02 Typography` | DESIGN §3 | [02-Typography.png](screens/foundations/02-Typography.png) | [Typography.dc.html](artboards/Typography.dc.html) |
| `03 Components` | DESIGN §6 | [03-Components.png](screens/foundations/03-Components.png) | [Components.dc.html](artboards/Components.dc.html) |

### Applications (first reference screens)

| Artboard | Deliverables | Screen | Source |
|---|---|---|---|
| `Admin · ticket view` | M1-02, M1-03, M1-15 | [Admin-ticket-view.png](screens/applications/Admin-ticket-view.png) | [AdminTicket.dc.html](artboards/AdminTicket.dc.html) |
| `Widget · EN` | M4-01, M4-06 | [Widget-EN.png](screens/applications/Widget-EN.png) | [WidgetEN.dc.html](artboards/WidgetEN.dc.html) |
| `Widget · AR (RTL)` | M4-01, M4-06 | [Widget-AR-RTL.png](screens/applications/Widget-AR-RTL.png) | [WidgetAR.dc.html](artboards/WidgetAR.dc.html) |
| `Help center · article` | M5-03 | [Help-center-article.png](screens/applications/Help-center-article.png) | [HelpCenter.dc.html](artboards/HelpCenter.dc.html) |

### M0 Skeleton

| Artboard | Deliverables | Screen | Source |
|---|---|---|---|
| `Admin/Login` | M0-05, M0-07 | [Admin-Login.png](screens/m0/Admin-Login.png) | [AdminLogin.dc.html](artboards/AdminLogin.dc.html) |
| `Admin/Login-AR` | M0-05, M0-07 | [Admin-Login-AR.png](screens/m0/Admin-Login-AR.png) | [AdminLoginAR.dc.html](artboards/AdminLoginAR.dc.html) |
| `Admin/TOTP` | M0-05 | [Admin-TOTP.png](screens/m0/Admin-TOTP.png) | [AdminTotp.dc.html](artboards/AdminTotp.dc.html) |
| `Admin/Wizard` | M0-08 | [Admin-Wizard.png](screens/m0/Admin-Wizard.png) | [AdminWizard.dc.html](artboards/AdminWizard.dc.html) |
| `Admin/Settings` | M0-02 | [Admin-Settings.png](screens/m0/Admin-Settings.png) | [AdminSettings.dc.html](artboards/AdminSettings.dc.html) |
| `Admin/Staff` | M0-06 | [Admin-Staff.png](screens/m0/Admin-Staff.png) | [AdminStaff.dc.html](artboards/AdminStaff.dc.html) |
| `Admin/System` | M0-10 | [Admin-System.png](screens/m0/Admin-System.png) | [AdminSystem.dc.html](artboards/AdminSystem.dc.html) |
| `Admin/Enrol2FA` | M0-05 | [Admin-Enrol2FA.png](screens/m0/Admin-Enrol2FA.png) | [AdminEnrol2FA.dc.html](artboards/AdminEnrol2FA.dc.html) |
| `Admin/AcceptInvite` | M0-06 | [Admin-AcceptInvite.png](screens/m0/Admin-AcceptInvite.png) | [AdminAcceptInvite.dc.html](artboards/AdminAcceptInvite.dc.html) |
| `Admin/PasswordField` | M0-05, M0-06, M9-02 (ASVS 2.1.7, 2.1.8, 2.1.12) | [Admin-PasswordField.png](screens/m0/Admin-PasswordField.png) | [AdminPasswordField.dc.html](artboards/AdminPasswordField.dc.html) |
| `Admin/Wizard-SetupKey` | M0-08 | [Admin-Wizard-SetupKey.png](screens/m0/Admin-Wizard-SetupKey.png) | [AdminWizardSetupKey.dc.html](artboards/AdminWizardSetupKey.dc.html) |

### M1 Ticketing core

| Artboard | Deliverables | Screen | Source |
|---|---|---|---|
| `Admin/Contacts` | M1-04 | [Admin-Contacts.png](screens/m1/Admin-Contacts.png) | [AdminContacts.dc.html](artboards/AdminContacts.dc.html) |
| `Admin/Contact` | M1-04, M1-13 | [Admin-Contact.png](screens/m1/Admin-Contact.png) | [AdminContact.dc.html](artboards/AdminContact.dc.html) |
| `Admin/Ticketing` | M1-01, M1-08 | [Admin-Ticketing.png](screens/m1/Admin-Ticketing.png) | [AdminTicketing.dc.html](artboards/AdminTicketing.dc.html) |
| `Admin/Brand` | M1-01 | [Admin-Brand.png](screens/m1/Admin-Brand.png) | [AdminBrand.dc.html](artboards/AdminBrand.dc.html) |
| `Public/CSAT-EN` | M1-12 | [Public-CSAT-EN.png](screens/m1/Public-CSAT-EN.png) | [CsatEN.dc.html](artboards/CsatEN.dc.html) |
| `Public/CSAT-AR` | M1-12 | [Public-CSAT-AR.png](screens/m1/Public-CSAT-AR.png) | [CsatAR.dc.html](artboards/CsatAR.dc.html) |
| `Admin/Brand-Danger` | M1-14, M8-07 | [Admin-Brand-Danger.png](screens/m1/Admin-Brand-Danger.png) | [AdminBrandDanger.dc.html](artboards/AdminBrandDanger.dc.html) |
| `Admin/Ticketing-Assignment` | M1-07 | [Admin-Ticketing-Assignment.png](screens/m1/Admin-Ticketing-Assignment.png) | [AdminTicketingAssignment.dc.html](artboards/AdminTicketingAssignment.dc.html) |
| `Admin/Ticketing-Spam` | M1-11 | [Admin-Ticketing-Spam.png](screens/m1/Admin-Ticketing-Spam.png) | [AdminTicketingSpam.dc.html](artboards/AdminTicketingSpam.dc.html) |
| `Admin/Ticketing-Feedback` | M1-12 | [Admin-Ticketing-Feedback.png](screens/m1/Admin-Ticketing-Feedback.png) | [AdminTicketingFeedback.dc.html](artboards/AdminTicketingFeedback.dc.html) |
| `Admin/Ticket-Dialogs` | M1-09, M1-15 | [Admin-Ticket-Dialogs.png](screens/m1/Admin-Ticket-Dialogs.png) | [AdminTicketDialogs.dc.html](artboards/AdminTicketDialogs.dc.html) |
| `Admin/Contact-Dialogs` | M1-13 | [Admin-Contact-Dialogs.png](screens/m1/Admin-Contact-Dialogs.png) | [AdminContactDialogs.dc.html](artboards/AdminContactDialogs.dc.html) |
| `Admin/Ticketing-Views` | M1-05 | [Admin-Ticketing-Views.png](screens/m1/Admin-Ticketing-Views.png) | [AdminTicketingViews.dc.html](artboards/AdminTicketingViews.dc.html) |
| `Admin/Ticketing-Priorities` | M1-02 | [Admin-Ticketing-Priorities.png](screens/m14/Admin-Ticketing-Priorities.png) | [AdminTicketingPriorities.dc.html](artboards/AdminTicketingPriorities.dc.html) |
| `Admin/View-Dialogs` | M1-05 | [Admin-View-Dialogs.png](screens/m1/Admin-View-Dialogs.png) | [AdminViewDialogs.dc.html](artboards/AdminViewDialogs.dc.html) |
| `Admin/Ticket-Tags` | M1-06, M1-15 | [Admin-Ticket-Tags.png](screens/m1/Admin-Ticket-Tags.png) | [AdminTicketTags.dc.html](artboards/AdminTicketTags.dc.html) |

### M2 Email channel

| Artboard | Deliverables | Screen | Source |
|---|---|---|---|
| `Admin/Email` | M2-08 | [Admin-Email.png](screens/m2/Admin-Email.png) | [AdminEmail.dc.html](artboards/AdminEmail.dc.html) |
| `Admin/Email-Outgoing` | M2-05, M2-06 | [Admin-Email-Outgoing.png](screens/m2/Admin-Email-Outgoing.png) | [AdminEmailOutgoing.dc.html](artboards/AdminEmailOutgoing.dc.html) |
| `Admin/Email-Mailbox` | M2-02, M2-03, M2-08 | [Admin-Email-Mailbox.png](screens/m2/Admin-Email-Mailbox.png) | [AdminEmailMailbox.dc.html](artboards/AdminEmailMailbox.dc.html) |
| `Admin/Ticket-Email` | M2-04, M2-07 | [Admin-Ticket-Email.png](screens/m2/Admin-Ticket-Email.png) | [AdminTicketEmail.dc.html](artboards/AdminTicketEmail.dc.html) |
| `Email/Customer-EN-AR` | M2-05, M2-06 | [Email-Customer-EN-AR.png](screens/m2/Email-Customer-EN-AR.png) | [EmailCustomer.dc.html](artboards/EmailCustomer.dc.html) |
| `Admin/Profile-Signature` | M2-05 | [Admin-Profile-Signature.png](screens/m2/Admin-Profile-Signature.png) | [AdminSignature.dc.html](artboards/AdminSignature.dc.html) |

### M3 Automation and SLAs

| Artboard | Deliverables | Screen | Source |
|---|---|---|---|
| `Admin/Ticketing-BusinessHours` | M3-01 | [Admin-Ticketing-BusinessHours.png](screens/m3/Admin-Ticketing-BusinessHours.png) | [AdminTicketingBusinessHours.dc.html](artboards/AdminTicketingBusinessHours.dc.html) |
| `Admin/Ticketing-SLAs` | M3-02 | [Admin-Ticketing-SLAs.png](screens/m3/Admin-Ticketing-SLAs.png) | [AdminTicketingSLAs.dc.html](artboards/AdminTicketingSLAs.dc.html) |
| `Admin/Ticket-SLA` | M3-02 | [Admin-Ticket-SLA.png](screens/m3/Admin-Ticket-SLA.png) | [AdminTicketSLA.dc.html](artboards/AdminTicketSLA.dc.html) |
| `Admin/Automation-Rules` | M3-03, M3-04 | [Admin-Automation-Rules.png](screens/m3/Admin-Automation-Rules.png) | [AdminAutomationRules.dc.html](artboards/AdminAutomationRules.dc.html) |
| `Admin/Rule-Builder` | M3-05 | [Admin-Rule-Builder.png](screens/m3/Admin-Rule-Builder.png) | [AdminRuleBuilder.dc.html](artboards/AdminRuleBuilder.dc.html) |
| `Admin/Automation-Macros` | M3-06 | [Admin-Automation-Macros.png](screens/m3/Admin-Automation-Macros.png) | [AdminAutomationMacros.dc.html](artboards/AdminAutomationMacros.dc.html) |
| `Admin/Composer-Macros` | M3-06 | [Admin-Composer-Macros.png](screens/m3/Admin-Composer-Macros.png) | [AdminComposerMacros.dc.html](artboards/AdminComposerMacros.dc.html) |
| `Admin/Notifications` | M3-07 | [Admin-Notifications.png](screens/m3/Admin-Notifications.png) | [AdminNotifications.dc.html](artboards/AdminNotifications.dc.html) |
| `Email/Staff-Notification` | M3-07 | [Email-Staff-Notification.png](screens/m3/Email-Staff-Notification.png) | [EmailStaffNotification.dc.html](artboards/EmailStaffNotification.dc.html) |
| `Admin/Audit-Log` | M3-08 | [Admin-Audit-Log.png](screens/m3/Admin-Audit-Log.png) | [AdminAuditLog.dc.html](artboards/AdminAuditLog.dc.html) |

### M4 Widget and realtime

| Artboard | Deliverables | Screen | Source |
|---|---|---|---|
| `Widget/States-EN` | M4-03, M4-04, M4-07, M4-08, M4-11 | [Widget-States-EN.png](screens/m4/Widget-States-EN.png) | [WidgetStatesEN.dc.html](artboards/WidgetStatesEN.dc.html) |
| `Widget/States-AR` | M4-03, M4-04, M4-07, M4-08, M4-11 | [Widget-States-AR.png](screens/m4/Widget-States-AR.png) | [WidgetStatesAR.dc.html](artboards/WidgetStatesAR.dc.html) |
| `Widget/Modes-EN` | M4-05, M4-06, M5-10 | [Widget-Modes-EN.png](screens/m4/Widget-Modes-EN.png) | [WidgetModesEN.dc.html](artboards/WidgetModesEN.dc.html) |
| `Widget/Modes-AR` | M4-05, M4-06, M5-10 | [Widget-Modes-AR.png](screens/m4/Widget-Modes-AR.png) | [WidgetModesAR.dc.html](artboards/WidgetModesAR.dc.html) |
| `Public/WebForm-EN` | M4-09 | [Public-WebForm-EN.png](screens/m4/Public-WebForm-EN.png) | [WebFormEN.dc.html](artboards/WebFormEN.dc.html) |
| `Public/WebForm-AR` | M4-09 | [Public-WebForm-AR.png](screens/m4/Public-WebForm-AR.png) | [WebFormAR.dc.html](artboards/WebFormAR.dc.html) |
| `Admin/Channels-Widget` | M4-03, M4-06, M4-07, M4-08 | [Admin-Channels-Widget.png](screens/m4/Admin-Channels-Widget.png) | [AdminWidget.dc.html](artboards/AdminWidget.dc.html) |
| `Admin/Channels-WebForm` | M4-09 | [Admin-Channels-WebForm.png](screens/m4/Admin-Channels-WebForm.png) | [AdminWebForm.dc.html](artboards/AdminWebForm.dc.html) |

### M5 Help center

| Artboard | Deliverables | Screen | Source |
|---|---|---|---|
| `HelpCenter/Home-EN` | M5-03, M5-06 | [HelpCenter-Home-EN.png](screens/m5/HelpCenter-Home-EN.png) | [HelpCenterHomeEN.dc.html](artboards/HelpCenterHomeEN.dc.html) |
| `HelpCenter/Home-AR` | M5-03, M5-06 | [HelpCenter-Home-AR.png](screens/m5/HelpCenter-Home-AR.png) | [HelpCenterHomeAR.dc.html](artboards/HelpCenterHomeAR.dc.html) |
| `HelpCenter/Category-EN` | M5-01, M5-03 | [HelpCenter-Category-EN.png](screens/m5/HelpCenter-Category-EN.png) | [HelpCenterCategoryEN.dc.html](artboards/HelpCenterCategoryEN.dc.html) |
| `HelpCenter/Category-AR` | M5-01, M5-03 | [HelpCenter-Category-AR.png](screens/m5/HelpCenter-Category-AR.png) | [HelpCenterCategoryAR.dc.html](artboards/HelpCenterCategoryAR.dc.html) |
| `HelpCenter/Article-AR` | M5-03, M5-08 | [HelpCenter-Article-AR.png](screens/m5/HelpCenter-Article-AR.png) | [HelpCenterArticleAR.dc.html](artboards/HelpCenterArticleAR.dc.html) |
| `HelpCenter/Search-EN` | M5-05 | [HelpCenter-Search-EN.png](screens/m5/HelpCenter-Search-EN.png) | [HelpCenterSearchEN.dc.html](artboards/HelpCenterSearchEN.dc.html) |
| `HelpCenter/Search-AR` | M5-05 | [HelpCenter-Search-AR.png](screens/m5/HelpCenter-Search-AR.png) | [HelpCenterSearchAR.dc.html](artboards/HelpCenterSearchAR.dc.html) |
| `HelpCenter/States-EN` | M5-03, M5-09 | [HelpCenter-States-EN.png](screens/m5/HelpCenter-States-EN.png) | [HelpCenterStatesEN.dc.html](artboards/HelpCenterStatesEN.dc.html) |
| `Admin/HelpCenter` | M5-01, M5-09 | [Admin-HelpCenter.png](screens/m5/Admin-HelpCenter.png) | [AdminHelpCenter.dc.html](artboards/AdminHelpCenter.dc.html) |
| `Admin/HelpCenter-Editor` | M5-02 | [Admin-HelpCenter-Editor.png](screens/m5/Admin-HelpCenter-Editor.png) | [AdminArticleEditor.dc.html](artboards/AdminArticleEditor.dc.html) |
| `Admin/HelpCenter-Settings` | M5-06, M5-09 | [Admin-HelpCenter-Settings.png](screens/m5/Admin-HelpCenter-Settings.png) | [AdminHelpCenterSettings.dc.html](artboards/AdminHelpCenterSettings.dc.html) |
| `Admin/Brand-Domains` | M5-07 | [Admin-Brand-Domains.png](screens/m5/Admin-Brand-Domains.png) | [AdminBrandDomains.dc.html](artboards/AdminBrandDomains.dc.html) |

### M6 Telegram

| Artboard | Deliverables | Screen | Source |
|---|---|---|---|
| `Admin/Channels-Telegram` | M6-01, M6-05 | [Admin-Channels-Telegram.png](screens/m6/Admin-Channels-Telegram.png) | [AdminChannelsTelegram.dc.html](artboards/AdminChannelsTelegram.dc.html) |
| `Admin/Ticket-Telegram` | M6-02, M6-03 | [Admin-Ticket-Telegram.png](screens/m6/Admin-Ticket-Telegram.png) | [AdminTicketTelegram.dc.html](artboards/AdminTicketTelegram.dc.html) |
| `Telegram/Chat-EN` | M6-02, M6-03, M6-04 | [Telegram-Chat-EN.png](screens/m6/Telegram-Chat-EN.png) | [TelegramChatEN.dc.html](artboards/TelegramChatEN.dc.html) |
| `Telegram/Chat-AR` | M6-02, M6-03, M6-04 | [Telegram-Chat-AR.png](screens/m6/Telegram-Chat-AR.png) | [TelegramChatAR.dc.html](artboards/TelegramChatAR.dc.html) |

### M7 AI

| Artboard | Deliverables | Screen | Source |
|---|---|---|---|
| `Admin/AI-Providers` | M7-01, M7-02, M7-10 | [Admin-AI-Providers.png](screens/m7/Admin-AI-Providers.png) | [AdminAIProviders.dc.html](artboards/AdminAIProviders.dc.html) |
| `Admin/AI-Knowledge` | M7-03, M7-10 | [Admin-AI-Knowledge.png](screens/m7/Admin-AI-Knowledge.png) | [AdminAIKnowledge.dc.html](artboards/AdminAIKnowledge.dc.html) |
| `Admin/AI-Assistant` | M7-06, M7-08, M7-10 | [Admin-AI-Assistant.png](screens/m7/Admin-AI-Assistant.png) | [AdminAIAssistant.dc.html](artboards/AdminAIAssistant.dc.html) |
| `Admin/Wizard-AI` | M7-10 | [Admin-Wizard-AI.png](screens/m7/Admin-Wizard-AI.png) | [AdminWizardAI.dc.html](artboards/AdminWizardAI.dc.html) |
| `Admin/Ticket-AI` | M7-05, M7-09 | [Admin-Ticket-AI.png](screens/m7/Admin-Ticket-AI.png) | [AdminTicketAI.dc.html](artboards/AdminTicketAI.dc.html) |
| `Widget/AI-EN` | M7-04, M7-06 | [Widget-AI-EN.png](screens/m7/Widget-AI-EN.png) | [WidgetAIEN.dc.html](artboards/WidgetAIEN.dc.html) |
| `Widget/AI-AR` | M7-04, M7-06 | [Widget-AI-AR.png](screens/m7/Widget-AI-AR.png) | [WidgetAIAR.dc.html](artboards/WidgetAIAR.dc.html) |
| `Admin/HelpCenter-ArticleApproval` | M7-03 | [Admin-HelpCenter-ArticleApproval.png](screens/m7/Admin-HelpCenter-ArticleApproval.png) | [AdminArticleApproval.dc.html](artboards/AdminArticleApproval.dc.html) |

### M8 API, webhooks, reports

| Artboard | Deliverables | Screen | Source |
|---|---|---|---|
| `Admin/Developers-ApiKeys` | M8-01, M8-02 | [Admin-Developers-ApiKeys.png](screens/m8/Admin-Developers-ApiKeys.png) | [AdminDevelopersApiKeys.dc.html](artboards/AdminDevelopersApiKeys.dc.html) |
| `Admin/Developers-Webhooks` | M8-03 | [Admin-Developers-Webhooks.png](screens/m8/Admin-Developers-Webhooks.png) | [AdminDevelopersWebhooks.dc.html](artboards/AdminDevelopersWebhooks.dc.html) |
| `Admin/Reports` | M8-04 | [Admin-Reports.png](screens/m8/Admin-Reports.png) | [AdminReports.dc.html](artboards/AdminReports.dc.html) |
| `Admin/System-1.0` | M8-05 | [Admin-System-1.0.png](screens/m8/Admin-System-1.0.png) | [AdminSystemV1.dc.html](artboards/AdminSystemV1.dc.html) |
| `Email/CSAT-EN-AR` | M8-06 | [Email-CSAT-EN-AR.png](screens/m8/Email-CSAT-EN-AR.png) | [EmailCsat.dc.html](artboards/EmailCsat.dc.html) |
| `Widget/CSAT-EN` | M8-06 | [Widget-CSAT-EN.png](screens/m8/Widget-CSAT-EN.png) | [WidgetCsatEN.dc.html](artboards/WidgetCsatEN.dc.html) |
| `Widget/CSAT-AR` | M8-06 | [Widget-CSAT-AR.png](screens/m8/Widget-CSAT-AR.png) | [WidgetCsatAR.dc.html](artboards/WidgetCsatAR.dc.html) |

### M9 Hardening

| Artboard | Deliverables | Screen | Source |
|---|---|---|---|
| `Admin/SignIn-MagicLink` | M9-01 (F6) | [Admin-SignIn-MagicLink.png](screens/m9/Admin-SignIn-MagicLink.png) | [AdminMagicLink.dc.html](artboards/AdminMagicLink.dc.html) |
| `Admin/Shell-SidebarCollapse` | 1.0.2, owner request (DESIGN §6.5) | [Admin-Shell-SidebarCollapse.png](screens/m9/Admin-Shell-SidebarCollapse.png) | [AdminShellSidebarCollapse.dc.html](artboards/AdminShellSidebarCollapse.dc.html) |
| `Admin/SignIn-MagicLink-AR` | M9-01 (F6) | [Admin-SignIn-MagicLink-AR.png](screens/m9/Admin-SignIn-MagicLink-AR.png) | [AdminMagicLinkAR.dc.html](artboards/AdminMagicLinkAR.dc.html) |
| `Admin/Ticket-ContactHistory` | M1-04 follow-up (#237) | [Admin-Ticket-ContactHistory.png](screens/m9/Admin-Ticket-ContactHistory.png) | [AdminTicketContactHistory.dc.html](artboards/AdminTicketContactHistory.dc.html) |
| `Admin/Me-SignInProviders` | 1.0.2, OAuth binding follow-up (ADR 0051) | [Admin-Me-SignInProviders.png](screens/m9/Admin-Me-SignInProviders.png) | [AdminMeSignInProviders.dc.html](artboards/AdminMeSignInProviders.dc.html) |

### M10 Meta channels

| Artboard | Deliverables | Screen | Source |
|---|---|---|---|
| `Admin/Channels-Meta` | M10-07 | [Admin-Channels-Meta.png](screens/m10/Admin-Channels-Meta.png) | [AdminChannelsMeta.dc.html](artboards/AdminChannelsMeta.dc.html) |
| `Admin/Channels-Meta-Account` | M10-07, M10-10 | [Admin-Channels-Meta-Account.png](screens/m10/Admin-Channels-Meta-Account.png) | [AdminChannelsMetaAccount.dc.html](artboards/AdminChannelsMetaAccount.dc.html) |
| `Admin/Ticket-Meta` | M10-06, M10-08 | [Admin-Ticket-Meta.png](screens/m10/Admin-Ticket-Meta.png) | [AdminTicketMeta.dc.html](artboards/AdminTicketMeta.dc.html) |
| `Meta/Chat-EN` | M10-06 | [Meta-Chat-EN.png](screens/m10/Meta-Chat-EN.png) | [MetaChatEN.dc.html](artboards/MetaChatEN.dc.html) |
| `Meta/Chat-AR` | M10-06 | [Meta-Chat-AR.png](screens/m10/Meta-Chat-AR.png) | [MetaChatAR.dc.html](artboards/MetaChatAR.dc.html) |

### M14 Inbox productivity

Drawn for [M14](../completed/M14-inbox-productivity.md#artboards-to-draw), before implementation. Work in progress for 1.1: the canvas section may still change.

| Artboard | Deliverables | Screen | Source |
|---|---|---|---|
| `Admin/ShortcutSheet` | M14-01 | [Admin-ShortcutSheet.png](screens/m14/Admin-ShortcutSheet.png) | [AdminShortcutSheet.dc.html](artboards/AdminShortcutSheet.dc.html) |
| `Admin/Ticket-Snooze` | M14-02 | [Admin-Ticket-Snooze.png](screens/m14/Admin-Ticket-Snooze.png) | [AdminTicketSnooze.dc.html](artboards/AdminTicketSnooze.dc.html) |
| `Admin/Tickets-Bulk` | M14-04 | [Admin-Tickets-Bulk.png](screens/m14/Admin-Tickets-Bulk.png) | [AdminTicketsBulk.dc.html](artboards/AdminTicketsBulk.dc.html) |
| `Admin/CommandPalette` | M14-05 | [Admin-CommandPalette.png](screens/m14/Admin-CommandPalette.png) | [AdminCommandPalette.dc.html](artboards/AdminCommandPalette.dc.html) |
| `Admin/Tickets-Empty` | M14-06 | [Admin-Tickets-Empty.png](screens/m14/Admin-Tickets-Empty.png) | [AdminTicketsEmpty.dc.html](artboards/AdminTicketsEmpty.dc.html) |
| `Admin/Tickets-SortSla` | M14-07 | [Admin-Tickets-SortSla.png](screens/m14/Admin-Tickets-SortSla.png) | [AdminTicketsSortSla.dc.html](artboards/AdminTicketsSortSla.dc.html) |
| `Admin/Ticket-Routing` | M14-08 | [Admin-Ticket-Routing.png](screens/m14/Admin-Ticket-Routing.png) | [AdminTicketRouting.dc.html](artboards/AdminTicketRouting.dc.html) |
| `Admin/Ticket-CompactComposer` | M14-19 | [Admin-Ticket-CompactComposer.png](screens/m14/Admin-Ticket-CompactComposer.png) | [AdminTicketCompactComposer.dc.html](artboards/AdminTicketCompactComposer.dc.html) |
| `Admin/TicketRow-360` | M14-20 | [Admin-TicketRow-360.png](screens/m14/Admin-TicketRow-360.png) | [AdminTicketRow360.dc.html](artboards/AdminTicketRow360.dc.html) |
| `Admin/Tickets-Narrow` | M14-22 | [Admin-Tickets-Narrow.png](screens/m14/Admin-Tickets-Narrow.png) | [AdminTicketsNarrow.dc.html](artboards/AdminTicketsNarrow.dc.html) |
| `Admin/Automation-Routing` | M14-09 | [Admin-Automation-Routing.png](screens/m14/Admin-Automation-Routing.png) | [AdminAutomationRouting.dc.html](artboards/AdminAutomationRouting.dc.html) |
| `Admin/Account-Notifications-Schedule` | M14-11, M14-25 | [Admin-Account-Notifications-Schedule.png](screens/m14/Admin-Account-Notifications-Schedule.png) | [AdminAccountNotificationsSchedule.dc.html](artboards/AdminAccountNotificationsSchedule.dc.html) |
| `Email/NotificationBatch` | M14-10 | [Email-NotificationBatch.png](screens/m14/Email-NotificationBatch.png) | [EmailNotificationBatch.dc.html](artboards/EmailNotificationBatch.dc.html) |
| `Public/Unsubscribe` | M14-11 | [Public-Unsubscribe.png](screens/m14/Public-Unsubscribe.png) | [PublicUnsubscribe.dc.html](artboards/PublicUnsubscribe.dc.html) |
| `Admin/Account-Profile` | M14-12 | [Admin-Account-Profile.png](screens/m14/Admin-Account-Profile.png) | [AdminAccountProfile.dc.html](artboards/AdminAccountProfile.dc.html) |
| `Admin/SetupChecklist` | M14-13 | [Admin-SetupChecklist.png](screens/m14/Admin-SetupChecklist.png) | [AdminSetupChecklist.dc.html](artboards/AdminSetupChecklist.dc.html) |
| `Admin/Composer-Shortcuts` | M14-14, M14-15 | [Admin-Composer-Shortcuts.png](screens/m14/Admin-Composer-Shortcuts.png) | [AdminComposerShortcuts.dc.html](artboards/AdminComposerShortcuts.dc.html) |
| `Admin/Ticketing-FieldFilters` | M14-16, M14-17, M14-26, M14-27 | [Admin-Ticketing-FieldFilters.png](screens/m14/Admin-Ticketing-FieldFilters.png) | [AdminTicketingFieldFilters.dc.html](artboards/AdminTicketingFieldFilters.dc.html) |
| `Admin/Ticketing-Assignment-Idle` | M14-18 | [Admin-Ticketing-Assignment-Idle.png](screens/m14/Admin-Ticketing-Assignment-Idle.png) | [AdminTicketingAssignmentIdle.dc.html](artboards/AdminTicketingAssignmentIdle.dc.html) |
| `Admin/M14-Amendments` | M14-26, M14-28, M14-29 | [Admin-M14-Amendments.png](screens/m14/Admin-M14-Amendments.png) | [AdminM14Amendments.dc.html](artboards/AdminM14Amendments.dc.html) |
| `Admin/Ticket-ListToggle-ReplyTo` | M14-30, M14-31 | [Admin-Ticket-ListToggle-ReplyTo.png](screens/m14/Admin-Ticket-ListToggle-ReplyTo.png) | [AdminTicketListToggleReplyTo.dc.html](artboards/AdminTicketListToggleReplyTo.dc.html) |
| `Admin/Settings-Shell` | M14-21 (sidebar and secondary column superseded by `Admin/UX-Fixes-2026-11`) | [Admin-Settings-Shell.png](screens/m14/Admin-Settings-Shell.png) | [AdminSettingsShell.dc.html](artboards/AdminSettingsShell.dc.html) |
| `Admin/Empty-States` | M14-23 | [Admin-Empty-States.png](screens/m14/Admin-Empty-States.png) | [AdminEmptyStates.dc.html](artboards/AdminEmptyStates.dc.html) |

### M18 Sign-in options

Drawn for [M18](../in-development/M18-sign-in-options.md#design-artboards), before implementation. Work in progress for 1.1: the canvas section may still change.

| Artboard | Deliverables | Screen | Source |
|---|---|---|---|
| `Admin/Login-Passkey` | M18-06 | [Admin-Login-Passkey.png](screens/m18/Admin-Login-Passkey.png) | [AdminLoginPasskey.dc.html](artboards/AdminLoginPasskey.dc.html) |
| `Admin/Login-Providers` | M18-07, M18-08 | [Admin-Login-Providers.png](screens/m18/Admin-Login-Providers.png) | [AdminLoginProviders.dc.html](artboards/AdminLoginProviders.dc.html) |
| `Admin/SecondFactor` | M18-03 | [Admin-SecondFactor.png](screens/m18/Admin-SecondFactor.png) | [AdminSecondFactor.dc.html](artboards/AdminSecondFactor.dc.html) |
| `Admin/Enrol2FA-Choose` | M18-03, M18-06 | [Admin-Enrol2FA-Choose.png](screens/m18/Admin-Enrol2FA-Choose.png) | [AdminEnrol2FAChoose.dc.html](artboards/AdminEnrol2FAChoose.dc.html) |
| `Admin/Profile-Security-Passkeys` | M18-02, M18-06 | [Admin-Profile-Security-Passkeys.png](screens/m18/Admin-Profile-Security-Passkeys.png) | [AdminProfileSecurityPasskeys.dc.html](artboards/AdminProfileSecurityPasskeys.dc.html) |
| `Admin/Profile-Security-SignInMethods` | M18-07 | [Admin-Profile-Security-SignInMethods.png](screens/m18/Admin-Profile-Security-SignInMethods.png) | [AdminProfileSecuritySignInMethods.dc.html](artboards/AdminProfileSecuritySignInMethods.dc.html) |
| `Admin/Settings-Authentication` | M18-01, M18-07, M18-08 | [Admin-Settings-Authentication.png](screens/m18/Admin-Settings-Authentication.png) | [AdminSettingsAuthenticationM18.dc.html](artboards/AdminSettingsAuthenticationM18.dc.html) |
| `Admin/Settings-SSO-M18` | M18-05, M18-09 | [Admin-Settings-SSO-M18.png](screens/m18/Admin-Settings-SSO-M18.png) | [AdminSettingsSSOM18.dc.html](artboards/AdminSettingsSSOM18.dc.html) |
| `Email/SecurityChange-M18` | M18-02, M18-07 | [Email-SecurityChange-M18.png](screens/m18/Email-SecurityChange-M18.png) | [EmailSecurityChangeM18.dc.html](artboards/EmailSecurityChangeM18.dc.html) |
| `Widget/PreChat-Verify` | M18-10 | [Widget-PreChat-Verify.png](screens/m18/Widget-PreChat-Verify.png) | [WidgetPreChatVerify.dc.html](artboards/WidgetPreChatVerify.dc.html) |
| `HelpCenter/WebForm-Verify` | M18-10 | [HelpCenter-WebForm-Verify.png](screens/m18/HelpCenter-WebForm-Verify.png) | [HelpCenterWebFormVerify.dc.html](artboards/HelpCenterWebFormVerify.dc.html) |
| `Admin/Channels-Widget-BotProtection` | M18-10 | [Admin-Channels-Widget-BotProtection.png](screens/m18/Admin-Channels-Widget-BotProtection.png) | [AdminChannelsWidgetBotProtection.dc.html](artboards/AdminChannelsWidgetBotProtection.dc.html) |
| `Admin/AcceptInvite-Providers` | M18-07 | [Admin-AcceptInvite-Providers.png](screens/m18/Admin-AcceptInvite-Providers.png) | [AdminAcceptInviteProviders.dc.html](artboards/AdminAcceptInviteProviders.dc.html) |
| `Admin/UX-Fixes-2026-11` | #451 | [Admin-UX-Fixes-2026-11.png](screens/m18/Admin-UX-Fixes-2026-11.png) | [AdminUxFixes.dc.html](artboards/AdminUxFixes.dc.html) |

## Gallery

The same screens, inline. Large boards are shown at their full canvas size; open the image for detail.

### Foundations

#### `01 Color`

![01 Color](screens/foundations/01-Color.png)

#### `02 Typography`

![02 Typography](screens/foundations/02-Typography.png)

#### `03 Components`

![03 Components](screens/foundations/03-Components.png)


### Applications (first reference screens)

#### `Admin · ticket view`

![Admin · ticket view](screens/applications/Admin-ticket-view.png)

#### `Widget · EN`

![Widget · EN](screens/applications/Widget-EN.png)

#### `Widget · AR (RTL)`

![Widget · AR (RTL)](screens/applications/Widget-AR-RTL.png)

#### `Help center · article`

![Help center · article](screens/applications/Help-center-article.png)


### M0 Skeleton

#### `Admin/Login`

![Admin/Login](screens/m0/Admin-Login.png)

#### `Admin/Login-AR`

![Admin/Login-AR](screens/m0/Admin-Login-AR.png)

#### `Admin/TOTP`

![Admin/TOTP](screens/m0/Admin-TOTP.png)

#### `Admin/Wizard`

![Admin/Wizard](screens/m0/Admin-Wizard.png)

#### `Admin/Settings`

![Admin/Settings](screens/m0/Admin-Settings.png)

#### `Admin/Staff`

![Admin/Staff](screens/m0/Admin-Staff.png)

#### `Admin/System`

![Admin/System](screens/m0/Admin-System.png)

#### `Admin/Enrol2FA`

![Admin/Enrol2FA](screens/m0/Admin-Enrol2FA.png)

#### `Admin/AcceptInvite`

![Admin/AcceptInvite](screens/m0/Admin-AcceptInvite.png)

#### `Admin/PasswordField`

![Admin/PasswordField](screens/m0/Admin-PasswordField.png)

#### `Admin/Wizard-SetupKey`

![Admin/Wizard-SetupKey](screens/m0/Admin-Wizard-SetupKey.png)


### M1 Ticketing core

#### `Admin/Contacts`

![Admin/Contacts](screens/m1/Admin-Contacts.png)

#### `Admin/Contact`

![Admin/Contact](screens/m1/Admin-Contact.png)

#### `Admin/Ticketing`

![Admin/Ticketing](screens/m1/Admin-Ticketing.png)

#### `Admin/Brand`

![Admin/Brand](screens/m1/Admin-Brand.png)

#### `Public/CSAT-EN`

![Public/CSAT-EN](screens/m1/Public-CSAT-EN.png)

#### `Public/CSAT-AR`

![Public/CSAT-AR](screens/m1/Public-CSAT-AR.png)

#### `Admin/Brand-Danger`

![Admin/Brand-Danger](screens/m1/Admin-Brand-Danger.png)

#### `Admin/Ticketing-Assignment`

![Admin/Ticketing-Assignment](screens/m1/Admin-Ticketing-Assignment.png)

#### `Admin/Ticketing-Spam`

![Admin/Ticketing-Spam](screens/m1/Admin-Ticketing-Spam.png)

#### `Admin/Ticketing-Feedback`

![Admin/Ticketing-Feedback](screens/m1/Admin-Ticketing-Feedback.png)

#### `Admin/Ticket-Dialogs`

![Admin/Ticket-Dialogs](screens/m1/Admin-Ticket-Dialogs.png)

#### `Admin/Contact-Dialogs`

![Admin/Contact-Dialogs](screens/m1/Admin-Contact-Dialogs.png)

#### `Admin/Ticketing-Views`

![Admin/Ticketing-Views](screens/m1/Admin-Ticketing-Views.png)

#### `Admin/Ticketing-Priorities`

![Admin/Ticketing-Priorities](screens/m14/Admin-Ticketing-Priorities.png)

#### `Admin/View-Dialogs`

![Admin/View-Dialogs](screens/m1/Admin-View-Dialogs.png)

#### `Admin/Ticket-Tags`

![Admin/Ticket-Tags](screens/m1/Admin-Ticket-Tags.png)


### M2 Email channel

#### `Admin/Email`

![Admin/Email](screens/m2/Admin-Email.png)

#### `Admin/Email-Outgoing`

![Admin/Email-Outgoing](screens/m2/Admin-Email-Outgoing.png)

#### `Admin/Email-Mailbox`

![Admin/Email-Mailbox](screens/m2/Admin-Email-Mailbox.png)

#### `Admin/Ticket-Email`

![Admin/Ticket-Email](screens/m2/Admin-Ticket-Email.png)

#### `Email/Customer-EN-AR`

![Email/Customer-EN-AR](screens/m2/Email-Customer-EN-AR.png)

#### `Admin/Profile-Signature`

![Admin/Profile-Signature](screens/m2/Admin-Profile-Signature.png)


### M3 Automation and SLAs

#### `Admin/Ticketing-BusinessHours`

![Admin/Ticketing-BusinessHours](screens/m3/Admin-Ticketing-BusinessHours.png)

#### `Admin/Ticketing-SLAs`

![Admin/Ticketing-SLAs](screens/m3/Admin-Ticketing-SLAs.png)

#### `Admin/Ticket-SLA`

![Admin/Ticket-SLA](screens/m3/Admin-Ticket-SLA.png)

#### `Admin/Automation-Rules`

![Admin/Automation-Rules](screens/m3/Admin-Automation-Rules.png)

#### `Admin/Rule-Builder`

![Admin/Rule-Builder](screens/m3/Admin-Rule-Builder.png)

#### `Admin/Automation-Macros`

![Admin/Automation-Macros](screens/m3/Admin-Automation-Macros.png)

#### `Admin/Composer-Macros`

![Admin/Composer-Macros](screens/m3/Admin-Composer-Macros.png)

#### `Admin/Notifications`

![Admin/Notifications](screens/m3/Admin-Notifications.png)

#### `Email/Staff-Notification`

![Email/Staff-Notification](screens/m3/Email-Staff-Notification.png)

#### `Admin/Audit-Log`

![Admin/Audit-Log](screens/m3/Admin-Audit-Log.png)


### M4 Widget and realtime

#### `Widget/States-EN`

![Widget/States-EN](screens/m4/Widget-States-EN.png)

#### `Widget/States-AR`

![Widget/States-AR](screens/m4/Widget-States-AR.png)

#### `Widget/Modes-EN`

![Widget/Modes-EN](screens/m4/Widget-Modes-EN.png)

#### `Widget/Modes-AR`

![Widget/Modes-AR](screens/m4/Widget-Modes-AR.png)

#### `Public/WebForm-EN`

![Public/WebForm-EN](screens/m4/Public-WebForm-EN.png)

#### `Public/WebForm-AR`

![Public/WebForm-AR](screens/m4/Public-WebForm-AR.png)

#### `Admin/Channels-Widget`

![Admin/Channels-Widget](screens/m4/Admin-Channels-Widget.png)

#### `Admin/Channels-WebForm`

![Admin/Channels-WebForm](screens/m4/Admin-Channels-WebForm.png)


### M5 Help center

#### `HelpCenter/Home-EN`

![HelpCenter/Home-EN](screens/m5/HelpCenter-Home-EN.png)

#### `HelpCenter/Home-AR`

![HelpCenter/Home-AR](screens/m5/HelpCenter-Home-AR.png)

#### `HelpCenter/Category-EN`

![HelpCenter/Category-EN](screens/m5/HelpCenter-Category-EN.png)

#### `HelpCenter/Category-AR`

![HelpCenter/Category-AR](screens/m5/HelpCenter-Category-AR.png)

#### `HelpCenter/Article-AR`

![HelpCenter/Article-AR](screens/m5/HelpCenter-Article-AR.png)

#### `HelpCenter/Search-EN`

![HelpCenter/Search-EN](screens/m5/HelpCenter-Search-EN.png)

#### `HelpCenter/Search-AR`

![HelpCenter/Search-AR](screens/m5/HelpCenter-Search-AR.png)

#### `HelpCenter/States-EN`

![HelpCenter/States-EN](screens/m5/HelpCenter-States-EN.png)

#### `Admin/HelpCenter`

![Admin/HelpCenter](screens/m5/Admin-HelpCenter.png)

#### `Admin/HelpCenter-Editor`

![Admin/HelpCenter-Editor](screens/m5/Admin-HelpCenter-Editor.png)

#### `Admin/HelpCenter-Settings`

![Admin/HelpCenter-Settings](screens/m5/Admin-HelpCenter-Settings.png)

#### `Admin/Brand-Domains`

![Admin/Brand-Domains](screens/m5/Admin-Brand-Domains.png)


### M6 Telegram

#### `Admin/Channels-Telegram`

![Admin/Channels-Telegram](screens/m6/Admin-Channels-Telegram.png)

#### `Admin/Ticket-Telegram`

![Admin/Ticket-Telegram](screens/m6/Admin-Ticket-Telegram.png)

#### `Telegram/Chat-EN`

![Telegram/Chat-EN](screens/m6/Telegram-Chat-EN.png)

#### `Telegram/Chat-AR`

![Telegram/Chat-AR](screens/m6/Telegram-Chat-AR.png)


### M7 AI

#### `Admin/AI-Providers`

![Admin/AI-Providers](screens/m7/Admin-AI-Providers.png)

#### `Admin/AI-Knowledge`

![Admin/AI-Knowledge](screens/m7/Admin-AI-Knowledge.png)

#### `Admin/AI-Assistant`

![Admin/AI-Assistant](screens/m7/Admin-AI-Assistant.png)

#### `Admin/Wizard-AI`

![Admin/Wizard-AI](screens/m7/Admin-Wizard-AI.png)

#### `Admin/Ticket-AI`

![Admin/Ticket-AI](screens/m7/Admin-Ticket-AI.png)

#### `Widget/AI-EN`

![Widget/AI-EN](screens/m7/Widget-AI-EN.png)

#### `Widget/AI-AR`

![Widget/AI-AR](screens/m7/Widget-AI-AR.png)

#### `Admin/HelpCenter-ArticleApproval`

![Admin/HelpCenter-ArticleApproval](screens/m7/Admin-HelpCenter-ArticleApproval.png)


### M8 API, webhooks, reports

#### `Admin/Developers-ApiKeys`

![Admin/Developers-ApiKeys](screens/m8/Admin-Developers-ApiKeys.png)

#### `Admin/Developers-Webhooks`

![Admin/Developers-Webhooks](screens/m8/Admin-Developers-Webhooks.png)

#### `Admin/Reports`

![Admin/Reports](screens/m8/Admin-Reports.png)

#### `Admin/System-1.0`

![Admin/System-1.0](screens/m8/Admin-System-1.0.png)

#### `Email/CSAT-EN-AR`

![Email/CSAT-EN-AR](screens/m8/Email-CSAT-EN-AR.png)

#### `Widget/CSAT-EN`

![Widget/CSAT-EN](screens/m8/Widget-CSAT-EN.png)

#### `Widget/CSAT-AR`

![Widget/CSAT-AR](screens/m8/Widget-CSAT-AR.png)


### M9 Hardening

#### `Admin/SignIn-MagicLink`

![Admin/SignIn-MagicLink](screens/m9/Admin-SignIn-MagicLink.png)

#### `Admin/Shell-SidebarCollapse`

![Admin/Shell-SidebarCollapse](screens/m9/Admin-Shell-SidebarCollapse.png)

#### `Admin/SignIn-MagicLink-AR`

![Admin/SignIn-MagicLink-AR](screens/m9/Admin-SignIn-MagicLink-AR.png)

#### `Admin/Ticket-ContactHistory`

![Admin/Ticket-ContactHistory](screens/m9/Admin-Ticket-ContactHistory.png)

#### `Admin/Me-SignInProviders`

![Admin/Me-SignInProviders](screens/m9/Admin-Me-SignInProviders.png)

### M10 Meta channels

#### `Admin/Channels-Meta`

![Admin/Channels-Meta](screens/m10/Admin-Channels-Meta.png)

#### `Admin/Channels-Meta-Account`

![Admin/Channels-Meta-Account](screens/m10/Admin-Channels-Meta-Account.png)

#### `Admin/Ticket-Meta`

![Admin/Ticket-Meta](screens/m10/Admin-Ticket-Meta.png)

#### `Meta/Chat-EN`

![Meta/Chat-EN](screens/m10/Meta-Chat-EN.png)

#### `Meta/Chat-AR`

![Meta/Chat-AR](screens/m10/Meta-Chat-AR.png)

### M11 SSO and migration

Drawn 2026-10-13 for [M11](../completed/M11-sso-and-migration.md#artboards-to-draw), before implementation.

#### `Admin/Settings-SSO`

![Admin/Settings-SSO](screens/m11/Admin-Settings-SSO.png)

#### `Admin/Settings-SSO-Connection`

![Admin/Settings-SSO-Connection](screens/m11/Admin-Settings-SSO-Connection.png)

#### `Admin/Login-SSO`

![Admin/Login-SSO](screens/m11/Admin-Login-SSO.png)

#### `Admin/Login-SSO-AR`

![Admin/Login-SSO-AR](screens/m11/Admin-Login-SSO-AR.png)

#### `Admin/Import`

![Admin/Import](screens/m11/Admin-Import.png)

#### `Admin/Import-Wizard`

![Admin/Import-Wizard](screens/m11/Admin-Import-Wizard.png)

#### `Admin/Import-Run`

![Admin/Import-Run](screens/m11/Admin-Import-Run.png)

#### `Admin/Import-FileMapper`

![Admin/Import-FileMapper](screens/m11/Admin-Import-FileMapper.png)

#### `Admin/Ticket-Imported`

![Admin/Ticket-Imported](screens/m11/Admin-Ticket-Imported.png)

### M14 Inbox productivity

Drawn for [M14](../completed/M14-inbox-productivity.md#artboards-to-draw), before implementation. Work in progress for 1.1: the canvas section may still change.

#### `Admin/ShortcutSheet`

![Admin/ShortcutSheet](screens/m14/Admin-ShortcutSheet.png)

#### `Admin/Ticket-Snooze`

![Admin/Ticket-Snooze](screens/m14/Admin-Ticket-Snooze.png)

#### `Admin/Tickets-Bulk`

![Admin/Tickets-Bulk](screens/m14/Admin-Tickets-Bulk.png)

#### `Admin/CommandPalette`

![Admin/CommandPalette](screens/m14/Admin-CommandPalette.png)

#### `Admin/Tickets-Empty`

![Admin/Tickets-Empty](screens/m14/Admin-Tickets-Empty.png)

#### `Admin/Tickets-SortSla`

![Admin/Tickets-SortSla](screens/m14/Admin-Tickets-SortSla.png)

#### `Admin/Ticket-Routing`

![Admin/Ticket-Routing](screens/m14/Admin-Ticket-Routing.png)

#### `Admin/Ticket-CompactComposer`

![Admin/Ticket-CompactComposer](screens/m14/Admin-Ticket-CompactComposer.png)

#### `Admin/TicketRow-360`

![Admin/TicketRow-360](screens/m14/Admin-TicketRow-360.png)

#### `Admin/Tickets-Narrow`

![Admin/Tickets-Narrow](screens/m14/Admin-Tickets-Narrow.png)

#### `Admin/Automation-Routing`

![Admin/Automation-Routing](screens/m14/Admin-Automation-Routing.png)

#### `Admin/Account-Notifications-Schedule`

![Admin/Account-Notifications-Schedule](screens/m14/Admin-Account-Notifications-Schedule.png)

#### `Email/NotificationBatch`

![Email/NotificationBatch](screens/m14/Email-NotificationBatch.png)

#### `Public/Unsubscribe`

![Public/Unsubscribe](screens/m14/Public-Unsubscribe.png)

#### `Admin/Account-Profile`

![Admin/Account-Profile](screens/m14/Admin-Account-Profile.png)

#### `Admin/SetupChecklist`

![Admin/SetupChecklist](screens/m14/Admin-SetupChecklist.png)

#### `Admin/Composer-Shortcuts`

![Admin/Composer-Shortcuts](screens/m14/Admin-Composer-Shortcuts.png)

#### `Admin/Ticketing-FieldFilters`

![Admin/Ticketing-FieldFilters](screens/m14/Admin-Ticketing-FieldFilters.png)

#### `Admin/Ticketing-Assignment-Idle`

![Admin/Ticketing-Assignment-Idle](screens/m14/Admin-Ticketing-Assignment-Idle.png)

#### `Admin/M14-Amendments`

![Admin/M14-Amendments](screens/m14/Admin-M14-Amendments.png)

#### `Admin/Settings-Shell`

> Superseded by `Admin/UX-Fixes-2026-11` (see the end of this file) for the sidebar and the Settings navigation: Settings is a tree in the main sidebar and has no second column.

![Admin/Settings-Shell](screens/m14/Admin-Settings-Shell.png)

#### `Admin/Empty-States`

![Admin/Empty-States](screens/m14/Admin-Empty-States.png)

### M18 Sign-in options

Drawn for [M18](../in-development/M18-sign-in-options.md#design-artboards), before implementation. Work in progress for 1.1: the canvas section may still change.

#### `Admin/Login-Passkey`

![Admin/Login-Passkey](screens/m18/Admin-Login-Passkey.png)

#### `Admin/Login-Providers`

![Admin/Login-Providers](screens/m18/Admin-Login-Providers.png)

#### `Admin/SecondFactor`

![Admin/SecondFactor](screens/m18/Admin-SecondFactor.png)

#### `Admin/Enrol2FA-Choose`

![Admin/Enrol2FA-Choose](screens/m18/Admin-Enrol2FA-Choose.png)

#### `Admin/Profile-Security-Passkeys`

![Admin/Profile-Security-Passkeys](screens/m18/Admin-Profile-Security-Passkeys.png)

#### `Admin/Profile-Security-SignInMethods`

![Admin/Profile-Security-SignInMethods](screens/m18/Admin-Profile-Security-SignInMethods.png)

#### `Admin/Settings-Authentication`

![Admin/Settings-Authentication](screens/m18/Admin-Settings-Authentication.png)

#### `Admin/Settings-SSO-M18`

![Admin/Settings-SSO-M18](screens/m18/Admin-Settings-SSO-M18.png)

#### `Email/SecurityChange-M18`

![Email/SecurityChange-M18](screens/m18/Email-SecurityChange-M18.png)

#### `Widget/PreChat-Verify`

![Widget/PreChat-Verify](screens/m18/Widget-PreChat-Verify.png)

#### `HelpCenter/WebForm-Verify`

![HelpCenter/WebForm-Verify](screens/m18/HelpCenter-WebForm-Verify.png)

#### `Admin/Channels-Widget-BotProtection`

![Admin/Channels-Widget-BotProtection](screens/m18/Admin-Channels-Widget-BotProtection.png)

#### `Admin/AcceptInvite-Providers`

![Admin/AcceptInvite-Providers](screens/m18/Admin-AcceptInvite-Providers.png)

### UX fixes, 2026-11

Built from [`Admin/UX-Fixes-2026-11`](artboards/AdminUxFixes.dc.html) (issue #451). It supersedes the Settings secondary column of `Admin/Settings-Shell` (M14-21): Settings, Tickets, Contacts and Help center are one tree in the main sidebar, with an icon on every entry. It also defines the Statuses table, the widget live preview by mode, the collapsed-sidebar flyout and the page not found.

#### `Admin/UX-Fixes-2026-11`

![Admin/UX-Fixes-2026-11](screens/m18/Admin-UX-Fixes-2026-11.png)

### M21 Customer portal

Customers sign in to a brand's help center by an emailed link and read their tickets there ([M21 plan](../completed/M21-customer-portal.md)). The new-ticket form and the header links have no board of their own: they are drawn on `HelpCenter/Portal-Ticket` and `HelpCenter/Portal-SignIn`.

| Artboard | Deliverables | Screen | Source |
|---|---|---|---|
| `HelpCenter/Portal-SignIn` | M21-02 | [HelpCenter-Portal-SignIn.png](screens/m21/HelpCenter-Portal-SignIn.png) | [HelpCenterPortalSignIn.dc.html](artboards/HelpCenterPortalSignIn.dc.html) |
| `HelpCenter/Portal-Tickets` | M21-03, M21-05 | [HelpCenter-Portal-Tickets.png](screens/m21/HelpCenter-Portal-Tickets.png) | [HelpCenterPortalTickets.dc.html](artboards/HelpCenterPortalTickets.dc.html) |
| `HelpCenter/Portal-Ticket` | M21-03, M21-04, M21-05 | [HelpCenter-Portal-Ticket.png](screens/m21/HelpCenter-Portal-Ticket.png) | [HelpCenterPortalTicket.dc.html](artboards/HelpCenterPortalTicket.dc.html) |
| `Admin/Portal-Settings` | M21-06 | [Admin-Portal-Settings.png](screens/m21/Admin-Portal-Settings.png) | [AdminPortalSettings.dc.html](artboards/AdminPortalSettings.dc.html) |
| `Email/Customer-ViewTicket` | M21-07 | [Email-Customer-ViewTicket.png](screens/m21/Email-Customer-ViewTicket.png) | [EmailCustomerViewTicket.dc.html](artboards/EmailCustomerViewTicket.dc.html) |

### M23 Contact fields

Custom fields on contacts, the Country type, options with codes and a brand's own name for Customer id ([M23 plan](../completed/M23-contact-fields.md)). The pilgrim fields on the boards are an example of what one brand can set up.

| Artboard | Deliverables | Screen | Source |
|---|---|---|---|
| `Admin/Contact-Form` | M23-01, M23-03, M23-05 | [Admin-Contact-Form.png](screens/m23/Admin-Contact-Form.png) | [AdminContactForm.dc.html](artboards/AdminContactForm.dc.html) |
| `Admin/Ticketing-ContactFields` | M23-02, M23-03, M23-04 | [Admin-Ticketing-ContactFields.png](screens/m23/Admin-Ticketing-ContactFields.png) | [AdminTicketingContactFields.dc.html](artboards/AdminTicketingContactFields.dc.html) |

### M17 Languages and the installable app

The customer languages of release 1.11, the installable app of 1.12 and the phone layouts of 1.13 ([M17 plan](../in-development/M17-apps-and-languages.md)). French and Persian texts on the boards are samples, not reviewed translations.

| Artboard | Deliverables | Screen | Source |
|---|---|---|---|
| `Admin/Brand-Languages` | M17-01 | [Admin-Brand-Languages.png](screens/m17/Admin-Brand-Languages.png) | [AdminBrandLanguages.dc.html](artboards/AdminBrandLanguages.dc.html) |
| `Admin/Translated-Texts` | M17-10 | [Admin-Translated-Texts.png](screens/m17/Admin-Translated-Texts.png) | [AdminTranslatedTexts.dc.html](artboards/AdminTranslatedTexts.dc.html) |
| `Admin/HelpCenter-ArticleLanguages` | M17-04 | [Admin-HelpCenter-ArticleLanguages.png](screens/m17/Admin-HelpCenter-ArticleLanguages.png) | [AdminHelpCenterArticleLanguages.dc.html](artboards/AdminHelpCenterArticleLanguages.dc.html) |
| `HC/LanguageSwitcher` | M17-01 | [HC-LanguageSwitcher.png](screens/m17/HC-LanguageSwitcher.png) | [HelpCenterLanguageSwitcher.dc.html](artboards/HelpCenterLanguageSwitcher.dc.html) |
| `HC/Article-FA` | M17-03 | [HC-Article-FA.png](screens/m17/HC-Article-FA.png) | [HelpCenterArticleFA.dc.html](artboards/HelpCenterArticleFA.dc.html) |
| `Widget/Locale-FA` | M17-01, M17-03 | [Widget-Locale-FA.png](screens/m17/Widget-Locale-FA.png) | [WidgetLocaleFA.dc.html](artboards/WidgetLocaleFA.dc.html) |
| `Admin/Me-InstallApp` | M17-06 | [Admin-Me-InstallApp.png](screens/m17/Admin-Me-InstallApp.png) | [AdminMeInstallApp.dc.html](artboards/AdminMeInstallApp.dc.html) |
| `Admin/Me-Devices` | M17-06, M17-08 | [Admin-Me-Devices.png](screens/m17/Admin-Me-Devices.png) | [AdminMeDevices.dc.html](artboards/AdminMeDevices.dc.html) |
| `Admin/InstalledApp` | M17-06, M17-08 | [Admin-InstalledApp.png](screens/m17/Admin-InstalledApp.png) | [AdminInstalledApp.dc.html](artboards/AdminInstalledApp.dc.html) |
| `Admin/Mobile-TicketList` | M17-07 | [Admin-Mobile-TicketList.png](screens/m17/Admin-Mobile-TicketList.png) | [AdminMobileTicketList.dc.html](artboards/AdminMobileTicketList.dc.html) |
| `Admin/Mobile-Ticket` | M17-07 | [Admin-Mobile-Ticket.png](screens/m17/Admin-Mobile-Ticket.png) | [AdminMobileTicket.dc.html](artboards/AdminMobileTicket.dc.html) |
| `Admin/Mobile-Composer` | M17-07 | [Admin-Mobile-Composer.png](screens/m17/Admin-Mobile-Composer.png) | [AdminMobileComposer.dc.html](artboards/AdminMobileComposer.dc.html) |
| `Admin/Mobile-Details` | M17-07 | [Admin-Mobile-Details.png](screens/m17/Admin-Mobile-Details.png) | [AdminMobileDetails.dc.html](artboards/AdminMobileDetails.dc.html) |
| `Admin/Mobile-Tabs` | M17-07 | [Admin-Mobile-Tabs.png](screens/m17/Admin-Mobile-Tabs.png) | [AdminMobileTabs.dc.html](artboards/AdminMobileTabs.dc.html) |
| `Admin/Mobile-LargeScreenOnly` | M17-07 | [Admin-Mobile-LargeScreenOnly.png](screens/m17/Admin-Mobile-LargeScreenOnly.png) | [AdminMobileLargeScreenOnly.dc.html](artboards/AdminMobileLargeScreenOnly.dc.html) |
| `Admin/System-AppName` | M17-11 | [Admin-System-AppName.png](screens/m17/Admin-System-AppName.png) | [AdminSystemAppName.dc.html](artboards/AdminSystemAppName.dc.html) |

### M24 Connected systems

A customer's shop orders beside their ticket and in the assistant's answers, the email code that proves an address in the chat, and the WordPress plugin ([M24 plan](../completed/M24-connected-systems.md)). The WordPress board follows WordPress's own look, not DESIGN.md.

| Artboard | Deliverables | Screen | Source |
|---|---|---|---|
| `Admin/Connections` | M24-07 | [Admin-Connections.png](screens/m24/Admin-Connections.png) | [AdminConnections.dc.html](artboards/AdminConnections.dc.html) |
| `Admin/Connection-Setup` | M24-02 to M24-07 | [Admin-Connection-Setup.png](screens/m24/Admin-Connection-Setup.png) | [AdminConnectionSetup.dc.html](artboards/AdminConnectionSetup.dc.html) |
| `Admin/Ticket-CustomerRecords` | M24-08 | [Admin-Ticket-CustomerRecords.png](screens/m24/Admin-Ticket-CustomerRecords.png) | [AdminTicketCustomerRecords.dc.html](artboards/AdminTicketCustomerRecords.dc.html) |
| `Widget/AI-Record-Answer-EN` | M24-09, M24-13 | [Widget-AI-Record-Answer-EN.png](screens/m24/Widget-AI-Record-Answer-EN.png) | [WidgetRecordAnswerEN.dc.html](artboards/WidgetRecordAnswerEN.dc.html) |
| `Widget/AI-Record-Answer-AR` | M24-09, M24-13 | [Widget-AI-Record-Answer-AR.png](screens/m24/Widget-AI-Record-Answer-AR.png) | [WidgetRecordAnswerAR.dc.html](artboards/WidgetRecordAnswerAR.dc.html) |
| `Email/Widget-Code` | M24-13 | [Email-Widget-Code.png](screens/m24/Email-Widget-Code.png) | [EmailWidgetCode.dc.html](artboards/EmailWidgetCode.dc.html) |
| `WordPress/Settings` | M24-10 | [WordPress-Settings.png](screens/m24/WordPress-Settings.png) | [WordPressSettings.dc.html](artboards/WordPressSettings.dc.html) |

#### `HelpCenter/Portal-SignIn`

![HelpCenter/Portal-SignIn](screens/m21/HelpCenter-Portal-SignIn.png)

#### `Email/Customer-ViewTicket`

![Email/Customer-ViewTicket](screens/m21/Email-Customer-ViewTicket.png)
