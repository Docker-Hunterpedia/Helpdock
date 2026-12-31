import { CUSTOMER_LOCALES } from '@helpdock/i18n/registry';
import { pgEnum } from 'drizzle-orm/pg-core';

/**
 * Where an outbound webhook delivery stands (M8-03). `pending` until an
 * attempt succeeds or the retries run out; `skipped` when the endpoint was
 * removed or switched off before it could be sent.
 */
export const webhookDeliveryStatusEnum = pgEnum('webhook_delivery_status', [
  'pending',
  'succeeded',
  'failed',
  'skipped',
]);

/**
 * Every customer language (M17-01). The staff app's columns are narrower:
 * `users.locale` allows `en` and `ar` only.
 */
export const localeEnum = pgEnum('locale', CUSTOMER_LOCALES);

/** Staff account state (DOMAIN-RULES §12). */
export const userStatusEnum = pgEnum('user_status', ['invited', 'active', 'deactivated']);

/** Brand state. `deleting` is the 30-day grace window of DOMAIN-RULES §11. */
export const brandStatusEnum = pgEnum('brand_status', ['active', 'deleting', 'deleted']);

/** One role per user per brand (DOMAIN-RULES §1.2). */
export const brandRoleEnum = pgEnum('brand_role', ['admin', 'team_leader', 'agent', 'viewer']);

/** The principal kinds of DOMAIN-RULES §1.1, as recorded on an audit row. */
export const actorTypeEnum = pgEnum('actor_type', [
  'staff',
  'visitor',
  'apikey',
  'system',
  'customer',
]);

/** What a brand hostname is for (ARCHITECTURE §5). */
export const brandDomainKindEnum = pgEnum('brand_domain_kind', ['helpcenter', 'widget_origin']);

/**
 * How a contact can be reached, and how Helpdock recognises them again
 * (DOMAIN-RULES §4.4). `external` is the brand's own user id, carried by a
 * signed identity; `visitor` is the id the widget issues on first load.
 */
export const contactIdentityKindEnum = pgEnum('contact_identity_kind', [
  'email',
  'phone',
  'telegram',
  'visitor',
  'external',
  'whatsapp',
  'messenger',
  'instagram',
]);

/**
 * Why two contacts were suggested as one person (M1-13). The five identifier
 * kinds are "they share this identifier, and one side of the match is not
 * verified" (DOMAIN-RULES §4.4); `similar_name` is "filed under the same
 * account, with names that read alike", which no identifier proves either way.
 */
export const contactDuplicateReasonEnum = pgEnum('contact_duplicate_reason', [
  'email',
  'phone',
  'telegram',
  'visitor',
  'external',
  'similar_name',
  'whatsapp',
  'messenger',
  'instagram',
]);

/**
 * How a CC came to be on a ticket (DOMAIN-RULES §2.5): an agent added it, it
 * was on the `Cc:` line of an inbound email (M2), or a ticket merge brought
 * the secondary's contact along (M1-09, DOMAIN-RULES §2.4), or a customer
 * replied on a coworker's ticket in the portal (M21-04), which is the one source
 * that never counts toward the portal audience.
 */
export const ticketParticipantSourceEnum = pgEnum('ticket_participant_source', [
  'agent',
  'email',
  'merge',
  'import',
  'portal',
]);

/** What became of a possible-duplicate suggestion (DOMAIN-RULES §4.4). */
export const contactDuplicateStatusEnum = pgEnum('contact_duplicate_status', [
  'open',
  'dismissed',
  'merged',
]);

/**
 * The four system states of DOMAIN-RULES §2.1. Every status maps to one of
 * them, so SLA maths and reports stay the same however a brand names its
 * statuses.
 */
export const ticketSystemStateEnum = pgEnum('ticket_system_state', [
  'open',
  'on_hold',
  'escalated',
  'closed',
]);

/** REQUIREMENTS §4.1. The labels shown to people are editable; these keys are not. */
export const ticketPriorityEnum = pgEnum('ticket_priority', ['low', 'medium', 'high', 'urgent']);

/** Where a ticket or one of its messages came from (REQUIREMENTS §4.1). */
export const ticketChannelEnum = pgEnum('ticket_channel', [
  'email',
  'chat',
  'telegram',
  'form',
  'api',
  'manual',
  'whatsapp',
  'messenger',
  'instagram',
  'portal',
]);

