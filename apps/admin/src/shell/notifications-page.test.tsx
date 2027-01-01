import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../app/routes.tsx';
import { renderApp } from '../test/render.tsx';
import { signedInMockApis } from '../test/signed-in.js';

const DAY_MS = 86_400_000;

describe('NotificationsPage', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('moves its times and day headings on while it stays open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2027-01-01T12:00:00'));
    const apis = await signedInMockApis();
    renderApp(<AppRoutes />, { authApi: apis.auth, initialEntries: ['/notifications'] });
    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(DAY_MS));

    expect(screen.queryByRole('heading', { name: 'Today' })).toBeNull();
  });
});
