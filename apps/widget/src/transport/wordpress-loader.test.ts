// @vitest-environment node
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { secretKeyFor } from './remote.js';

// The WordPress plugin's loader removes the widget's stored secret by name when
// its user signs out. It cannot import that name, so this holds the two together.
const loader = readFileSync(
  new URL('../../../../integrations/wordpress/assets/loader.js', import.meta.url),
  'utf8',
);
const BRAND = '0192c3f0-7a2b-7c11-9d0e-0123456789ab';

describe('the WordPress loader', () => {
  it('forgets the secret this transport stores, when its user has signed out', () => {
    // Every other key answers with a previous user, whatever the loader calls its record.
    const storage = new Map([[secretKeyFor(BRAND), 'their-secret']]);
    const window = {
      helpdockConfig: { brand: BRAND, cookie: 'helpdock_session', widgetUrl: null },
      localStorage: {
        getItem: (key: string) =>
          key === secretKeyFor(BRAND) ? (storage.get(key) ?? null) : 'the-previous-user',
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
    };

    runInNewContext(loader, { window, document: { cookie: '' } });

    expect(storage.has(secretKeyFor(BRAND))).toBe(false);
  });
});
