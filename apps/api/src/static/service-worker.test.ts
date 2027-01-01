import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import type { MessagePort } from 'node:worker_threads';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * `apps/admin/public/sw.js` run in a small fake worker scope: what it caches,
 * which requests it answers, and what a push and a click do (M17-06, M17-08).
 */

const SOURCE = readFileSync(
  path.resolve(import.meta.dirname, '../../../admin/public/sw.js'),
  'utf8',
);
const ORIGIN = 'https://desk.example.com';
const CACHE_NAME = /const CACHE = '([^']+)'/.exec(SOURCE)?.[1] ?? '';

interface FakeRequest {
  readonly url: string;
  readonly method: string;
  readonly mode: string;
}

interface FakeClient {
  url: string;
  visibilityState: string;
  readonly messages: unknown[];
  focused: boolean;
  navigated: string | undefined;
  focus(): Promise<void>;
  navigate(url: string): Promise<void>;
  postMessage(message: unknown, ports: MessagePort[]): void;
}

const windowAt = (
  pathname: string,
  {
    visible = true,
    answers = true,
    controlled = true,
  }: { visible?: boolean; answers?: boolean; controlled?: boolean } = {},
): FakeClient => {
  const client: FakeClient = {
    url: `${ORIGIN}${pathname}`,
    visibilityState: visible ? 'visible' : 'hidden',
    messages: [],
    focused: false,
    navigated: undefined,
    focus: async () => {
      client.focused = true;
    },
    navigate: async (url) => {
      if (!controlled) {
        throw new TypeError('This service worker is not the client’s active service worker.');
      }
      client.navigated = url;
    },
    postMessage: (message, [port]) => {
      client.messages.push(message);
      if (answers) {
        port?.postMessage({ type: 'helpdock:opened' });
      }
    },
  };
  return client;
};

const worker = ({
  windows = [],
  online = true,
  status = 200,
  cacheNames = [],
  missingFiles = [],
}: {
  windows?: FakeClient[];
  online?: boolean;
  status?: number;
  cacheNames?: string[];
  missingFiles?: string[];
} = {}) => {
  const listeners = new Map<string, (event: unknown) => void>();
  const stored = new Map<string, string>();
  const deleted: string[] = [];
  const opened: string[] = [];
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const badges: (number | 'cleared')[] = [];
  const state = { skippedWaiting: false, claimed: false };

  const keyOf = (request: FakeRequest): string => new URL(request.url, ORIGIN).pathname;
  const add = async (request: FakeRequest): Promise<void> => {
    if (missingFiles.includes(keyOf(request))) {
      throw new TypeError('Request failed');
    }
    stored.set(keyOf(request), `stored ${keyOf(request)}`);
  };

  const scope = {
    URL,
    MessageChannel,
    setTimeout,
    clearTimeout,
    Request: class {
      readonly method = 'GET';
      readonly mode = 'no-cors';
      constructor(readonly url: string) {}
    },
    fetch: async (request: FakeRequest) => {
      if (!online) {
        throw new TypeError('Failed to fetch');
      }
      return { status, from: `network ${keyOf(request)}` };
    },
    caches: {
      open: async () => ({
        add,
        addAll: async (requests: FakeRequest[]) => {
          await Promise.all(requests.map(add));
        },
      }),
      match: async (cachedPath: string) => stored.get(cachedPath),
      keys: async () => cacheNames,
      delete: async (name: string) => void deleted.push(name),
    },
    self: {
      location: { origin: ORIGIN },
      navigator: {
        setAppBadge: async (count: number) => void badges.push(count),
        clearAppBadge: async () => void badges.push('cleared'),
      },
      registration: {
        showNotification: async (title: string, options: Record<string, unknown>) =>
          void shown.push({ title, options }),
      },
      clients: {
        matchAll: async () => windows,
        openWindow: async (url: string) => void opened.push(url),
        claim: async () => {
          state.claimed = true;
        },
      },
      skipWaiting: async () => {
        state.skippedWaiting = true;
      },
      addEventListener: (type: string, listener: (event: unknown) => void) =>
        listeners.set(type, listener),
    },
  };
  runInNewContext(SOURCE, scope);

  /** Dispatches a lifecycle, push or click event and waits for what it asked to be waited for. */
  const dispatch = async (type: string, event: Record<string, unknown> = {}): Promise<void> => {
    let pending: Promise<unknown> = Promise.resolve();
    listeners.get(type)?.({
      ...event,
      waitUntil: (work: Promise<unknown>) => {
        pending = work;
      },
    });
    await pending;
  };

  /** The worker's answer to a request, or undefined when it leaves it to the browser. */
  const request = (url: string, { method = 'GET', mode = 'no-cors' } = {}) => {
    let answer: Promise<unknown> | undefined;
    listeners.get('fetch')?.({
      request: { url: new URL(url, ORIGIN).href, method, mode },
      respondWith: (response: Promise<unknown>) => {
        answer = response;
      },
    });
    return answer;
  };

  const push = (data: unknown) => dispatch('push', { data: { json: () => data } });
  const click = (url: unknown) =>
    dispatch('notificationclick', { notification: { close: () => undefined, data: { url } } });

  return { dispatch, request, push, click, stored, deleted, opened, shown, badges, state };
};