/**
 * What a row in the thread is. `public` reaches the contact, `note` never
 * leaves the desk, `system` is the trail the thread shows inline, and `ai` is a
 * model-written answer (DOMAIN-RULES §2, §9).
 */
export const ticketMessageKindEnum = pgEnum('ticket_message_kind', [
  'public',
  'note',
  'system',
  'ai',
]);

/**
 * Who wrote a message. Close to {@link actorTypeEnum} but not the same list: a
 * message is written by a *contact*, while an audit row is written by whatever
 * principal made the request, which may be a visitor with no contact yet.
 */
export const messageAuthorTypeEnum = pgEnum('message_author_type', [
  'staff',
  'contact',
  'system',
  'ai',
]);

/** M3-06: a reply with placeholders, or the same plus actions. */
export const cannedResponseKindEnum = pgEnum('canned_response_kind', ['canned', 'macro']);

/** "Every state change with who/when/via what (UI, rule, API, AI)" — REQUIREMENTS §4.1. */
export const activityViaEnum = pgEnum('activity_via', [
  'ui',
  'rule',
  'api',
  'ai',
  'system',
  'bulk',
  'bulk_undo',
  'portal',
]);

/**
 * The hue a status badge is drawn in: exactly the five status names of DESIGN
 * §2.1, because "a new meaning gets a shape or an icon, not a color". A key
 * rather than a hex value, so a theme change never has to rewrite rows and a
 * brand cannot smuggle a sixth colour in through a status name.
 */
export const statusColorEnum = pgEnum('status_color', [
  'success',
  'warning',
  'danger',
  'info',
  'escalated',
]);

/**
 * What an attachment is, which decides what the media pipeline does to it
 * (ARCHITECTURE §9). `audio` is read against the brand's **voice** policy;
 * REQUIREMENTS §4.6 names the control and the pipeline names the bytes.
 */
export const attachmentKindEnum = pgEnum('attachment_kind', ['image', 'video', 'audio', 'file']);

/**
 * Where an attachment is in the pipeline. `ready` is the only state a presigned
 * download is issued for, because it is the only one whose bytes have been
 * sniffed, re-encoded and scanned.
 */
export const attachmentStatusEnum = pgEnum('attachment_status', [
  'pending',
  'processing',
  'ready',
  'rejected',
  'infected',
]);

/** The outcome of the optional ClamAV pass (ARCHITECTURE §9, §17). */
export const attachmentScanStatusEnum = pgEnum('attachment_scan_status', [
  'skipped',
  'clean',
  'infected',
  'error',
]);

/**
 * Who uploaded an attachment. Narrower than {@link messageAuthorTypeEnum}: an
 * AI writes text and uploads nothing in v1 (AGENTS.md).
 */
export const attachmentUploaderTypeEnum = pgEnum('attachment_uploader_type', [
  'staff',
  'contact',
  'system',
]);

/**
 * Why an attachment was refused. A closed vocabulary, because the value is
 * returned to the client and written to the log: a tool's stderr would carry
 * the worker's paths and the name of every binary on it.
 */
export const attachmentRejectReasonEnum = pgEnum('attachment_reject_reason', [
  'mime_mismatch',
  'mime_not_allowed',
  'kind_disabled',
  'too_large',
  'object_missing',
  'unreadable',
  'timeout',
  'scan_error',
  'infected',
  'processing_failed',
]);

/**
 * The eight tints a tag may be drawn in (DESIGN §6.2): the four status tints a
 * tag is allowed to borrow, and four steps of the warm neutral ramp. The danger
 * tint is deliberately absent — red means "breached" or "destructive" on this
 * desk, and a tag a brand invents must never be able to claim it.
 *
 * A key rather than a hex value, for the reason {@link statusColorEnum} gives:
 * a theme change never rewrites rows, and a brand cannot smuggle a ninth colour
 * in through a tag name.
 */
export const tagColorEnum = pgEnum('tag_color', [
  'info',
  'success',
  'warning',
  'escalated',
  'sand',
  'stone',
  'clay',
  'bark',
]);

/** What a custom field hangs off (REQUIREMENTS §4.1). */
export const customFieldTargetEnum = pgEnum('custom_field_target', [
  'ticket',
  'contact',
  'account',
]);

/**
 * The field types of REQUIREMENTS §4.1 and M14-27. The list is closed: every type has
 * a validator in `@helpdock/schemas/custom-fields` and an editor in the admin,
 * so a seventh is a deliberate change in three places rather than a row a brand
 * can write.
 */
