import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../../assets/loader.js', import.meta.url), 'utf8');

const BRAND = '0192c3f0-7a2b-7c11-9d0e-0123456789ab';
const VISITOR = `helpdock:${BRAND}:visitor`;
const OWNER = `helpdock:${BRAND}:wordpress-user`;

const config = {
  brand: BRAND,
  cookie: 'helpdock_session',
  widgetUrl: 'https://support.example.com/widget.js',
  identity: true,
  nonceUrl: '/wp-admin/admin-ajax.php?action=rest-nonce',
  identityUrl: '/wp-json/helpdock/v1/identity',
};

const identityFor = (marker) => ({
  ok: true,
  json: async () => ({
    marker,
    payload: { user_id: '7', name: 'سارة', ts: 1 },
    signature: 'a'.repeat(64),
  }),
});
const nonceOk = { ok: true, text: async () => 'n0nce' };
const signedOut = { ok: false, text: async () => '0' };

/** One page load in a browser that keeps `storage` from the page before. */
async function visit({ cookie = '', storage = new Map(), answers = [], settings = config }) {
  const requests = [];
  const loaded = [];
  const commands = [];
  const window = {
    helpdockConfig: settings,
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
    fetch: async (url, options) => {
      requests.push({ url, options });
      const answer = answers.shift();
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    },
  };
  const document = {
    cookie,
    createElement: () => ({ dataset: {} }),
    head: {
      appendChild: (script) => {
        // What the widget would find: the queued commands and the secret it may send.
        for (const args of window.Helpdock?.q ?? []) {
          commands.push(Array.from(args));
        }
        loaded.push({ ...script, visitorSecret: storage.get(VISITOR) ?? null });
      },
    },
  };
  vm.runInNewContext(source, { window, document, AbortSignal });
  await new Promise((resolve) => setImmediate(resolve));
  return { requests, loaded, commands, storage };
}

const customer = (marker) => `other=1; helpdock_session=${marker}`;
const chatOf = (owner) =>
  new Map([[VISITOR, 'their-secret'], ...(owner === '' ? [] : [[OWNER, owner]])]);

describe('the loader', () => {
  it('asks the site nothing for a visitor who is not signed in', async () => {
    const page = await visit({});

    assert.equal(page.requests.length, 0);
    assert.equal(page.loaded[0].src, config.widgetUrl);
    assert.equal(page.loaded[0].dataset.brand, BRAND);
    assert.equal(page.loaded[0].type, 'module');
  });

  it('queues a freshly signed identity before the widget loads', async () => {
    const page = await visit({ cookie: customer('aaa'), answers: [nonceOk, identityFor('aaa')] });

    assert.equal(page.requests[1].options.method, 'POST');
    assert.equal(page.requests[1].options.headers['X-WP-Nonce'], 'n0nce');
    assert.equal(page.requests[1].options.cache, 'no-store');
    const [[command, identity]] = page.commands;
    assert.equal(command, 'identify');
    assert.equal(
      JSON.stringify(identity),
      JSON.stringify({ user_id: '7', name: 'سارة', ts: 1, signature: 'a'.repeat(64) }),
    );
  });

  it('forgets the chat of a customer who signed out, before the widget can read it', async () => {
    const page = await visit({ storage: chatOf('aaa') });

    assert.equal(page.loaded[0].visitorSecret, null);
    assert.equal(page.storage.has(OWNER), false);
  });

  it('forgets the chat of the previous customer when another signs in', async () => {
    const page = await visit({
      cookie: customer('bbb'),
      storage: chatOf('aaa'),
      answers: [nonceOk, identityFor('bbb')],
    });

    assert.equal(page.loaded[0].visitorSecret, null);
    assert.equal(page.storage.get(OWNER), 'bbb');
  });

  it('keeps a chat started before signing in, and the same customer’s own', async () => {
    for (const owner of ['', 'aaa']) {
      const page = await visit({
        cookie: customer('aaa'),
        storage: chatOf(owner),
        answers: [nonceOk, identityFor('aaa')],
      });

      assert.equal(page.loaded[0].visitorSecret, 'their-secret');
    }
  });

  it('trusts the server over a cookie that names somebody else', async () => {
    const page = await visit({
      cookie: customer('aaa'),
      storage: chatOf('aaa'),
      answers: [nonceOk, identityFor('bbb')],
    });

    assert.equal(page.loaded[0].visitorSecret, null);
  });

  it('forgets the chat when the session behind the cookie has ended', async () => {
    const page = await visit({
      cookie: customer('aaa'),
      storage: chatOf('aaa'),
      answers: [signedOut],
    });

    assert.equal(page.loaded[0].visitorSecret, null);
    assert.equal(page.commands.length, 0);
  });

  it('loads an anonymous widget when the site does not answer', async () => {
    const page = await visit({
      cookie: customer('aaa'),
      storage: chatOf('aaa'),
      answers: [new Error('timeout')],
    });

    assert.equal(page.loaded[0].visitorSecret, 'their-secret');
    assert.equal(page.commands.length, 0);
  });

  it('loads no widget and fetches no identity where the chat is hidden, but still forgets', async () => {
    const page = await visit({
      storage: chatOf('aaa'),
      settings: { ...config, widgetUrl: null, identity: false },
    });

    assert.equal(page.loaded.length, 0);
    assert.equal(page.requests.length, 0);
    assert.equal(page.storage.has(VISITOR), false);
  });

  it('does nothing on a page without configuration', async () => {
    const page = await visit({ settings: null, storage: chatOf('aaa') });

    assert.equal(page.loaded.length, 0);
    assert.equal(page.storage.get(VISITOR), 'their-secret');
  });
});