afterEach(() => {
  vi.useRealTimers();
});

describe('what the worker keeps', () => {
  it('stores the offline page, its files and two fonts, and nothing else', async () => {
    const sw = worker();

    await sw.dispatch('install');

    expect([...sw.stored.keys()].sort()).toEqual([
      '/_hd/fonts/ibm-plex-sans-arabic-arabic-400-normal.woff2',
      '/_hd/fonts/ibm-plex-sans-latin-400-normal.woff2',
      '/offline.css',
      '/offline.html',
      '/offline.js',
    ]);
    expect(sw.state.skippedWaiting).toBe(true);
  });

  it('installs without a font it cannot fetch', async () => {
    const sw = worker({
      missingFiles: ['/_hd/fonts/ibm-plex-sans-latin-400-normal.woff2'],
    });

    await sw.dispatch('install');

    expect(sw.stored.has('/offline.html')).toBe(true);
    expect(sw.state.skippedWaiting).toBe(true);
  });

  it('does not install without the offline page itself', async () => {
    const sw = worker({ missingFiles: ['/offline.html'] });

    await expect(sw.dispatch('install')).rejects.toThrow('Request failed');
  });

  it('drops its older caches, and no other, when it takes over', async () => {
    const sw = worker({ cacheNames: ['helpdock-offline-old', CACHE_NAME, 'someone-else'] });

    await sw.dispatch('activate');

    expect(sw.deleted).toEqual(['helpdock-offline-old']);
    expect(sw.state.claimed).toBe(true);
  });
});

describe('which requests the worker answers', () => {
  it('passes a page load to the network while there is one', async () => {
    const sw = worker();

    await expect(sw.request('/tickets/42', { mode: 'navigate' })).resolves.toMatchObject({
      from: 'network /tickets/42',
    });
  });

  it.each([502, 503, 504, 520, 526])(
    'answers with the offline page when a proxy says the server is down (%i)',
    async (status) => {
      const sw = worker({ status });
      await sw.dispatch('install');

      await expect(sw.request('/tickets/42', { mode: 'navigate' })).resolves.toBe(
        'stored /offline.html',
      );
    },
  );

  // 0 is the browser's own redirect, which OAuth and SSO come back as.
  it.each([0, 404, 500, 501, 505])('passes an answer of %i on as it is', async (status) => {
    const sw = worker({ status });
    await sw.dispatch('install');

    await expect(sw.request('/tickets/42', { mode: 'navigate' })).resolves.toMatchObject({
      status,
    });
  });

  it('answers a page load that fails on the network with the offline page', async () => {
    const sw = worker({ online: false });
    await sw.dispatch('install');

    await expect(sw.request('/tickets/42', { mode: 'navigate' })).resolves.toBe(
      'stored /offline.html',
    );
  });

  it('answers the offline page’s own files from the cache while offline', async () => {
    const sw = worker({ online: false });
    await sw.dispatch('install');

    await expect(sw.request('/offline.css')).resolves.toBe('stored /offline.css');
  });

  it.each([
    ['an api call', '/api/brands', {}],
    ['a page load under /api', '/api/auth/oauth/google/callback', { mode: 'navigate' }],
    ['a form post', '/sign-in', { method: 'POST', mode: 'navigate' }],
    ['a bundle', '/assets/index-abc.js', {}],
    ['another origin', 'https://s3.example.com/helpdock/file.png', {}],
  ])('leaves %s alone', (_name, url, init) => {
    expect(worker().request(url, init)).toBeUndefined();
  });
});

