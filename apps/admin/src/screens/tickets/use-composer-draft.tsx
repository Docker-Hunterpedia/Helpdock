import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from 'react';
import {
  type ComposerDraft,
  createDraftStore,
  type DraftStore,
  draftKey,
} from '../../tickets/composer-drafts.js';

const DraftsContext = createContext<{ store: DraftStore; userId: string } | null>(null);

/**
 * Mounted inside the session: signing out, or a session that ended, unmounts it
 * and every draft with it, and another person gets a store of their own.
 */
export function ComposerDraftsProvider({
  userId,
  children,
}: {
  readonly userId: string;
  readonly children: ReactNode;
}): ReactNode {
  const value = useMemo(() => ({ store: createDraftStore(), userId }), [userId]);

  return <DraftsContext.Provider value={value}>{children}</DraftsContext.Provider>;
}

export interface ComposerDraftHandle {
  readonly draft: ComposerDraft;
  /** The draft as it is now, for a callback that may run after the agent has left. */
  read(): ComposerDraft;
  /** Whether a composer for this ticket is showing, this one or a later one. */
  onScreen(): boolean;
  /** Writes several fields at once, so the draft is never blank in between. */
  update(change: (held: ComposerDraft) => ComposerDraft): void;
  /**
   * Writes one field of this ticket's draft. The setter stays bound to its
   * ticket, so a late upload or a late refusal lands here and nowhere else.
   */
  set<K extends keyof ComposerDraft>(
    field: K,
    next: ComposerDraft[K] | ((held: ComposerDraft[K]) => ComposerDraft[K]),
  ): void;
}

export function useComposerDraft(brandId: string, ticketId: string): ComposerDraftHandle {
  const context = useContext(DraftsContext);
  if (context === null) {
    throw new Error('useComposerDraft needs a <ComposerDraftsProvider> above it');
  }
  const { store, userId } = context;
  const key = draftKey(userId, brandId, ticketId);
  const draft = useSyncExternalStore(store.subscribe, () => store.get(key));

  useEffect(() => store.open(key), [store, key]);

  const read = useCallback(() => store.get(key), [store, key]);
  const onScreen = useCallback(() => store.isOpen(key), [store, key]);
  const update = useCallback<ComposerDraftHandle['update']>(
    (change) => {
      store.update(key, change);
    },
    [store, key],
  );
  const set = useCallback<ComposerDraftHandle['set']>(
    (field, next) => {
      store.update(key, (held) => {
        const value =
          typeof next === 'function'
            ? (next as (current: ComposerDraft[typeof field]) => ComposerDraft[typeof field])(
                held[field],
              )
            : next;

        return Object.is(value, held[field]) ? held : { ...held, [field]: value };
      });
    },
    [store, key],
  );

  return { draft, read, onScreen, update, set };
}
