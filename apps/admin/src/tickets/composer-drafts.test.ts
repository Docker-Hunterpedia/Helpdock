import { describe, expect, it, vi } from 'vitest';
import {
  createDraftStore,
  type DraftStore,
  draftKey,
  EMPTY_DRAFT,
  isBlankDraft,
} from './composer-drafts.js';

const KEY = draftKey('lina', 'helpdock', 'ticket-1');

const write = (store: DraftStore, key: string, body: string): void => {
  store.update(key, (held) => ({ ...held, body }));
};

const pending = {
  clientId: 'c1',
  kind: 'public' as const,
  bodyHtml: '<p>Sent</p>',
  bodyText: 'Sent',
  attachmentIds: [],
  createdAt: '2026-10-01T09:00:00.000Z',
  sentAt: 0,
  state: 'sending' as const,
};

describe('the draft store', () => {
  it.each([
    ['another person', draftKey('omar', 'helpdock', 'ticket-1')],
    ['another brand', draftKey('lina', 'helpdock-eu', 'ticket-1')],
    ['another ticket', draftKey('lina', 'helpdock', 'ticket-2')],
  ])('never shows a draft to %s', (_who, other) => {
    const store = createDraftStore();

    write(store, KEY, 'Only here');

    expect(store.get(other)).toBe(EMPTY_DRAFT);
    expect(store.get(KEY).body).toBe('Only here');
  });

  it('tells its readers, and only when something changed', () => {
    const store = createDraftStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    write(store, KEY, 'a');
    store.update(KEY, (held) => held);
    unsubscribe();
    write(store, KEY, 'b');

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('keeps a blank composer’s choices while it is on screen, and drops them when it leaves', () => {
    const store = createDraftStore();
    const close = store.open(KEY);

    store.update(KEY, (held) => ({ ...held, mode: 'note' }));
    expect(store.get(KEY).mode).toBe('note');
    close();

    expect(store.get(KEY)).toBe(EMPTY_DRAFT);
  });

  it('forgets a draft emptied after the agent left', () => {
    const store = createDraftStore();
    store.update(KEY, (held) => ({ ...held, mode: 'note', pending: [pending] }));

    store.update(KEY, (held) => ({ ...held, pending: [] }));

    expect(store.get(KEY)).toBe(EMPTY_DRAFT);
  });

  it.each([
    ['text', { body: 'x' }],
    ['a file still going up', { uploads: 1 }],
    ['a send on its way', { pending: [pending] }],
    ['an email being answered', { replyTarget: { messageId: 'm1', unavailable: false } }],
  ])('counts %s as worth keeping', (_what, change) => {
    expect(isBlankDraft({ ...EMPTY_DRAFT, ...change })).toBe(false);
  });

  it('drops the oldest draft past the limit, but not one on screen or with a send or file out', () => {
    const store = createDraftStore(4);
    const close = store.open('on-screen');
    write(store, 'on-screen', 'open');
    store.update('sending', (held) => ({ ...held, pending: [pending] }));
    store.update('uploading', (held) => ({ ...held, uploads: 1 }));
    write(store, 'old', 'old');
    write(store, 'new', 'new');

    expect(store.get('old')).toBe(EMPTY_DRAFT);
    expect(store.get('on-screen').body).toBe('open');
    expect(store.get('sending').pending).toHaveLength(1);
    expect(store.get('uploading').uploads).toBe(1);
    expect(store.get('new').body).toBe('new');
    close();
  });
});
