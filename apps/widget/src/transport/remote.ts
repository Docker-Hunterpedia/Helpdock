import type {
  AttachmentPresignResponse,
  WidgetArticleSearch,
  WidgetConversationEvent,
  WidgetConversationList,
  WidgetCsat,
  WidgetCsatResponse,
  WidgetEmailCodeResult,
  WidgetEnvelope,
  WidgetJoinAck,
  WidgetMessagePage,
  WidgetPresence,
  WidgetQueue,
  WidgetReceipt,
  WidgetSendResponse,
  WidgetSession,
  WidgetStartResponse,
  WidgetTyping,
  WidgetArticle as WireArticle,
  WidgetAttachment as WireAttachment,
  WidgetAvailability as WireAvailability,
  CaptchaChallenge as WireCaptchaChallenge,
  WidgetConfig as WireConfig,
  WidgetConversation as WireConversation,
  WidgetConversationHours as WireHours,
  WidgetMessage as WireMessage,
} from '@helpdock/schemas';
import { io, type Socket } from 'socket.io-client';
import { uuidv7 } from '../state/send.js';
import { type FetchLike, HttpClient } from './http.js';
import {
  agentOf,
  statusOf,
  toArticle,
  toAvailability,
  toConfig,
  toConversation,
  toCsat,
  toHours,
  toMessage,
  toWireKind,
} from './map.js';
import { EVENTS, NAMESPACE, PAGE_MAX, SOCKET_PATH } from './protocol.js';
import type { SseFrame } from './sse.js';
import { sseRetryUrl } from './sse-retry-url.js';
import {
  type Attachment,
  type AttachmentKind,
  type ConnectionState,
  type ConversationHours,
  type ConversationStatus,
  type ConversationSummary,
  type EmailCodeResult,
  type StartConversationInput,
  type Subscription,
  TransportError,
  type WidgetEvent,
  type WidgetTransport,
} from './types.js';

/**
 * The real transport (M4-04), loaded in its own chunk so `widget.js` stays
 * inside its 40 KB (DOMAIN-RULES §14). REST for everything that must happen,
 * the `/widget` socket for being told, and SSE over `fetch` when a WebSocket
 * will not connect.
 *
 * What it keeps to itself, so the UI never has to:
 * - **The credential.** `visitor_secret` is issued by the first session call
 *   and kept in `localStorage` for the brand (DOMAIN-RULES §4.1). It goes out
 *   in the `Authorization` header and the socket handshake, and nothing else
 *   — the UI, the element and `window.Helpdock` never see it.
 * - **Idempotent starts.** A conversation is opened with a `clientId` chosen
 *   once and repeated by every retry, so a start whose answer was lost does
 *   not open a second one.
 * - **Uploads.** A file is held until the message (or the contact form) that
 *   carries it is sent, because only then is there a conversation to upload
 *   it to; the upload runs once however often the send is retried.
 *
 * Gap detection, dedupe and the catch-up cursor are the UI controller's
 * (`state/thread.ts`); this reports connection changes and events, mapped to
 * the UI's types (`map.ts`).
 */

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The subset of a Socket.IO client socket used here; a test passes a fake. */
export type LiveSocket = Pick<
  Socket,
  'on' | 'emit' | 'emitWithAck' | 'connect' | 'disconnect' | 'connected'
>;

/** What the transport listens to for the browser's own idea of the network. */
export interface NetworkEvents {
  addEventListener(type: 'online' | 'offline', listener: () => void): void;
  removeEventListener(type: 'online' | 'offline', listener: () => void): void;
}

export interface RemoteTransportOptions {
  /** The Helpdock origin `widget.js` was served from. */
  readonly apiOrigin: string;
  /** The brand's id, from `data-brand`. */
  readonly brand: string;
  readonly storage?: KeyValueStore;
  readonly fetch?: FetchLike;
  readonly openSocket?: (auth: { brandId: string; visitorSecret: string }) => LiveSocket;
  readonly network?: NetworkEvents | null;
  /** Failed socket connects before falling back to SSE. */
  readonly socketAttemptsBeforeSse?: number;
  readonly setTimeout?: (fn: () => void, ms: number) => unknown;
}

