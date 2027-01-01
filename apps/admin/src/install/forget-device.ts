import { useCallback } from 'react';
import type { BrowserPush } from '../notifications/browser-push.js';
import { useBrowserPush } from '../notifications/context.tsx';
import { storePushSubscriptionId } from '../notifications/push-storage.js';
import { showAppBadge } from './app-badge.js';

/**
 * What signing out does to this browser (M17-06). The api ends the session's
 * subscription itself; this drops the browser's half. Nothing is awaited: a
 * slow or broken push service must not keep somebody signed in, and a
 * subscription that survives is dropped at the next start, because its id has
 * been forgotten.
 */
export function forgetDevice(push: BrowserPush): void {
  storePushSubscriptionId(null);
  showAppBadge(0);
  void push.unsubscribe().catch(() => undefined);
}

export function useForgetDevice(): () => void {
  const push = useBrowserPush();

  return useCallback(() => {
    forgetDevice(push);
  }, [push]);
}
