import { isCustomerLocale } from '@helpdock/i18n/registry';
import {
  type AgentSummary,
  type AiFeedback,
  type Attachment,
  type AttachmentKind,
  type Availability,
  type ConnectionState,
  type ConversationSummary,
  type CsatCard,
  type EmailCodeOutcome,
  type EmailCodeResult,
  type SignedIdentity,
  type StartConversationInput,
  TransportError,
  type VisitorSession,
  type WidgetConfig,
  type WidgetEvent,
  type WidgetLocale,
  type WidgetMessage,
  type WidgetTransport,
} from '../transport/types.js';
import { checkFile, checkFiles, type FileLike, kindOf, type PolicyProblem } from './policy.js';
import { uuidv7, withRetries } from './send.js';
import {
  addPending,
  applyCatchUp,
  applyLive,
  applyReadReceipt,
  catchUpCursor,
  emptyThread,
  hiddenCursor,
  setFeedback,
  setPendingStatus,
  type ThreadState,
} from './thread.js';

/**
 * Everything the widget draws, and the actions that change it. Components read
 * this state and call these actions; only this module talks to the transport,
 * so the delivery rules (DOMAIN-RULES §7) live in one place.
 */
export interface WidgetState {
  readonly status: 'loading' | 'ready' | 'failed';
  readonly locale: WidgetLocale;
  readonly config: WidgetConfig | null;
  readonly open: boolean;
  readonly conversation: ConversationSummary | null;
  readonly thread: ThreadState;
  readonly availability: Availability | null;
  readonly typing: AgentSummary | null;
  readonly queue: { readonly position: number; readonly eta_seconds: number | null } | null;
  readonly connection: ConnectionState;
  /** Set after a reconnect's catch-up, for "Back online" and the "N new messages" divider. */
  readonly reconnected: { readonly newCount: number; readonly firstNewSeq: number | null } | null;
  readonly unread: number;
  readonly visitorEmail: string | null;
  /** The system line drawn after the visitor's first message (`WidgetStatesEN`, columns 2 and 4). */
  readonly firstMessageNotice: 'talking' | 'closed' | null;
  readonly attachmentProblem: PolicyProblem | null;
  /** M8-06: the ended conversation's satisfaction card, once the survey job offered one. */
  readonly csat: CsatCard | null;
  /**
   * M24-14: counts the conversations taken off this browser. The window's body
   * is keyed by it, so no component keeps what was typed for one of them.
   */
  readonly generation: number;
}

type Listener = (state: WidgetState) => void;

interface Draft {
  readonly body: string;
  readonly files: readonly {
    readonly blob: Blob;
    readonly name: string;
    readonly kind: AttachmentKind;
  }[];
  uploaded: Attachment[];
}

const TYPING_IDLE_MS = 3_000;

export interface LanguageOptions {
  /** The languages the visitor asks for, best first, sent with the config request. */
  readonly candidates?: readonly WidgetLocale[];
  /** Readies the words for the chosen language, before anything is drawn in it. */
  readonly prepare?: (locale: WidgetLocale) => Promise<void>;
}

export class WidgetController {
  #state: WidgetState;
  readonly #listeners = new Set<Listener>();
  readonly #transport: WidgetTransport;
  readonly #language: LanguageOptions;
  readonly #drafts = new Map<string, Draft>();
  readonly #inFlight = new Set<string>();
  #identity: SignedIdentity | null = null;
  #unsubscribe: (() => void) | null = null;
  #wasDisconnected = false;
  #typingTimer: ReturnType<typeof setTimeout> | null = null;
  #starting: Promise<ConversationSummary> | null = null;
  /**
   * M24-14: the session that tells the server the page's new customer. Nothing
   * is started before it answers, or it would be filed under the last one.
   */
  #switching: Promise<VisitorSession> | null = null;
  #articleId: string | null = null;