export const customFieldTypeEnum = pgEnum('custom_field_type', [
  'text',
  'number',
  'date',
  'select',
  'multi_select',
  'checkbox',
  'long_text',
  'link',
  'email',
  'person',
  // M23-03. Added by 0083; a new value cannot be used in that migration's transaction.
  'country',
]);

/**
 * What a block-list row matches (M1-11). Three are contact identifier kinds,
 * stored as `contact_identities` stores them, so an inbound message is matched
 * on the value its channel already normalised; `domain` matches every address
 * at that domain or below it.
 */
export const blockedSenderKindEnum = pgEnum('blocked_sender_kind', [
  'email',
  'domain',
  'phone',
  'telegram',
  'whatsapp',
  'messenger',
  'instagram',
]);

/**
 * How a department hands new tickets out (M1-07, REQUIREMENTS §4.1). `manual`
 * leaves them unassigned; the other two run the rotation of
 * `apps/api/src/assignment/rotation.ts`.
 */
export const assignmentModeEnum = pgEnum('assignment_mode', [
  'manual',
  'round_robin',
  'skill_based',
]);

/**
 * What happens to a ticket whose assignee can no longer work it — deactivated,
 * removed from the brand, or moved out of its department (DOMAIN-RULES §12).
 */
export const onUnassignEnum = pgEnum('on_unassign', ['round_robin', 'leave_unassigned']);

/**
 * The seeded default views of REQUIREMENTS §4.1 (M1-05). `department_open` is
 * "All open" for one department, one row per department of the brand.
 */
export const ticketViewBuiltInEnum = pgEnum('ticket_view_built_in', [
  'my_open',
  'unassigned',
  'overdue',
  'department_open',
  'escalated',
  'snoozed',
]);

/**
 * M2-05. What an outbound email is: an agent's public reply, or one of the two
 * auto-replies of M2-06. The auto-replies are at most one per ticket each.
 */
export const emailDeliveryKindEnum = pgEnum('email_delivery_kind', [
  'reply',
  'acknowledgment',
  'out_of_hours',
  // M4-08: a widget conversation sent to the address the visitor typed.
  'transcript',
  // M8-06: the satisfaction survey sent on close, one per survey.
  'csat',
]);

/**
 * M8-06. Where a satisfaction answer came from: the rating page a link opens,
 * the widget's inline card, a Telegram button or the customer portal (M21-04). A Telegram tap records the
 * score alone and leaves the link open for a comment (`Telegram/Chat-EN`).
 */
export const csatAnswerChannelEnum = pgEnum('csat_answer_channel', [
  'link',
  'widget',
  'telegram',
  'import',
  'portal',
]);

/**
 * Where an outbound email is. `failed` is the dead-letter state an Admin sees
 * under Channels › Outgoing email › Failed sends; `discarded` is one they gave
 * up on, which the thread still shows as not delivered.
 */
export const emailDeliveryStatusEnum = pgEnum('email_delivery_status', [
  'queued',
  'sent',
  'failed',
  'discarded',
]);

/**
 * How a mailbox collects its mail (M2-02, M2-03): Helpdock signs in and polls,
 * or a provider posts each message to `/internal/inbound-parse/*`.
 */
export const mailboxMethodEnum = pgEnum('mailbox_method', ['imap', 'inbound_parse']);

/** `tls` is implicit TLS (port 993); `starttls` upgrades a plain connection (143). */
export const mailboxSecurityEnum = pgEnum('mailbox_security', ['tls', 'starttls']);

/**
 * What an agent sees of a remote `<img>` in customer mail (M2-07, REQUIREMENTS
 * §5.1): nothing until they ask, or everything at once through the image proxy.
 */
export const remoteImagePolicyEnum = pgEnum('remote_image_policy', ['block', 'proxy']);
/** The clocks of DOMAIN-RULES §3.1 and §3.5 (M3-02). */
export const slaClockKindEnum = pgEnum('sla_clock_kind', [
  'first_response',
  'next_response',
  'resolution',
]);

/** Business hours, or every minute of every day (M3-02). */
export const slaTimeModeEnum = pgEnum('sla_time_mode', ['business', 'calendar']);

/**
 * Why a clock stopped without being met or breached (M3-02): the ticket was
 * merged (§2.4), no policy applies any more, the ticket closed before this
 * clock was satisfied, or it was closed as spam.
 */
