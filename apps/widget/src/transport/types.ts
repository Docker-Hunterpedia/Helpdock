import type { CustomerLocale } from '@helpdock/i18n/registry';

/**
 * The seam between the widget UI and the server (DOMAIN-RULES §7,
 * ARCHITECTURE §8 and §12). The UI codes against this interface only; the real
 * implementation (REST + the `/widget` Socket.IO namespace, SSE fallback) and
 * the mock in `./mock.ts` both satisfy it.
 *
 * Rules every implementation keeps:
 * - REST is the source of truth, sockets are notifications. `sendMessage`
 *   resolves only once the server has assigned a `seq`.
 * - A retried send reuses the same `client_id`; the server dedupes on
 *   `(conversation_id, client_id)` and answers with the original message.
 * - The visitor credential (`visitor_secret`, D §4.1) is the transport's
 *   business: it stores it, sends it, and never hands it to the UI.
 * - Nothing here may pull a schema library into the initial chunk; the size
 *   budget in D §14 counts every byte of the entry.
 *
 * Field names are snake_case. The api speaks camelCase (`docs/guides/widget-protocol.md`);
 * the real transport translates in `map.ts`, so the UI never sees a wire shape.
 */

/**
 * The language of a visitor's widget: any code of the registry (ADR 0047).
 * `en` and `ar` words are bundled; the rest are loaded once the config names them.
 */
export type WidgetLocale = CustomerLocale;

/** R §4.6: the four modes an admin picks per brand (M4-05). */
export type WidgetMode = 'chat' | 'chat_articles' | 'helpcenter' | 'form';

export type ColorScheme = 'light' | 'dark';

/**
 * The brand theme, resolved on the server with `@helpdock/ui`
 * (`resolveSemanticTokens` for each scheme), so the widget ships no colour
 * maths. Keys are DESIGN §2.2 semantic token names (`bg.canvas`,
 * `action.primary`, …); the widget turns them into `--hd-*` properties.
 */
export interface WidgetTheme {
  readonly mode: 'light' | 'dark' | 'auto';
  readonly tokens: Readonly<Record<ColorScheme, Readonly<Record<string, string>>>>;
  /** DESIGN §4: the brand moves `md` and `lg` only. */
  readonly radius: { readonly md: number; readonly lg: number };
  readonly font_family: { readonly sans: string; readonly arabic: string; readonly mono: string };
  /** Self-hosted font files on the Helpdock origin, registered with the FontFace API. */
  readonly fonts: readonly WidgetFontFile[];
  readonly launcher: {
    readonly style: 'icon' | 'icon_text' | 'text';
    /** Already in the requested locale; `null` means the default label. */
    readonly label: string | null;
    readonly position: 'inline-end' | 'inline-start';
  };
}

export interface WidgetFontFile {
  readonly family: string;
  readonly weight: 400 | 500 | 600;
  readonly url: string;
  readonly unicode_range?: string;
}

export interface AgentSummary {
  readonly id: string;
  /** The public name the person chose, drawn as it is: never split into a first name here. */
  readonly name: string;
  /** Their job title in the conversation's language (M14-12); absent when they have none. */
  readonly title?: string | null;
  /** A short-lived URL for the 64 px photo; initials are drawn when it is null or fails to load. */
  readonly avatar_url: string | null;
}

/**
 * Business hours (M3-01) as the widget needs them. `open_offline` is "open,
 * nobody online": the visitor may still write and is answered by email.
 */
export interface Availability {
  readonly state: 'online' | 'open_offline' | 'closed';
  /** ISO 8601; set when `state` is `closed`. */
  readonly next_open_at: string | null;
  /** IANA zone of the brand's business hours, for "We open Sunday at 09:00 (…)". */
  readonly timezone: string;
  readonly agents_online: readonly AgentSummary[];
}

export interface FieldDefinition {
  readonly key: string;
  readonly label: string;
  readonly type: 'text' | 'textarea';
  readonly required: boolean;
}

export type AttachmentKind = 'image' | 'video' | 'voice' | 'file';

export interface KindPolicy {
  readonly enabled: boolean;
  readonly max_bytes: number;
  /** Exact types or `type/*` wildcards. */
  readonly allowed_mime: readonly string[];
}

/** ARCHITECTURE §9: the per-brand rich content policy (M4-07). */
export interface ContentPolicy {
  readonly image: KindPolicy;
  readonly video: KindPolicy;
  readonly voice: KindPolicy & { readonly max_seconds: number };
  readonly file: KindPolicy;
  readonly max_attachments_per_message: number;
}

