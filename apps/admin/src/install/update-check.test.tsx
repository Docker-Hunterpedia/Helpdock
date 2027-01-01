import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '../app/providers.tsx';
import {
  fetchServedVersion,
  isOtherVersion,
  updateChecksEnabled,
  versionOf,
} from './update-check.js';
import { UpdateProvider, useCheckForUpdate } from './update-strip.tsx';

const page = (version: string): string =>
  `<!doctype html><head><meta name="helpdock:version" content="${version}"></head><body></body>`;

describe('the served version', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is read from the meta, and is empty when there is none', () => {
    expect(versionOf(page('1.12.0'))).toBe('1.12.0');
    expect(versionOf('<p>bad gateway</p>')).toBe('');
  });

  it('is fetched past the cache, and an error page says nothing', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(page('1.12.0')))
      .mockResolvedValueOnce(new Response(page('9'), { status: 503 }));
    vi.stubGlobal('fetch', fetcher);

    expect(await fetchServedVersion()).toBe('1.12.0');
    expect(await fetchServedVersion()).toBe('');
    expect(fetcher).toHaveBeenCalledWith('/', { cache: 'no-store' });
  });

  it('differs only when both sides say a version', () => {
    expect(isOtherVersion('1.11.0', '1.12.0')).toBe(true);
    expect(isOtherVersion('1.12.0', '1.12.0')).toBe(false);
    expect(isOtherVersion('1.12.0', '')).toBe(false);
    expect(isOtherVersion('', '1.12.0')).toBe(false);
  });

  it('is not asked for in development or against the mock api', () => {
    expect(updateChecksEnabled(true, false)).toBe(true);
    expect(updateChecksEnabled(false, false)).toBe(false);
    expect(updateChecksEnabled(true, true)).toBe(false);
  });
});

describe('the update strip', () => {
  let ask: () => void = () => undefined;

  function Asker(): ReactNode {
    ask = useCheckForUpdate();
    return null;
  }

  const renderStrip = (fetchVersion: () => Promise<string>, reload = vi.fn()) => {
    render(
      <AppProviders router={({ children }) => <>{children}</>}>
        <UpdateProvider enabled running="1.11.0" fetchVersion={fetchVersion} reload={reload}>
          <Asker />
        </UpdateProvider>
      </AppProviders>,
    );

    return reload;
  };

  const becomeVisible = () =>
    act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('appears when the window comes back to a newer server, and only Reload reloads', async () => {
    const reload = renderStrip(() => Promise.resolve('1.12.0'));
    expect(screen.queryByText(/Helpdock was updated/)).not.toBeInTheDocument();

    await becomeVisible();

    expect(screen.getByRole('status')).toHaveTextContent(
      'Helpdock was updated. Finish the reply you are writing, then reload.',
    );
    expect(reload).not.toHaveBeenCalled();
    await userEvent
      .setup({ advanceTimers: vi.advanceTimersByTime })
      .click(screen.getByRole('button', { name: 'Reload' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('asks at most once a minute, and again every 30 minutes', async () => {
    const fetchVersion = vi.fn(() => Promise.resolve('1.11.0'));
    renderStrip(fetchVersion);

    await becomeVisible();
    await act(async () => {
      ask();
    });
    expect(fetchVersion).toHaveBeenCalledTimes(1);

    await act(() => vi.advanceTimersByTimeAsync(30 * 60_000));
    expect(fetchVersion).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/Helpdock was updated/)).not.toBeInTheDocument();
  });

  it('says nothing when the server cannot be reached', async () => {
    renderStrip(() => Promise.reject(new Error('offline')));

    await becomeVisible();

    expect(screen.queryByText(/Helpdock was updated/)).not.toBeInTheDocument();
  });
});