  constructor(transport: WidgetTransport, locale: WidgetLocale, language: LanguageOptions = {}) {
    this.#transport = transport;
    this.#language = language;
    this.#state = {
      status: 'loading',
      locale,
      config: null,
      open: false,
      conversation: null,
      thread: emptyThread,
      availability: null,
      typing: null,
      queue: null,
      connection: 'connecting',
      reconnected: null,
      unread: 0,
      visitorEmail: null,
      firstMessageNotice: null,
      attachmentProblem: null,
      csat: null,
      generation: 0,
    };
  }

  get state(): WidgetState {
    return this.#state;
  }

  get transport(): WidgetTransport {
    return this.#transport;
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(patch: Partial<WidgetState>): void {
    this.#state = { ...this.#state, ...patch };
    for (const listener of this.#listeners) {
      listener(this.#state);
    }
  }

  async init(): Promise<void> {
    try {
      const identity = this.#identity;
      const [config, first] = await Promise.all([
        this.#transport.getConfig(this.#state.locale, this.#language.candidates),
        this.#transport.startSession(identity),
      ]);
      // The server's choice; an answer without one this build knows leaves what was asked for.
      const locale = isCustomerLocale(config.locale) ? config.locale : this.#state.locale;
      await this.#language.prepare?.(locale);
      // `Helpdock('identify')` may land while the anonymous session was starting.
      const session =
        this.#identity === identity ? first : await this.#transport.startSession(this.#identity);
      this.#set({ config, locale, availability: config.availability, status: 'ready' });
      await this.#attach(session.conversation);
    } catch {
      this.#set({ status: 'failed' });
    }
  }

  /** M4-02: the host page's signed identity. A later call restarts the session under it. */
  async identify(identity: SignedIdentity): Promise<void> {
    const previous = this.#identity;
    this.#identity = identity;
    if (this.#state.status !== 'ready') {
      return;
    }
    // M24-14: decided on who is signed in, so nothing typed, queued or in
    // flight for the last customer waits for the server to answer for the next.
    const changed = previous !== null && previous.user_id !== identity.user_id;
    if (changed) {
      this.#forget();
      await this.#attach(null);
    }
    const session = await (changed || this.#switching
      ? this.#switch(identity)
      : this.#transport.startSession(identity));
    if (this.#identity !== identity) {
      return;
    }
    // An ended chat is not one a session offers to resume: the same customer
    // keeps it on screen. A hidden one arrives as `gone`.
    if (session.conversation !== null || this.#state.conversation === null) {
      await this.#attach(session.conversation);
    }
  }

  #switch(identity: SignedIdentity): Promise<VisitorSession> {
    const switching = this.#transport.startSession(identity).then((session) => {
      if (this.#switching === switching) {
        this.#switching = null;
      }
      return session;
    });
    this.#switching = switching;
    return switching;
  }

  /** Waits for a change of customer to reach the server, asking again if it failed. */
  async #switched(): Promise<void> {
    try {
      await this.#switching;
    } catch {
      if (this.#identity) {
        await this.#switch(this.#identity);
      }
    }
  }

  /** Back to the normal start, keeping nothing of the conversation that was here (M24-14). */
  #forget(): void {
    this.#drafts.clear();
    this.#starting = null;
    if (this.#typingTimer) {
      clearTimeout(this.#typingTimer);
      this.#typingTimer = null;
    }
    this.#set({
      conversation: null,
      thread: emptyThread,
      visitorEmail: null,
      firstMessageNotice: null,
      attachmentProblem: null,
      unread: 0,
      csat: null,
      generation: this.#state.generation + 1,
    });
  }

  #shows(conversationId: string): boolean {
    return this.#state.conversation?.id === conversationId;
  }

  async #attach(conversation: ConversationSummary | null): Promise<void> {
    this.#unsubscribe?.();
    this.#set({
      conversation,
      // Messages queued before the conversation existed are what start it.
      thread: {
        ...emptyThread,
        pending: this.#state.thread.pending,
        readSeq: conversation?.read_seq ?? 0,
      },
      visitorEmail: conversation?.visitor_email ?? this.#state.visitorEmail,
      typing: null,
      queue: null,
      reconnected: null,
      csat: null,
    });
    this.#unsubscribe = this.#transport.subscribe(conversation?.id ?? null, {
      onEvent: (event) => this.#onEvent(event),
      onConnection: (state) => this.#onConnection(state),
    });
    if (conversation) {
      await this.#catchUp(false);
    }
    if (conversation?.status === 'ended') {
      await this.#loadCsat();
    }
  }

  /** The card is read over REST too: a visitor who comes back later never saw its frame. */
  async #loadCsat(): Promise<void> {
    const { conversation } = this.#state;
    if (!conversation) {
      return;
    }
    try {
      const csat = await this.#transport.getCsat(conversation.id);
      // A frame may have landed while this was in flight; it is as fresh.
      if (this.#shows(conversation.id)) {
        this.#set({ csat: csat ?? this.#state.csat });
      }
    } catch {
      // Without the card the conversation still ends; the next load asks again.
    }
  }

  /** M8-06: records the rating. Throws so the card can say it was not sent. */
  async rateConversation(rating: number, comment: string): Promise<void> {
    const { conversation } = this.#state;
    if (!conversation) {
      return;
    }
    const csat = await this.#transport.rateConversation(conversation.id, rating, comment);
    this.#set({ csat });
  }

  /** Records nothing; the card becomes a line in the log and is not offered again. */
  async skipCsat(): Promise<void> {
    const { conversation } = this.#state;
    if (!conversation) {
      return;
    }
    const csat = await this.#transport.skipCsat(conversation.id);
    this.#set({ csat });
  }

  setOpen(open: boolean): void {
    this.#set({ open, ...(open ? { unread: 0 } : {}) });
    if (open) {
      this.#markRead();
    }
  }

  #markRead(): void {
    const { conversation, thread } = this.#state;
    if (conversation && thread.lastSeq > 0) {
      this.#transport.markRead(conversation.id, thread.lastSeq).catch(() => undefined);
    }
  }

  /**
   * M5-08: the help center article "Still need help?" was pressed on
   * (`Helpdock('open', { article })`). The next conversation the visitor
   * starts carries it, so the agents see where they came from; then it is spent.
   */
  setArticleContext(articleId: string | null): void {
    this.#articleId = articleId;
  }

  get articleId(): string | null {
    return this.#articleId;
  }

  #withArticle(input: StartConversationInput): StartConversationInput {
    return this.#articleId === null ? input : { ...input, article_id: this.#articleId };
  }

  async startConversation(input: StartConversationInput): Promise<void> {
    const conversation = await this.#start(input);
    this.#set({ visitorEmail: input.email ?? this.#state.visitorEmail });
    await this.#attach(conversation);
  }

  /** Throws when the customer changed meanwhile: what was to be sent is not the next one's. */
  async #start(input: StartConversationInput): Promise<ConversationSummary> {
    const { generation } = this.#state;
    if (this.#switching) {
      await this.#switched();
    }
    this.#assertSameCustomer(generation);
    const conversation = await this.#transport.startConversation(this.#withArticle(input));
    this.#assertSameCustomer(generation);
    this.#articleId = null;
    return conversation;
  }

  #assertSameCustomer(generation: number): void {
    if (this.#state.generation !== generation) {
      throw new TransportError('not_found', 'Another customer is signed in now');
    }
  }

  /** One conversation however many messages are queued before it exists. */
  #ensureConversation(): Promise<ConversationSummary> {
    const { conversation } = this.#state;
    if (conversation && !this.#switching) {
      return Promise.resolve(conversation);
    }
    if (this.#starting) {
      return this.#starting;
    }
    const starting = this.#openConversation().finally(() => {
      if (this.#starting === starting) {
        this.#starting = null;
      }
    });
    this.#starting = starting;
    return starting;
  }

  async #openConversation(): Promise<ConversationSummary> {
    if (this.#switching) {
      await this.#switched();
    }
    // The new session may have brought the customer's own conversation back.
    if (this.#state.conversation) {
      return this.#state.conversation;
    }
    const started = await this.#start({});
    await this.#attach(started);
    return started;
  }

  send(body: string): void {
    const text = body.trim();
    if (text) {
      this.#queue({ body: text, files: [], uploaded: [] });
    }
  }

  sendFiles(files: readonly (FileLike & Blob)[]): void {
    const { config } = this.#state;
    if (!config) {
      return;
    }
    const problem = checkFiles(files, config.content_policy);
    this.#set({ attachmentProblem: problem });
    if (!problem && files.length > 0) {
      this.#queue({
        body: '',
        files: files.map((file) => ({ blob: file, name: file.name, kind: kindOf(file.type) })),
        uploaded: [],
      });
    }
  }

  sendVoice(blob: Blob, name: string): void {
    const { config } = this.#state;
    if (!config) {
      return;
    }
    const problem = checkFile(
      { name, type: blob.type, size: blob.size },
      'voice',
      config.content_policy.voice,
    );
    this.#set({ attachmentProblem: problem });
    if (!problem) {
      this.#queue({ body: '', files: [{ blob, name, kind: 'voice' }], uploaded: [] });
    }
  }

  dismissAttachmentProblem(): void {
    this.#set({ attachmentProblem: null });
  }

  #queue(draft: Draft): void {
    const clientId = uuidv7();
    this.#drafts.set(clientId, draft);
    const isFirst =
      this.#state.thread.pending.length === 0 &&
      !this.#state.thread.confirmed.some((message) => message.author.kind === 'visitor');

    this.#set({
      thread: addPending(this.#state.thread, {
        client_id: clientId,
        body: draft.body,
        attachments: draft.files.map((file, index) => ({
          id: `${clientId}:${index}`,
          kind: file.kind,
          name: file.name,
          mime: file.blob.type,
          size_bytes: file.blob.size,
          duration_seconds: null,
        })),
        status: 'sending',
        created_at: new Date().toISOString(),
      }),
      ...(isFirst && this.#state.visitorEmail
        ? {
            firstMessageNotice: this.#state.availability?.state === 'closed' ? 'closed' : 'talking',
          }
        : {}),
    });
    this.#stopTyping();
    // While the socket is down the message waits as "sending"; it goes out on
    // reconnect (`WidgetStatesEN`, column 5).
    if (this.#state.connection !== 'reconnecting') {
      void this.#deliver(clientId);
    }
  }

  retry(clientId: string): void {
    this.#set({ thread: setPendingStatus(this.#state.thread, clientId, 'sending') });
    void this.#deliver(clientId);
  }

  async #deliver(clientId: string): Promise<void> {
    const draft = this.#drafts.get(clientId);
    if (!draft || this.#inFlight.has(clientId)) {
      return;
    }
    this.#inFlight.add(clientId);
    // Checked before every step and every retry: a dropped draft goes nowhere.
    const whileKept = <T>(step: () => Promise<T>): Promise<T> =>
      withRetries(() =>
        this.#drafts.has(clientId)
          ? step()
          : Promise.reject(new TransportError('not_found', 'The draft was dropped')),
      );
    try {
      const conversation = await whileKept(() => this.#ensureConversation());
      for (const file of draft.files.slice(draft.uploaded.length)) {
        draft.uploaded.push(
          await whileKept(() => this.#transport.uploadAttachment(file.blob, file.name, file.kind)),
        );
      }
      const message = await whileKept(() =>
        this.#transport.sendMessage(conversation.id, {
          client_id: clientId,
          body: draft.body,
          attachment_ids: draft.uploaded.map((attachment) => attachment.id),
        }),
      );
      // Gone meanwhile: its conversation was taken off this browser.
      if (this.#drafts.delete(clientId)) {
        this.#applyLive(message);
      }
    } catch {
      this.#set({ thread: setPendingStatus(this.#state.thread, clientId, 'failed') });
    } finally {
      this.#inFlight.delete(clientId);
    }
  }

  #applyLive(message: WidgetMessage): void {
    const result = applyLive(this.#state.thread, message);
    const fromOthers = result.added.filter((entry) => entry.author.kind !== 'visitor').length;
    this.#set({
      thread: result.state,
      unread: this.#state.open ? 0 : this.#state.unread + fromOthers,
      ...(fromOthers > 0 ? { typing: null } : {}),
    });
    if (fromOthers > 0 && this.#state.open) {
      this.#markRead();
    }
    if (result.gap) {
      void this.#catchUp(false);
    }
  }

  /** Asks again for an answer whose first read failed. */
  async reloadMessage(seq: number): Promise<void> {
    const { conversation } = this.#state;
    if (!conversation) {
      return;
    }
    try {
      const messages = await this.#transport.listMessages(conversation.id, seq - 1);
      if (!this.#shows(conversation.id)) {
        return;
      }
      this.#set({ thread: applyCatchUp(this.#state.thread, messages).state });
    } catch {
      // The bubble still offers to try again.
    }
  }

  async #catchUp(announce: boolean): Promise<void> {
    const { conversation } = this.#state;
    if (!conversation) {
      return;
    }
    try {
      const messages = await this.#transport.listMessages(
        conversation.id,
        catchUpCursor(this.#state.thread),
      );
      if (!this.#shows(conversation.id)) {
        return;
      }
      const result = applyCatchUp(this.#state.thread, messages);
      const fresh = result.added.filter((entry) => entry.author.kind !== 'visitor');
      this.#set({
        thread: result.state,
        ...(announce
          ? { reconnected: { newCount: fresh.length, firstNewSeq: fresh[0]?.seq ?? null } }
          : {}),
        unread: this.#state.open ? 0 : this.#state.unread + (announce ? fresh.length : 0),
      });
      if (this.#state.open) {
        this.#markRead();
      }
    } catch (error) {
      if (
        error instanceof TransportError &&
        error.code === 'not_found' &&
        this.#shows(conversation.id)
      ) {
        this.#forget();
        await this.#attach(null);
      }
      // Otherwise the next reconnect or gap tries again; REST stays the source of truth.
    }
  }

  #onConnection(connection: ConnectionState): void {
    const recovering = connection === 'online' && this.#wasDisconnected;
    if (connection === 'reconnecting') {
      this.#wasDisconnected = true;
    }
    this.#set({ connection, ...(connection === 'reconnecting' ? { reconnected: null } : {}) });
    if (!recovering) {
      return;
    }
    this.#wasDisconnected = false;
    void this.#catchUp(true);
    for (const entry of this.#state.thread.pending) {
      this.retry(entry.client_id);
    }
  }

  #onEvent(event: WidgetEvent): void {
    switch (event.type) {
      case 'message':
        this.#applyLive(event.message);
        break;
      case 'receipt':
        if (event.kind === 'read') {
          this.#set({ thread: applyReadReceipt(this.#state.thread, event.seq) });
        }
        break;
      case 'typing':
        this.#set({ typing: event.typing ? event.agent : null });
        break;
      case 'presence':
        this.#set({ availability: event.availability });
        break;
      case 'queue':
        this.#set({ queue: { position: event.position, eta_seconds: event.eta_seconds } });
        break;
      case 'conversation': {
        const ended =
          event.conversation.status === 'ended' && this.#state.conversation?.status !== 'ended';
        this.#set({
          conversation: {
            ...(this.#state.conversation?.id === event.conversation.id &&
            this.#state.conversation.email_code !== undefined
              ? { email_code: this.#state.conversation.email_code }
              : {}),
            // No later frame says the codes ran out, and they do not come back.
            ...(this.#state.conversation?.id === event.conversation.id &&
            this.#state.conversation.email_codes_spent === true
              ? { email_codes_spent: true }
              : {}),
            ...event.conversation,
            // A handoff is for good: a frame that predates it does not undo it.
            ai_handed_off:
              event.conversation.ai_handed_off === true ||
              this.#state.conversation?.ai_handed_off === true,
          },
          ...(event.conversation.status === 'queued' ? {} : { queue: null }),
          ...(event.conversation.status === 'ended' ? { typing: null } : { csat: null }),
        });
        if (ended) {
          void this.#loadCsat();
        }
        break;
      }
      case 'csat':
        this.#set({ csat: event.csat });
        break;
      case 'gone':
        if (this.#shows(event.conversationId)) {
          this.#forget();
          void this.#attach(null);
        }
        break;
    }
  }

  clearReconnected(): void {
    this.#set({ reconnected: null });
  }

  /** Called on every keystroke; tells the agent side once, then again after a pause. */
  visitorTyping(): void {
    const { conversation } = this.#state;
    if (!conversation) {
      return;
    }
    if (!this.#typingTimer) {
      this.#transport.sendTyping(conversation.id, true);
    } else {
      clearTimeout(this.#typingTimer);
    }
    this.#typingTimer = setTimeout(() => this.#stopTyping(), TYPING_IDLE_MS);
  }

  #stopTyping(): void {
    if (!this.#typingTimer) {
      return;
    }
    clearTimeout(this.#typingTimer);
    this.#typingTimer = null;
    const { conversation } = this.#state;
    if (conversation) {
      this.#transport.sendTyping(conversation.id, false);
    }
  }

  /**
   * M7-06: "Talk to a human". The thread shows the handoff at once; the
   * server's answer, or the next conversation event, confirms it.
   */
  async handOff(): Promise<void> {
    const { conversation } = this.#state;
    if (!conversation || conversation.ai_handed_off === true) {
      return;
    }
    this.#set({ conversation: { ...conversation, ai_handed_off: true } });
    try {
      const updated = await this.#transport.handOff(conversation.id);
      if (this.#state.conversation?.id === updated.id) {
        this.#set({ conversation: { ...this.#state.conversation, ...updated } });
      }
    } catch {
      if (this.#shows(conversation.id)) {
        this.#set({ conversation: { ...conversation, ai_handed_off: false } });
      }
    }
  }

  /** M24-13: asks for a code. Throws so the step can say it was not sent. */
  async requestEmailCode(email: string): Promise<EmailCodeOutcome> {
    const { conversation, locale } = this.#state;
    if (!conversation) {
      return 'expired';
    }
    const result = await this.#transport.requestEmailCode(conversation.id, email, locale);
    this.#keepEmailCode(result);
    return result.outcome;
  }

  /** M24-13: enters the code; a right one brings the confirmation and what was hidden. */
  async confirmEmailCode(code: string): Promise<EmailCodeOutcome> {
    const { conversation } = this.#state;
    if (!conversation) {
      return 'expired';
    }
    const result = await this.#transport.confirmEmailCode(conversation.id, code);
    this.#keepEmailCode(result);
    if (result.outcome === 'confirmed') {
      try {
        const messages = await this.#transport.listMessages(
          conversation.id,
          hiddenCursor(this.#state.thread),
        );
        if (this.#shows(conversation.id)) {
          this.#set({ thread: applyCatchUp(this.#state.thread, messages).state });
        }
      } catch {
        // Confirmed all the same; the answer's push brings the rest.
      }
    }
    return result.outcome;
  }

  /** M24-13: the waiting code ran out while the widget was open. */
  forgetEmailCode(): void {
    const { conversation } = this.#state;
    if (conversation) {
      this.#set({ conversation: { ...conversation, email_code: null } });
    }
  }

  /** Only what these routes change: the rest of the summary is not theirs to overwrite. */
  #keepEmailCode({ outcome, conversation: updated }: EmailCodeResult): void {
    const { conversation } = this.#state;
    if (conversation?.id !== updated.id) {
      return;
    }
    this.#set({
      conversation: {
        ...conversation,
        email_code: updated.email_code ?? null,
        ai_handed_off: conversation.ai_handed_off === true || updated.ai_handed_off === true,
        ...(outcome === 'handed_off' ? { email_codes_spent: true } : {}),
      },
    });
  }

  /** M7-06: "Was this helpful?". Recorded once; the thanks line replaces the buttons. */
  sendFeedback(messageId: string, feedback: AiFeedback): void {
    const { conversation } = this.#state;
    if (!conversation) {
      return;
    }
    this.#set({ thread: setFeedback(this.#state.thread, messageId, feedback) });
    this.#transport.sendFeedback(conversation.id, messageId, feedback).catch(() => undefined);
  }

  async requestTranscript(email: string): Promise<void> {
    const { conversation } = this.#state;
    if (conversation) {
      await this.#transport.requestTranscript(conversation.id, email);
    }
  }

  async newConversation(): Promise<void> {
    this.#drafts.clear();
    this.#set({ thread: emptyThread, firstMessageNotice: null, attachmentProblem: null });
    await this.#attach(null);
  }

  destroy(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    if (this.#typingTimer) {
      clearTimeout(this.#typingTimer);
    }
    this.#listeners.clear();
  }
}