export interface ArticleSummary {
  readonly id: string;
  readonly title: string;
  readonly excerpt: string;
  readonly section: string | null;
  /**
   * The article on the brand's help center, for "Open in help center"; null
   * while the brand has no help center domain, and then the widget offers no
   * link out.
   */
  readonly url: string | null;
}

export interface ArticleDetail extends ArticleSummary {
  readonly updated_at: string;
  readonly reading_minutes: number;
  /**
   * Sanitised on the server (ADR 0007); the widget sanitises again against a
   * short allow-list before it touches the DOM, because it runs on the
   * customer's origin.
   */
  readonly body_html: string;
}

export interface CaptchaConfig {
  /** `pow`: the built-in proof-of-work check (ADR 0052), which has no site key. */
  readonly provider: 'pow' | 'turnstile' | 'hcaptcha';
  readonly site_key: string;
}

/** The built-in check's work, in the ALTCHA challenge shape (ADR 0052). */
export interface CaptchaChallenge {
  readonly algorithm: 'SHA-256';
  readonly challenge: string;
  readonly maxnumber: number;
  readonly salt: string;
  readonly signature: string;
  /** Seconds it stays good, from when it arrived. */
  readonly expiresIn: number;
}

/** `GET /widget/:brand/config?locale=&locales=` — public, cached, ETag (A §12). */
export interface WidgetConfig {
  readonly brand: { readonly id: string; readonly name: string };
  readonly mode: WidgetMode;
  readonly default_locale: WidgetLocale;
  /**
   * The language the server chose for the strings below. It is not trusted to
   * be one this build knows; a server older than 1.11 echoes the request.
   */
  readonly locale?: string;
  readonly theme: WidgetTheme;
  /** Brand-written welcome shown as the first bubble; `null` hides it. */
  readonly greeting: string | null;
  readonly availability: Availability;
  readonly pre_chat: { readonly enabled: boolean; readonly fields: readonly FieldDefinition[] };
  readonly contact_form: { readonly fields: readonly FieldDefinition[] };
  readonly content_policy: ContentPolicy;
  readonly transcript_enabled: boolean;
  readonly captcha: CaptchaConfig | null;
  /** M5-10: the brand's most viewed public articles, listed before the visitor searches. */
  readonly popular_articles: readonly ArticleSummary[];
  readonly help_center_url: string | null;
  readonly show_powered_by: boolean;
}

/** M4-02: what the host page passes to `Helpdock('identify', …)`, forwarded as is. */
export interface SignedIdentity {
  readonly user_id: string;
  readonly email?: string;
  readonly name?: string;
  readonly ts: number;
  /** The website that signed, when the signer names one. */
  readonly site?: string;
  readonly signature: string;
}

export type ConversationStatus = 'queued' | 'active' | 'ended';

/**
 * M7-06: the hours of the team answering a conversation (its department's,
 * else the brand's, DOMAIN-RULES §3.1) as the server judged them. Unlike
 * {@link Availability} it says nothing about who is online.
 */
export interface ConversationHours {
  readonly open: boolean;
  /** ISO 8601; null while open, and for a calendar that never opens. */
  readonly next_open_at: string | null;
  readonly timezone: string;
}

export interface ConversationSummary {
  readonly id: string;
  readonly status: ConversationStatus;
  readonly agent: AgentSummary | null;
  readonly department: string | null;
  /** The email the visitor typed in the pre-chat form, if any (unverified, D §4.1). */
  readonly visitor_email: string | null;
  /** Highest `seq` the agent side has read, for "Seen". */
  readonly read_seq: number;
  /**
   * M7-06: the assistant has handed this conversation to the team and will
   * not answer in it again (DOMAIN-RULES §9). Absent from a server before M7.
   */
  readonly ai_handed_off?: boolean;
  /**
   * M7-06: the hours of the team answering this conversation, as the server
   * judged them; absent from a server before this change.
   */
  readonly hours?: ConversationHours;
  /** M24-13: absent or null while no code is waiting to be entered. */
  readonly email_code?: PendingEmailCode | null;
  /** M24-13: set here once a code was refused because the conversation has none left. */
  readonly email_codes_spent?: boolean;
}

export interface VisitorSession {
  readonly visitor_id: string;
  /** The open widget conversation this visitor may resume, if any. */
  readonly conversation: ConversationSummary | null;
}

export interface Attachment {
  readonly id: string;
  readonly kind: AttachmentKind;
  readonly name: string;
  readonly mime: string;
  readonly size_bytes: number;
  readonly duration_seconds: number | null;
}

