import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listenForInstallPrompt } from './install/installable.js';

vi.mock('react-dom/client', () => ({ createRoot: () => ({ render: () => undefined }) }));
vi.mock('./install/installable.js', () => ({ listenForInstallPrompt: vi.fn() }));
vi.mock('./install/service-worker.js', () => ({ registerServiceWorker: vi.fn() }));
vi.mock('./app/providers.tsx', () => ({ AppProviders: () => null }));
vi.mock('./app/routes.tsx', () => ({ AppRoutes: () => null }));
vi.mock('./screens/csat/csat-app.tsx', () => ({ CsatApp: () => null }));
vi.mock('./screens/unsubscribe/unsubscribe-app.tsx', () => ({ UnsubscribeApp: () => null }));

/** M17-06: the staff app alone is installable, never a customer's page. */
describe('start-up', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.mocked(listenForInstallPrompt).mockClear();
    document.body.innerHTML = '<div id="root"></div>';
  });
  afterEach(() => {
    window.history.pushState({}, '', '/');
  });

  it.each([
    ['the staff app', '/tickets', 1],
    ['the rating page', '/csat/a-token', 0],
    ['the unsubscribe page', '/unsubscribe/a-token', 0],
  ])('on %s', async (_where, path, times) => {
    window.history.pushState({}, '', path);

    await import('./main.tsx');

    expect(listenForInstallPrompt).toHaveBeenCalledTimes(times);
  });
});
