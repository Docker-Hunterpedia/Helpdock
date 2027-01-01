import type { Attachment } from '@helpdock/schemas';
import type { ComposerMode } from '../screens/tickets/composer.tsx';
import type { StagedMacro } from './macro-staging.js';
import type { PendingMessage } from './pending.js';
import { NO_REPLY_TARGET, type ReplyTargetState } from './reply-target.js';

/**
 * What the composer of each ticket holds while the agent is elsewhere.
 *
 * In memory only, on purpose: tickets are never saved on the device, so a
 * reload, a closed window or a sign-out ends every draft. It is everything
 * that decides what Send would do, because a half-restored draft could send
 * something other than what the agent saw. To and Cc are not here: the api
 * holds them as the ticket's participants.
 */

/** The sender an agent picked, and the ticket's own sender at the time of picking. */
export interface FromChoice {
  readonly key: string;
  readonly over: string | null;
}

export interface HeldTimer {
  readonly bankedMs: number;
  readonly running: boolean;
}

export interface ComposerDraft {
  readonly mode: ComposerMode;
  readonly body: string;
  readonly thenStatusId: string;
  readonly replyTarget: ReplyTargetState;
  readonly attachments: readonly Attachment[];
  /** Files still going up; Send waits for them here as it does on screen. */
  readonly uploads: number;
  readonly staged: StagedMacro | null;
  readonly from: FromChoice | null;
  /** Sends not acknowledged yet, so one that fails after the agent left keeps its text. */
  readonly pending: readonly PendingMessage[];
  /** The reply timer (M1-12), whose time goes with the reply. */
  readonly timer: HeldTimer | null;
}

export const EMPTY_DRAFT: ComposerDraft = {
  mode: 'reply',
  body: '',
  thenStatusId: '',
  replyTarget: NO_REPLY_TARGET,
  attachments: [],
  uploads: 0,
  staged: null,
  from: null,
  pending: [],
  timer: null,
};

/** Nothing written, attached, staged, pointed at or on its way: not worth keeping. */
export const isBlankDraft = (draft: ComposerDraft): boolean =>
  draft.body.trim() === '' &&
  draft.attachments.length === 0 &&
  draft.uploads === 0 &&
  draft.staged === null &&
  draft.replyTarget.messageId === null &&
  draft.pending.length === 0;

export const DRAFT_LIMIT = 50;

export interface DraftStore {
  get(key: string): ComposerDraft;
  update(key: string, change: (held: ComposerDraft) => ComposerDraft): void;
  /** A composer is on screen for this key. The answer releases it. */
  open(key: string): () => void;
  isOpen(key: string): boolean;
  subscribe(listener: () => void): () => void;
}

export const draftKey = (userId: string, brandId: string, ticketId: string): string =>
  `${userId}:${brandId}:${ticketId}`;

export function createDraftStore(limit: number = DRAFT_LIMIT): DraftStore {
  /** In the order last written, oldest first. */
  const drafts = new Map<string, ComposerDraft>();
  const onScreen = new Map<string, number>();
  const listeners = new Set<() => void>();

  const evict = (): void => {
    while (drafts.size > limit) {
      const keys = [...drafts.keys()].filter((key) => !onScreen.has(key));
      // A send or a file on its way outlives a draft that is only waiting.
      const oldest =
        keys.find((key) => {
          const held = drafts.get(key);

          return held?.pending.length === 0 && held.uploads === 0;
        }) ?? keys[0];
      if (oldest === undefined) {
        return;
      }
      drafts.delete(oldest);
    }
  };

  const write = (key: string, draft: ComposerDraft): void => {
    drafts.delete(key);
    // A blank draft on screen is kept: its mode is what the composer shows.
    if (onScreen.has(key) || !isBlankDraft(draft)) {
      drafts.set(key, draft);
      evict();
    }
    for (const listener of listeners) {
      listener();
    }
  };

  return {
    get: (key) => drafts.get(key) ?? EMPTY_DRAFT,

    update(key, change) {
      const held = drafts.get(key) ?? EMPTY_DRAFT;
      const next = change(held);
      if (next !== held) {
        write(key, next);
      }
    },

    open(key) {
      onScreen.set(key, (onScreen.get(key) ?? 0) + 1);

      return () => {
        const count = (onScreen.get(key) ?? 1) - 1;
        if (count > 0) {
          onScreen.set(key, count);
          return;
        }
        onScreen.delete(key);
        const held = drafts.get(key);
        if (held !== undefined && isBlankDraft(held)) {
          drafts.delete(key);
        }
      };
    },

    isOpen: (key) => onScreen.has(key),

    subscribe(listener) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };
}