export type MessageAuthor =
  | { readonly kind: 'visitor' }
  | { readonly kind: 'agent'; readonly agent: AgentSummary }
  | { readonly kind: 'ai' }
  | { readonly kind: 'system' };

export type AiFeedback = 'helpful' | 'not_helpful';

/** A source an assistant answer cites as `[marker]`: public help center articles only. */
export interface AiCitation {
  readonly marker: number;
  readonly title: string;
  readonly url: string | null;
  /** Opens in the widget when the article has no help center address. */
  readonly article_id: string | null;
  /** M24-09: the visitor's own record, never a link; `title` is its number. */
  readonly record?: { readonly type: string; readonly order: boolean };
}

/** M7-06: what the assistant wrote — an answer with sources, or the brand's handoff text. */
export interface AiPart {
  /** M24-13: `email_offer` asks for the email; `email_no_records` says none were found. */
  readonly kind: 'answer' | 'handoff' | 'email_offer' | 'email_no_records';
  readonly citations: readonly AiCitation[];
  readonly feedback: AiFeedback | null;
  /** M24-09: an answer from somebody's records that this visitor may not read now. */
  readonly hidden?: boolean;
  /** M24-09: a handoff because the visitor's records could not be checked. */
  readonly recordsUnavailable?: boolean;
  /** M24-13: with `hidden`, a new code would show it again. */
  readonly confirmEmail?: boolean;
  /** A pushed record answer whose read failed; the bubble offers to try again. */
  readonly unloaded?: boolean;
}

/** A system line the widget words itself, in the visitor's language. */
export interface SystemEvent {
  readonly code: 'agent_joined' | 'conversation_ended' | 'email_confirmed';
  readonly name: string | null;
}

export interface WidgetMessage {
  readonly id: string;
  readonly conversation_id: string;
  /** Server-assigned, monotonic per conversation (D §7). */
  readonly seq: number;
  /** The visitor's UUIDv7 for their own messages; `null` for agent and system lines. */
  readonly client_id: string | null;
  readonly author: MessageAuthor;
  readonly body: string;
  readonly attachments: readonly Attachment[];
  readonly system: SystemEvent | null;
  /** On the assistant's messages only (M7-06). */
  readonly ai?: AiPart;
  readonly created_at: string;
}

export interface SendMessageInput {
  readonly client_id: string;
  readonly body: string;
  readonly attachment_ids: readonly string[];
}

export interface StartConversationInput {
  readonly name?: string;
  readonly email?: string;
  readonly fields?: Readonly<Record<string, string>>;
  readonly captcha_token?: string;
  /** M5-08: the help center article "Still need help?" was pressed on. */
  readonly article_id?: string;
}

export interface ContactFormInput {
  readonly name: string;
  readonly email: string;
  readonly message: string;
  readonly fields: Readonly<Record<string, string>>;
  readonly attachment_ids: readonly string[];
  readonly captcha_token?: string;
  readonly article_id?: string;
}

/**
 * M8-06: the satisfaction card of a closed conversation (`Widget/CSAT-EN`).
 * `skipped` records nothing; `expired` is thirty days on, or an answer that
 * arrived another way first.
 */
export interface CsatCard {
  readonly state: 'open' | 'rated' | 'skipped' | 'expired';
  readonly rating: number | null;
  readonly comment: string | null;
  /** When Skip was pressed, for "You skipped the rating · 10:06". */
  readonly skipped_at: string | null;
}

export type ConnectionState = 'connecting' | 'online' | 'reconnecting';

/**
 * Pushed by the server. `message` and `receipt` are durable (a gap in `seq`
 * or a reconnect triggers a catch-up); `typing`, `presence` and `queue` are
 * ephemeral and never replayed (D §7).
 */
export type WidgetEvent =
  | { readonly type: 'message'; readonly message: WidgetMessage }
  | { readonly type: 'receipt'; readonly kind: 'delivered' | 'read'; readonly seq: number }
  | { readonly type: 'typing'; readonly typing: boolean; readonly agent: AgentSummary | null }
  | { readonly type: 'presence'; readonly availability: Availability }
  | {
      readonly type: 'queue';
      readonly position: number;
      readonly eta_seconds: number | null;
    }
  | { readonly type: 'conversation'; readonly conversation: ConversationSummary }
  | { readonly type: 'csat'; readonly csat: CsatCard }
  /** M24-14: the server no longer shows this browser the conversation. */
  | { readonly type: 'gone'; readonly conversationId: string };

export interface Subscription {
  readonly onEvent: (event: WidgetEvent) => void;
  /** `online` after a drop is the UI's cue to catch up from its cursor. */
  readonly onConnection: (state: ConnectionState) => void;
}

