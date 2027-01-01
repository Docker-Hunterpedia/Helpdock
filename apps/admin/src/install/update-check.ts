/**
 * Whether the server is running another version than this page was built
 * from. Nothing reloads by itself: the strip asks, the person decides.
 */

export const UPDATE_CHECK_INTERVAL_MS = 30 * 60_000;
export const UPDATE_CHECK_MINIMUM_GAP_MS = 60_000;

/** Set to `on` in a mock Playwright project to have it check as production does. */
export const MOCK_UPDATES_STORAGE = 'helpdock.mock.updates';

export const versionOf = (html: string): string => {
  const meta = new DOMParser()
    .parseFromString(html, 'text/html')
    .querySelector('meta[name="helpdock:version"]');

  return meta?.getAttribute('content')?.trim() ?? '';
};

/** An empty or unreadable version on either side says nothing. */
export const isOtherVersion = (running: string, served: string): boolean =>
  running !== '' && served !== '' && running !== served;

export async function fetchServedVersion(): Promise<string> {
  const response = await fetch('/', { cache: 'no-store' });

  return response.ok ? versionOf(await response.text()) : '';
}

const mockAsks = (): boolean => {
  try {
    return window.localStorage.getItem(MOCK_UPDATES_STORAGE) === 'on';
  } catch {
    return false;
  }
};

/** Never against the dev server or the mock api, unless a browser test asks. */
export const updateChecksEnabled = (
  production: boolean = import.meta.env.PROD,
  mock: boolean = import.meta.env.VITE_AUTH_API === 'mock',
): boolean => (production && !mock) || (mock && mockAsks());