/** A handshake refusal a retry or a fallback cannot fix. */
const FINAL_HANDSHAKE_CODES = new Set(['origin_not_allowed', 'unauthenticated', 'unavailable']);

/** How long before a failed download of the SSE fallback is tried again. */
const SSE_IMPORT_RETRY_MS = 3_000;

/**
 * How long after the server cuts the socket to connect again. It cuts it when
 * the visitor's signed identity is withdrawn, which a page load still sending
 * its identity also does for a moment.
 */
const SERVER_DISCONNECT_RETRY_MS = 2_000;

const isNotFound = (error: unknown): boolean =>
  error instanceof TransportError && error.code === 'not_found';

const memoryStore = (): KeyValueStore => {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
};

/** `localStorage`, or memory where the browser refuses it (a sandboxed frame, private mode). */
const defaultStore = (): KeyValueStore => {
  try {
    const store = globalThis.localStorage;
    store.getItem('helpdock:probe');
    return store;
  } catch {
    return memoryStore();
  }
};

export const secretKeyFor = (brandId: string): string => `helpdock:${brandId}:visitor`;

interface HeldUpload {
  readonly blob: Blob;
  readonly name: string;
  readonly kind: AttachmentKind;
  /** Set once uploaded, with the conversation it was uploaded to. */
  uploaded: { readonly conversationId: string; readonly attachment: WireAttachment } | null;
}

interface Current {
  readonly id: string;
  status: ConversationStatus;
  readonly visitorEmail: string | null;
  aiHandedOff: boolean;
  /** M7-06: the team's hours as the server last judged them; undefined from an older server. */
  hours: ConversationHours | undefined;
}