describe('a push', () => {
  it('shows the notification with the app’s icons and sets the number on the app', async () => {
    const sw = worker();

    await sw.push({ title: 'Replied', body: 'HD-1', url: '/tickets/1', tag: 'n1', badge: 3 });

    expect(sw.shown).toEqual([
      {
        title: 'Replied',
        options: {
          body: 'HD-1',
          tag: 'n1',
          icon: '/icons/icon-192.png',
          badge: '/icons/badge.png',
          data: { url: '/tickets/1' },
        },
      },
    ]);
    expect(sw.badges).toEqual([3]);
  });

  it.each([
    [0, ['cleared']],
    [undefined, []],
    [-1, []],
    ['4', []],
  ])('with a count of %s leaves the number as %j', async (badge, expected) => {
    const sw = worker();

    await sw.push({ title: 'Test', badge });

    expect(sw.badges).toEqual(expected);
    expect(sw.shown).toHaveLength(1);
  });
});

describe('a click on a notification', () => {
  it('asks the visible staff window to go there, without a reload', async () => {
    const hidden = windowAt('/reports', { visible: false });
    const visible = windowAt('/tickets/7');
    const sw = worker({ windows: [hidden, visible] });

    await sw.click('/tickets/42');

    expect(visible.messages).toEqual([{ type: 'helpdock:open', url: '/tickets/42' }]);
    expect(visible.focused).toBe(true);
    expect(visible.navigated).toBeUndefined();
    expect(hidden.messages).toEqual([]);
  });

  // A phone wakes a sleeping window slowly, and a reload loses an unsent reply (M17-07).
  it('does not reload a window that answers after three seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const slow = windowAt('/tickets/7', { answers: false });
    let reply: MessagePort | undefined;
    slow.postMessage = (_message, [port]) => {
      reply = port;
    };
    const sw = worker({ windows: [slow] });

    const clicked = sw.click('/tickets/42');
    await vi.advanceTimersByTimeAsync(3000);
    reply?.postMessage({ type: 'helpdock:opened' });
    await clicked;

    expect(slow.navigated).toBeUndefined();
  });

  it('navigates a window that has not answered within five seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const silent = windowAt('/tickets', { answers: false });
    const sw = worker({ windows: [silent] });

    const clicked = sw.click('/tickets/42');
    await vi.advanceTimersByTimeAsync(4999);
    expect(silent.navigated).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await clicked;

    expect(silent.navigated).toBe(`${ORIGIN}/tickets/42`);
  });

  it('opens a window when the one it found cannot be navigated', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const sw = worker({
      windows: [windowAt('/tickets', { answers: false, controlled: false })],
    });

    const clicked = sw.click('/tickets/42');
    await vi.advanceTimersByTimeAsync(5000);
    await clicked;

    expect(sw.opened).toEqual([`${ORIGIN}/tickets/42`]);
  });

  it.each(['/search', '/notifications', '/you'])('takes over a window on %s', async (pathname) => {
    const window = windowAt(pathname);
    const sw = worker({ windows: [window] });

    await sw.click('/tickets/42');

    expect(window.messages).toEqual([{ type: 'helpdock:open', url: '/tickets/42' }]);
    expect(sw.opened).toEqual([]);
  });

  it.each(['/csat/token', '/unsubscribe/token', '/contact', '/hc/brand/en', '/sign-in/reset'])(
    'never takes over %s',
    async (pathname) => {
      const other = windowAt(pathname);
      const sw = worker({ windows: [other] });

      await sw.click('/tickets/42');

      expect(other.messages).toEqual([]);
      expect(other.focused).toBe(false);
      expect(sw.opened).toEqual([`${ORIGIN}/tickets/42`]);
    },
  );

  it.each([
    'https://evil.example/tickets',
    '//evil.example/tickets',
    '/\\evil.example',
    'tickets/42',
    undefined,
  ])('opens the start page instead of %s', async (url) => {
    const sw = worker();

    await sw.click(url);

    expect(sw.opened).toEqual([`${ORIGIN}/`]);
  });
});