export const slaStopReasonEnum = pgEnum('sla_stop_reason', [
  'merged',
  'no_policy',
  'closed',
  'excluded',
]);

/** What recorded a breach: the due time passing, or a recompute that used the target up (§3.3). */
export const slaBreachCauseEnum = pgEnum('sla_breach_cause', ['timer', 'change']);

/**
 * The six things staff are told about (REQUIREMENTS §4.9, M3-07). The same
 * list keys the preference matrix on `notification_prefs`.
 */
export const notificationKindEnum = pgEnum('notification_kind', [
  'assigned',
  'replied',
  'mentioned',
  'sla_warning',
  'sla_breached',
  'escalated',
  'snooze_ended',
]);

/**
 * M14-10. Where one notification's email is (DOMAIN-RULES §20). Null on a row
 * made without email, and on rows from before M14-10. A `skipped_*` row is
 * never sent later; `withdrawn` is reserved for M14-03 (an undone bulk change).
 */
export const notificationEmailStateEnum = pgEnum('notification_email_state', [
  'pending',
  'sent',
  'skipped_read',
  'skipped_paused',
  'skipped_off',
  'skipped_scope',
  'skipped_failed',
  'skipped_unconfigured',
  'withdrawn',
]);

/** M14-10. A person's email schedule: Right away (paced), hourly, daily, or none. */
export const notificationEmailScheduleEnum = pgEnum('notification_email_schedule', [
  'immediate',
  'hourly',
  'daily',
  'off',
]);

/** M14-10. What made a batch: Right away pacing, or a digest tick. */
export const notificationEmailBatchKindEnum = pgEnum('notification_email_batch_kind', [
  'immediate',
  'hourly',
  'daily',
]);

/** M14-10. `empty` is a batch whose every row failed the send-time re-check. */
export const notificationEmailBatchStatusEnum = pgEnum('notification_email_batch_status', [
  'pending',
  'sent',
  'empty',
  'failed',
]);

/** M5-01. Where one language of an article is in its life (REQUIREMENTS §4.5). */
export const hcArticleStatusEnum = pgEnum('hc_article_status', [
  'draft',
  'scheduled',
  'published',
  'archived',
]);

/** M5-09. Who may read one language of an article (DOMAIN-RULES §5). */
export const hcVisibilityEnum = pgEnum('hc_visibility', ['public', 'internal']);

/** M5-09. Who may read a brand's help center at all. */
export const hcAccessEnum = pgEnum('hc_access', ['public', 'internal_only']);

/** M5-05. Where a help center search was typed, for the search log. */
export const hcSearchSourceEnum = pgEnum('hc_search_source', ['help_center', 'widget']);

/** M5-02. An article image's way through the media pipeline. */
/** What an image in `hc_media` is for (M5-06): logos and favicons are scaled to 512 px. */
export const hcMediaPurposeEnum = pgEnum('hc_media_purpose', ['article', 'logo', 'favicon']);

export const hcMediaStatusEnum = pgEnum('hc_media_status', [
  'pending',
  'processing',
  'ready',
  'rejected',
]);

/** M7-01. How one AI call ended: answered, failed at the provider, or refused before it was sent. */
export const aiCallStatusEnum = pgEnum('ai_call_status', ['ok', 'error', 'refused']);

/** M7-08. The two budget windows of a brand (REQUIREMENTS §4.7). */
export const aiBudgetPeriodEnum = pgEnum('ai_budget_period', ['day', 'month']);

/** M7-08. 80 % of a window spent, or all of it. */
export const aiBudgetLevelEnum = pgEnum('ai_budget_level', ['warning', 'exceeded']);

/** M7-02, M7-03. Where a brand's knowledge comes from (REQUIREMENTS §4.7). */
export const knowledgeSourceKindEnum = pgEnum('knowledge_source_kind', [
  'article',
  'file',
  'crawl',
  'notion',
  'gdrive',
]);

/** M7-03. Where a source is in its sync. */
export const knowledgeSyncStatusEnum = pgEnum('knowledge_sync_status', [
  'idle',
  'queued',
  'syncing',
  'ok',
  'failed',
]);

/**
 * M7-03. When a source syncs on its own: `automatic` for articles (on
 * publish) and files (on upload), a daily or weekly run in the brand's zone
 * for crawls, Notion and Drive, or only when someone presses "Sync now".
 */
export const knowledgeSyncScheduleEnum = pgEnum('knowledge_sync_schedule', [
  'automatic',
  'daily',
  'weekly',
  'manual',
]);