export function createRemoteTransport(options: RemoteTransportOptions): WidgetTransport {
  const store = options.storage ?? defaultStore();
  const key = secretKeyFor(options.brand);
  const http = new HttpClient({
    apiUrl: options.apiOrigin,
    brandId: options.brand,
    secret: () => store.getItem(key),
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });
  const openSocket =
    options.openSocket ??
    ((auth) =>
      io(`${options.apiOrigin.replace(/\/$/, '')}${NAMESPACE}`, {
        path: SOCKET_PATH,
        transports: ['websocket'],
        auth,
        reconnectionDelayMax: 10_000,
      }));
  const network =
    options.network === undefined ? (globalThis as unknown as NetworkEvents) : options.network;
  const attemptsBeforeSse = options.socketAttemptsBeforeSse ?? 3;

  let brandName = '';
  let availability: WireAvailability | null = null;
  /** The last search's log row and its hits, sent back when the visitor opens one of them. */
  let lastSearch: { readonly id: string; readonly articleIds: ReadonlySet<string> } | null = null;
  let current: Current | null = null;
  let listener: Subscription | null = null;
  let socket: LiveSocket | null = null;
  let closeSse: (() => void) | null = null;
  let failedConnects = 0;
  let connection: ConnectionState = 'connecting';
  /** The `clientId` of a start not yet answered, repeated by its retries. */
  let pendingStart: string | null = null;
  /** The contact form's ids, kept until the whole submission has landed. */
  let pendingForm: { readonly start: string; readonly message: string } | null = null;
  const uploads = new Map<string, HeldUpload>();
  /** M24-14: the signed `user_id` last sent, and a count of the times all was dropped. */
  let customer: string | null = null;
  let epoch = 0;

  /** Stops what was started before this browser dropped what it held. */
  const assertKept = (held: number): void => {
    if (held !== epoch) {
      throw new TransportError('not_found', 'Another customer is signed in now');
    }
  };

  const report = (state: ConnectionState): void => {
    connection = state;
    listener?.onConnection(state);
  };
  const emit = (event: WidgetEvent): void => listener?.onEvent(event);

  /** M24-14: nothing held for a conversation this browser may no longer see survives it. */
  const forget = (): void => {
    epoch += 1;
    current = null;
    pendingStart = null;
    pendingForm = null;
    uploads.clear();
    closeSse?.();
    closeSse = null;
  };

  const gone = (conversationId: string): void => {
    if (current?.id === conversationId) {
      forget();
      emit({ type: 'gone', conversationId });
    }
  };

  const summary = (): ConversationSummary | null =>
    current === null
      ? null
      : {
          id: current.id,
          status: current.status,
          agent: null,
          department: null,
          visitor_email: current.visitorEmail,
          read_seq: 0,
          ai_handed_off: current.aiHandedOff,
          ...(current.hours === undefined ? {} : { hours: current.hours }),
        };

  const announce = (): void => {
    const conversation = summary();
    if (conversation !== null) {
      emit({ type: 'conversation', conversation });
    }
  };

  const moveTo = (status: ConversationStatus): boolean => {
    if (current === null || current.status === status) {
      return false;
    }
    current.status = status;
    announce();
    return true;
  };

  /** M7-06: the assistant stepped back, once and for good; the UI hides "Talk to a human". */
  const handOver = (handedOff: boolean): boolean => {
    if (current === null || !handedOff || current.aiHandedOff) {
      return false;
    }
    current.aiHandedOff = true;
    announce();
    return true;
  };

  /** M7-06: keeps the hours a frame carries; true when they differ from the ones held. */
  const keepHours = (wire: WireHours | undefined): boolean => {
    if (current === null || wire === undefined) {
      return false;
    }
    const next = toHours(wire);
    const held = current.hours;
    if (
      held?.open === next.open &&
      held.next_open_at === next.next_open_at &&
      held.timezone === next.timezone
    ) {
      return false;
    }
    current.hours = next;
    return true;
  };

  /**
   * What this visitor may read of a pushed record answer, asked for with their
   * credential. A failed read is tried again, then drawn as a bubble that can
   * ask once more.
   */
  const readOwn = async (pushed: WireMessage, attempt = 1): Promise<void> => {
    try {
      const page = await http.get<WidgetMessagePage>(
        conversationPath(
          pushed.conversationId,
          `/messages?after=${String(pushed.seq - 1)}&limit=1`,
        ),
      );
      const own = page.messages.find((message) => message.seq === pushed.seq);
      if (own !== undefined && current?.id === pushed.conversationId) {
        emit({ type: 'message', message: toMessage(own, brandName) });
      }
    } catch {
      if (attempt < 3) {
        setTimeout(() => void readOwn(pushed, attempt + 1), attempt * 1_000);
      } else if (current?.id === pushed.conversationId) {
        emit({
          type: 'message',
          message: {
            ...toMessage(pushed, brandName),
            ai: { kind: 'answer', citations: [], feedback: null, unloaded: true },
          },
        });
      }
    }
  };

  /** One handler for a socket frame and an SSE frame alike: they are the same envelope. */
  const dispatch = (event: string, envelope: WidgetEnvelope<unknown>): void => {
    const mine = (conversationId: string) => current?.id === conversationId;
    switch (event) {
      case EVENTS.message: {
        const message = envelope.data as WireMessage;
        if (!mine(message.conversationId)) {
          return;
        }
        // M24-09: a pushed record answer carries no text for anybody.
        if (message.ai?.hidden === true) {
          void readOwn(message);
          return;
        }
        emit({ type: 'message', message: toMessage(message, brandName) });
        return;
      }
      case EVENTS.receipt: {
        const receipt = envelope.data as WidgetReceipt;
        if (mine(receipt.conversationId)) {
          emit({ type: 'receipt', kind: receipt.kind, seq: receipt.seq });
        }
        return;
      }
      case EVENTS.typing: {
        const typing = envelope.data as WidgetTyping;
        if (mine(typing.conversationId)) {
          emit({
            type: 'typing',
            typing: typing.typing,
            agent: typing.typing ? agentOf(typing.agentName, null, brandName) : null,
          });
        }
        return;
      }
      case EVENTS.queue: {
        const queue = envelope.data as WidgetQueue;
        if (!mine(queue.conversationId) || current?.status === 'ended') {
          return;
        }
        if (queue.position === null) {
          moveTo('active');
        } else {
          moveTo('queued');
          emit({ type: 'queue', position: queue.position, eta_seconds: null });
        }
        return;
      }
      case EVENTS.conversation: {
        const moved = envelope.data as WidgetConversationEvent;
        if (mine(moved.conversationId)) {
          // Hours first, so a frame that also hands off or closes says them once, in that event.
          const hoursMoved = keepHours(moved.hours);
          const handedOver = handOver(moved.aiHandedOff === true);
          const statusMoved = moveTo(statusOf(moved, null));
          if (hoursMoved && !handedOver && !statusMoved) {
            announce();
          }
        }
        return;
      }
      case EVENTS.csat: {
        const csat = envelope.data as WidgetCsat;
        if (mine(csat.conversationId)) {
          emit({ type: 'csat', csat: toCsat(csat) });
        }
        return;
      }
      case EVENTS.presence: {
        const { agentsOnline, agents } = envelope.data as WidgetPresence;
        if (availability !== null) {
          availability = { ...availability, agentsOnline, agents };
          emit({ type: 'presence', availability: toAvailability(availability) });
        }
        return;
      }
    }
  };

  const join = (live: LiveSocket): void => {
    if (current !== null) {
      const conversationId = current.id;
      void live
        .emitWithAck(EVENTS.join, { conversationId })
        .then((ack: WidgetJoinAck) => {
          if (!ack.ok && ack.error.code === 'not_found') {
            gone(conversationId);
          }
        })
        .catch(() => undefined);
    }
  };

  const openStream = (): void => {
    if (current === null || closeSse !== null) {
      // With no conversation there is nothing to stream; REST alone answers.
      report('online');
      return;
    }
    const conversationId = current.id;
    const later = options.setTimeout ?? setTimeout;
    let last = 0;
    let stop: (() => void) | null = null;
    let cancelled = false;
    closeSse = () => {
      cancelled = true;
      stop?.();
    };
    // The fallback is its own chunk: a visitor whose socket connects never reads it.
    // A failed download is tried again; nothing else would.
    const load = (url?: string): void => {
      const chunk: Promise<typeof import('./sse.js')> = url
        ? import(/* @vite-ignore */ url)
        : import('./sse.js');
      chunk.then(
        ({ openSseStream }) => {
          if (!cancelled) {
            stop = openSseStream({
              http,
              conversationId,
              after: () => last,
              onFrame: (frame: SseFrame) => {
                last = Math.max(last, frame.envelope.seq ?? 0);
                dispatch(frame.event, frame.envelope);
              },
              onOpen: () => report('online'),
              onError: () => report('reconnecting'),
              onGone: () => gone(conversationId),
              setTimeout: later,
            });
          }
        },
        (error: unknown) => {
          if (!cancelled) {
            report('reconnecting');
            later(() => load(sseRetryUrl(error)), SSE_IMPORT_RETRY_MS);
          }
        },
      );
    };
    load();
  };

  const fallBackToSse = (): void => {
    socket?.disconnect();
    socket = null;
    openStream();
  };

  const ensureLive = (): void => {
    const secret = store.getItem(key);
    if (secret === null) {
      return;
    }
    if (failedConnects >= attemptsBeforeSse) {
      openStream();
      return;
    }
    if (socket !== null) {
      if (socket.connected) {
        join(socket);
      }
      return;
    }
    const live = openSocket({ brandId: options.brand, visitorSecret: secret });
    socket = live;
    for (const event of Object.values(EVENTS)) {
      live.on(event, (envelope: WidgetEnvelope<unknown>) => dispatch(event, envelope));
    }
    live.on('connect', () => {
      failedConnects = 0;
      join(live);
      report('online');
    });
    live.on('disconnect', (reason: string) => {
      report('reconnecting');
      // Socket.IO does not come back by itself from a disconnect the server asked for.
      if (reason === 'io server disconnect') {
        (options.setTimeout ?? setTimeout)(() => {
          if (socket === live) {
            live.connect();
          }
        }, SERVER_DISCONNECT_RETRY_MS);
      }
    });
    live.on('connect_error', (error: Error & { data?: { code?: string } }) => {
      failedConnects += 1;
      if (FINAL_HANDSHAKE_CODES.has(error.data?.code ?? '')) {
        live.disconnect();
        socket = null;
        return;
      }
      if (failedConnects >= attemptsBeforeSse) {
        fallBackToSse();
      } else if (connection === 'online') {
        report('reconnecting');
      }
    });
  };

  // The browser knows before a socket's ping times out: say so at once, and
  // reconnect the moment it is back, so the UI catches up without anybody
  // pressing anything (DOMAIN-RULES §7).
  const onOffline = () => report('reconnecting');
  const onOnline = () => {
    if (socket?.connected === true) {
      // The socket outlived the outage, so nothing will reconnect it: say so
      // here, and the UI catches up on whatever the outage hid.
      report('online');
    } else if (socket !== null) {
      socket.connect();
    } else if (closeSse === null) {
      ensureLive();
    }
  };

  const conversationPath = (conversationId: string, rest = ''): string =>
    `/conversations/${conversationId}${rest}`;

  const positionOf = async (conversation: WireConversation): Promise<number | null> => {
    if (conversation.state === 'closed') {
      return null;
    }
    try {
      return (await http.get<WidgetQueue>(conversationPath(conversation.id, '/queue'))).position;
    } catch {
      // The socket's join sends the position too; until then it waits in the queue.
      return 1;
    }
  };

  const adopt = async (
    conversation: WireConversation,
    visitorEmail: string | null,
    held = epoch,
  ): Promise<ConversationSummary> => {
    const position = await positionOf(conversation);
    assertKept(held);
    current = {
      id: conversation.id,
      status: statusOf(conversation, position),
      visitorEmail,
      aiHandedOff: conversation.aiHandedOff ?? false,
      hours: conversation.hours === undefined ? undefined : toHours(conversation.hours),
    };
    return toConversation(conversation, position, visitorEmail);
  };

  /** M24-13: both routes answer the outcome and the conversation as it now is. */
  const emailCode = async (
    conversationId: string,
    path: string,
    body: unknown,
  ): Promise<EmailCodeResult> => {
    const result = await http.post<WidgetEmailCodeResult>(
      conversationPath(conversationId, path),
      body,
    );
    if (current?.id === conversationId) {
      current.aiHandedOff ||= result.conversation.aiHandedOff ?? false;
    }
    const summarised = toConversation(result.conversation, null, current?.visitorEmail ?? null);
    return {
      outcome: result.outcome,
      conversation: { ...summarised, email_code: summarised.email_code ?? null },
    };
  };

  const start = async (
    clientId: string,
    input: StartConversationInput,
  ): Promise<WireConversation> => {
    const custom = Object.fromEntries(
      Object.entries(input.fields ?? {}).filter(([, value]) => value.trim() !== ''),
    );
    const prechat = {
      ...(input.name ? { name: input.name } : {}),
      ...(input.email ? { email: input.email } : {}),
      ...(Object.keys(custom).length === 0 ? {} : { custom }),
    };
    const response = await http.post<WidgetStartResponse>('/conversations', {
      clientId,
      ...(Object.keys(prechat).length === 0 ? {} : { prechat }),
      ...(input.captcha_token === undefined ? {} : { captchaToken: input.captcha_token }),
      ...(input.article_id === undefined ? {} : { articleId: input.article_id }),
    });
    return response.conversation;
  };

  const findArticles = async (
    query: string,
    locale: string,
    purpose: 'search' | 'suggest',
  ): Promise<WidgetArticleSearch> =>
    http.get<WidgetArticleSearch>(
      `/articles?q=${encodeURIComponent(query)}&locale=${locale}&purpose=${purpose}`,
    );

  /** Presign, PUT and confirm (ARCHITECTURE §9), once per held file and conversation. */
  const upload = async (conversationId: string, id: string): Promise<string> => {
    const held = uploads.get(id);
    if (held === undefined) {
      return id;
    }
    if (held.uploaded?.conversationId !== conversationId) {
      const presign = await http.post<AttachmentPresignResponse>(
        conversationPath(conversationId, '/attachments'),
        {
          kind: toWireKind(held.kind),
          // `MediaRecorder` names its codec (`audio/webm;codecs=opus`); the api wants the type.
          mime: (held.blob.type.split(';')[0] ?? '').trim() || 'application/octet-stream',
          size: held.blob.size,
          fileName: held.name,
        },
      );
      await http.put(presign.url, presign.headers, held.blob);
      held.uploaded = {
        conversationId,
        attachment: await http.post<WireAttachment>(
          conversationPath(conversationId, `/attachments/${presign.attachmentId}/confirm`),
          {},
        ),
      };
    }
    return held.uploaded.attachment.id;
  };

  const send = async (
    conversationId: string,
    clientId: string,
    text: string,
    attachmentIds: readonly string[],
  ): Promise<WidgetSendResponse> => {
    const held = epoch;
    const ids: string[] = [];
    for (const id of attachmentIds) {
      ids.push(await upload(conversationId, id));
    }
    assertKept(held);
    const response = await http.post<WidgetSendResponse>(
      conversationPath(conversationId, '/messages'),
      { clientId, text, attachmentIds: ids },
    );
    for (const id of attachmentIds) {
      uploads.delete(id);
    }
    return response;
  };

  return {
    async getConfig(locale, candidates) {
      const locales = candidates?.length ? `&locales=${candidates.join(',')}` : '';
      const config = await http.get<WireConfig>(`/config?locale=${locale}${locales}`);
      brandName = config.brandName;
      availability = config.availability;

      return { ...toConfig(config), locale: config.locale };
    },

    captchaChallenge() {
      return http.get<WireCaptchaChallenge>('/captcha/challenge');
    },

    async startSession(identity) {
      // M24-14: before anything is asked, so nothing under way outlives the change.
      if (identity !== null) {
        if (customer !== null && identity.user_id !== customer) {
          forget();
        }
        customer = identity.user_id;
      }
      const session = await http.post<WidgetSession>('/session', {
        ...(identity === null
          ? {}
          : {
              identity: {
                payload: {
                  user_id: identity.user_id,
                  ...(identity.email === undefined ? {} : { email: identity.email }),
                  ...(identity.name === undefined ? {} : { name: identity.name }),
                  ts: identity.ts,
                  ...(identity.site === undefined ? {} : { site: identity.site }),
                },
                signature: identity.signature,
              },
            }),
      });
      if (session.visitorSecret !== null) {
        store.setItem(key, session.visitorSecret);
      }
      const { conversations } = await http.get<WidgetConversationList>('/conversations');
      if (current !== null && !conversations.some(({ id }) => id === current?.id)) {
        gone(current.id);
      }
      // Newest first: the open chat this visitor may pick up again, if any.
      const resumable = conversations.find(
        (conversation) => conversation.state === 'open' && conversation.channel === 'chat',
      );
      return {
        visitor_id: session.visitorId,
        conversation: resumable === undefined ? null : await adopt(resumable, null),
      };
    },

    async startConversation(input) {
      pendingStart ??= uuidv7();
      const held = epoch;
      const conversation = await start(pendingStart, input).catch((error: unknown) => {
        // The start under this id is another customer's now; the next one is new.
        if (isNotFound(error)) {
          pendingStart = null;
        }
        throw error;
      });
      assertKept(held);
      pendingStart = null;
      return adopt(conversation, input.email ?? null, held);
    },

    async sendMessage(conversationId, input) {
      const response = await send(
        conversationId,
        input.client_id,
        input.body,
        input.attachment_ids,
      );
      return toMessage(response.message, brandName);
    },

    async listMessages(conversationId, after) {
      const messages: WireMessage[] = [];
      let cursor = after;
      for (;;) {
        const page = await http.get<WidgetMessagePage>(
          conversationPath(conversationId, `/messages?after=${String(cursor)}&limit=${PAGE_MAX}`),
        );
        messages.push(...page.messages);
        if (!page.hasMore || page.lastSeq <= cursor) {
          break;
        }
        cursor = page.lastSeq;
      }
      return messages.map((message) => toMessage(message, brandName));
    },

    subscribe(conversationId, subscription) {
      listener = subscription;
      if (current?.id !== conversationId) {
        current = null;
      }
      closeSse?.();
      closeSse = null;
      subscription.onConnection(connection);
      network?.addEventListener('offline', onOffline);
      network?.addEventListener('online', onOnline);
      ensureLive();

      return () => {
        if (listener === subscription) {
          listener = null;
        }
        network?.removeEventListener('offline', onOffline);
        network?.removeEventListener('online', onOnline);
        if (conversationId !== null) {
          socket?.emit(EVENTS.leave, { conversationId });
        }
      };
    },

    sendTyping(conversationId, typing) {
      if (socket?.connected === true) {
        socket.emit(EVENTS.typingSet, { conversationId, typing });
        return;
      }
      void http
        .post(conversationPath(conversationId, '/typing'), { typing })
        .catch(() => undefined);
    },

    async markRead(conversationId, seq) {
      if (socket?.connected === true) {
        socket.emit(EVENTS.read, { conversationId, seq });
        return;
      }
      await http.post(conversationPath(conversationId, '/read'), { seq });
    },

    async uploadAttachment(file, name, kind): Promise<Attachment> {
      const id = uuidv7();
      uploads.set(id, { blob: file, name, kind, uploaded: null });
      return {
        id,
        kind,
        name,
        mime: file.type,
        size_bytes: file.size,
        duration_seconds: null,
      };
    },

    async attachmentUrl(conversationId, attachmentId) {
      const held = uploads.get(attachmentId);
      if (held !== undefined) {
        return URL.createObjectURL(held.blob);
      }
      const download = await http.get<{ url: string }>(
        conversationPath(conversationId, `/attachments/${attachmentId}`),
      );
      return download.url;
    },

    async requestTranscript(conversationId, email) {
      await http.post(conversationPath(conversationId, '/transcript'), { email });
    },

    async handOff(conversationId) {
      const conversation = await http.post<WireConversation>(
        conversationPath(conversationId, '/handoff'),
        {},
      );
      if (current?.id === conversationId) {
        current.aiHandedOff = conversation.aiHandedOff ?? true;
        keepHours(conversation.hours);
      }
      return toConversation(
        conversation,
        await positionOf(conversation),
        current?.visitorEmail ?? null,
      );
    },

    requestEmailCode(conversationId, email, locale) {
      return emailCode(conversationId, '/email-code', { email, locale });
    },

    confirmEmailCode(conversationId, code) {
      return emailCode(conversationId, '/email-code/confirm', { code });
    },

    async sendFeedback(conversationId, messageId, feedback) {
      await http.post(conversationPath(conversationId, `/messages/${messageId}/feedback`), {
        feedback,
      });
    },

    async getCsat(conversationId) {
      const { csat } = await http.get<WidgetCsatResponse>(
        conversationPath(conversationId, '/csat'),
      );
      return csat === null ? null : toCsat(csat);
    },

    async rateConversation(conversationId, rating, comment) {
      const { csat } = await http.post<WidgetCsatResponse>(
        conversationPath(conversationId, '/csat'),
        { rating, ...(comment.trim() === '' ? {} : { comment }) },
      );
      return csat === null ? null : toCsat(csat);
    },

    async skipCsat(conversationId) {
      const { csat } = await http.post<WidgetCsatResponse>(
        conversationPath(conversationId, '/csat/skip'),
        {},
      );
      return csat === null ? null : toCsat(csat);
    },

    async submitContactForm(input) {
      pendingForm ??= { start: uuidv7(), message: uuidv7() };
      const form = pendingForm;
      const held = epoch;
      let conversation: WireConversation;
      try {
        conversation = await start(form.start, {
          name: input.name,
          email: input.email,
          fields: input.fields,
          ...(input.captcha_token === undefined ? {} : { captcha_token: input.captcha_token }),
          ...(input.article_id === undefined ? {} : { article_id: input.article_id }),
        });
        assertKept(held);
        await send(conversation.id, form.message, input.message, input.attachment_ids);
      } catch (error) {
        if (isNotFound(error)) {
          pendingForm = null;
        }
        throw error;
      }
      pendingForm = null;
      return { ticket_ref: conversation.reference };
    },

    async searchArticles(query, locale) {
      const found = await findArticles(query, locale, 'search');
      lastSearch =
        found.searchId === null
          ? null
          : { id: found.searchId, articleIds: new Set(found.articles.map(({ id }) => id)) };
      return found.articles;
    },

    async suggestArticles(query, locale) {
      return (await findArticles(query, locale, 'suggest')).articles;
    },

    async getArticle(id, locale) {
      const searchId = lastSearch?.articleIds.has(id) ? lastSearch.id : null;
      const article = await http.get<WireArticle>(
        `/articles/${encodeURIComponent(id)}?locale=${locale}${searchId === null ? '' : `&searchId=${searchId}`}`,
      );
      return toArticle(article);
    },
  };
}