export type Unsubscribe = () => void;

/** Why a call failed, in terms the UI can word for the visitor. */
export type TransportErrorCode =
  | 'network'
  | 'rate_limited'
  | 'captcha_failed'
  | 'policy_rejected'
  | 'not_found'
  | 'unavailable';

export class TransportError extends Error {
  readonly code: TransportErrorCode;

  constructor(code: TransportErrorCode, message: string = code) {
    super(message);
    this.name = 'TransportError';
    this.code = code;
  }
}

/** M24-13: the code this visitor is being asked to enter. */
export interface PendingEmailCode {
  readonly email: string;
  readonly expires_at: string;
  readonly tries_left: number;
}

export type EmailCodeOutcome =
  | 'sent'
  | 'confirmed'
  | 'wrong'
  | 'exhausted'
  | 'expired'
  | 'handed_off';

export interface EmailCodeResult {
  readonly outcome: EmailCodeOutcome;
  readonly conversation: ConversationSummary;
}

export interface WidgetTransport {
  /**
   * `candidates` are the languages the visitor asks for, best first; `locale`
   * is the one a server older than 1.11 reads.
   */
  getConfig(locale: WidgetLocale, candidates?: readonly WidgetLocale[]): Promise<WidgetConfig>;
  /** `GET …/captcha/challenge`: new work for the built-in check, each time. */
  captchaChallenge(): Promise<CaptchaChallenge>;
  /** Issues or resumes `{visitor_id, visitor_secret}`; the secret stays inside the transport. */
  startSession(identity: SignedIdentity | null): Promise<VisitorSession>;
  startConversation(input: StartConversationInput): Promise<ConversationSummary>;
  /** `POST /widget/conversations/:id/messages`; resolves with the stored message and its `seq`. */
  sendMessage(conversationId: string, input: SendMessageInput): Promise<WidgetMessage>;
  /** `GET …/messages?after=<seq>`, oldest first. `after: 0` loads the whole thread. */
  listMessages(conversationId: string, after: number): Promise<readonly WidgetMessage[]>;
  subscribe(conversationId: string | null, subscription: Subscription): Unsubscribe;
  /** Ephemeral; implementations may drop it when offline. */
  sendTyping(conversationId: string, typing: boolean): void;
  markRead(conversationId: string, seq: number): Promise<void>;
  /** Presign → PUT → confirm (A §9). The id is bound to this visitor until it is sent. */
  uploadAttachment(file: Blob, name: string, kind: AttachmentKind): Promise<Attachment>;
  /** A short-lived URL issued after the server authorises the visitor (D §4.5). */
  attachmentUrl(conversationId: string, attachmentId: string): Promise<string>;
  requestTranscript(conversationId: string, email: string): Promise<void>;
  /** M7-06: "Talk to a human". The assistant steps back for the rest of the conversation. */
  handOff(conversationId: string): Promise<ConversationSummary>;
  /** M24-13: emails a one-time code; answers the same for every address. */
  requestEmailCode(
    conversationId: string,
    email: string,
    locale: WidgetLocale,
  ): Promise<EmailCodeResult>;
  confirmEmailCode(conversationId: string, code: string): Promise<EmailCodeResult>;
  /** M7-06: "Was this helpful?" on one of the assistant's answers. */
  sendFeedback(conversationId: string, messageId: string, feedback: AiFeedback): Promise<void>;
  /** M8-06: the card of an ended conversation; null while there is none to offer. */
  getCsat(conversationId: string): Promise<CsatCard | null>;
  /** Records the rating once; answers the card as it then stands. */
  rateConversation(
    conversationId: string,
    rating: number,
    comment: string,
  ): Promise<CsatCard | null>;
  /** Records nothing; the card is not offered again on any device. */
  skipCsat(conversationId: string): Promise<CsatCard | null>;
  submitContactForm(input: ContactFormInput): Promise<{ readonly ticket_ref: string }>;
  /** M5-10: help center search, public articles only; the api logs it for Insights. */
  searchArticles(query: string, locale: WidgetLocale): Promise<readonly ArticleSummary[]>;
  /**
   * The chat composer's "Articles that might help" while a message is typed:
   * the same search, not logged, because a message is not a search.
   */
  suggestArticles(query: string, locale: WidgetLocale): Promise<readonly ArticleSummary[]>;
  /** One public article; counts a view, and marks the search it was opened from. */
  getArticle(id: string, locale: WidgetLocale): Promise<ArticleDetail>;
}