/** M7-03. A line of a source's sync log: `done` closes a run. */
export const knowledgeLogLevelEnum = pgEnum('knowledge_log_level', [
  'info',
  'warn',
  'error',
  'done',
]);

/**
 * M7-02. Whether retrieval may rank by vector (DOMAIN-RULES §8). Only `ready`
 * serves vectors; `reindexing` falls back to full text.
 */
export const embeddingStatusEnum = pgEnum('embedding_status', [
  'unconfigured',
  'reindexing',
  'ready',
]);

/**
 * Where an agent's reply to a Telegram chat is (M6-02). `failed` is a reply
 * the last attempt could not deliver; an agent puts it back with Retry.
 */
export const telegramDeliveryStatusEnum = pgEnum('telegram_delivery_status', [
  'queued',
  'sent',
  'failed',
]);

/** M7-05: where an article drafted from a ticket stands with its reviewer. */
export const articleProposalStatusEnum = pgEnum('article_proposal_status', [
  'waiting',
  'approved',
  'rejected',
]);

/** M7-09: a voice note's transcription job. */
export const transcriptStatusEnum = pgEnum('transcript_status', ['pending', 'done', 'failed']);

/** M10-01: the three products of the Graph API a brand connects (ADR 0025). */
export const metaPlatformEnum = pgEnum('meta_platform', ['whatsapp', 'messenger', 'instagram']);

/**
 * M10-01: where a connected account stands. `token_expired` is a token Graph
 * refuses (`meta.health` or a send found it dead) and `unsubscribed` an app
 * Graph no longer posts webhooks for; an Admin fixes either from Channels.
 */
export const metaAccountStatusEnum = pgEnum('meta_account_status', [
  'connected',
  'token_expired',
  'unsubscribed',
]);

/**
 * M10-01: what the pasted token is, which decides whether it expires and how
 * it is checked: a system-user token (WhatsApp) and a Page token (Messenger)
 * do not expire, an Instagram user token lives 60 days and is refreshed.
 */
export const metaTokenKindEnum = pgEnum('meta_token_kind', [
  'system_user',
  'page',
  'instagram_user',
]);

/**
 * M10-01: where an agent's reply to a Meta customer is. Past `sent` the
 * platform's own reports move it forward, never back; `refused` is a reply the
 * reply window forbade, which no retry fixes, and `failed` one the last
 * attempt could not deliver.
 */
export const metaDeliveryStatusEnum = pgEnum('meta_delivery_status', [
  'queued',
  'sent',
  'delivered',
  'read',
  'failed',
  'refused',
]);

export const importSourceEnum = pgEnum('import_source', [
  'zendesk',
  'freshdesk',
  'zohodesk',
  'helpscout',
  'intercom',
  'gorgias',
  'zammad',
  'front',
  'file',
]);
export const importModeEnum = pgEnum('import_mode', ['full', 'delta']);
export const importStatusEnum = pgEnum('import_status', [
  'draft',
  'connecting',
  'extracting',
  'awaiting_mapping',
  'dry_run',
  'ready',
  'loading',
  'finishing',
  'completed',
  'failed',
  'cancelled',
  'paused',
]);
export const importEntityEnum = pgEnum('import_entity', [
  'user',
  'contact',
  'organization',
  'group',
  'field',
  'tag',
  'ticket',
  'message',
  'attachment',
  'csat',
  'category',
  'section',
  'article',
  'activity',
]);
export const importRecordStatusEnum = pgEnum('import_record_status', [
  'staged',
  'loaded',
  'skipped',
  'failed',
]);
export const importMappingKindEnum = pgEnum('import_mapping_kind', [
  'status',
  'priority',
  'group',
  'agent',
  'field',
  'tag',
  'channel',
]);
export const importLogLevelEnum = pgEnum('import_log_level', ['info', 'warning', 'error']);
export const attachmentOriginEnum = pgEnum('attachment_origin', ['upload', 'channel', 'import']);

/**
 * M21-01, ADR 0060. Which of an account's tickets its members see in the
 * customer portal: only their own, those of members marked manager, or
 * everyone's. `own` is the default, so nothing changes until staff choose.
 */
export const portalVisibilityEnum = pgEnum('portal_visibility', ['own', 'managers', 'all']);
/** M21-01. A contact's part in its account; it matters only under `managers`. */
export const contactAccountRoleEnum = pgEnum('contact_account_role', ['member', 'manager']);
