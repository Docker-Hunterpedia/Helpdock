import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { SERVICE_WORKER_URL } from '../notifications/browser-push.js';

/**
 * The staff app's half of `public/sw.js`: registering it, and taking a
 * notification click without a reload, because a reload loses a half-written
 * reply.
 */

/** A worker that cannot be registered costs push and the offline page, never the app. */
export function registerServiceWorker(
  production: boolean = import.meta.env.PROD,
  target: Window = window,
): void {
  if (!production || !target.isSecureContext || !('serviceWorker' in target.navigator)) {
    return;
  }

  target.navigator.serviceWorker.register(SERVICE_WORKER_URL).catch(() => undefined);
}

const OPEN_MESSAGE = 'helpdock:open';
export const OPENED_MESSAGE = 'helpdock:opened';

/** A same-origin path: `//host` and `/\host` would leave the origin. */
const SAME_ORIGIN_PATH = /^\/(?![/\\])/;

export const openAddressOf = (data: unknown): string | null => {
  if (typeof data !== 'object' || data === null) return null;
  const { type, url } = data as { type?: unknown; url?: unknown };

  return type === OPEN_MESSAGE && typeof url === 'string' && SAME_ORIGIN_PATH.test(url)
    ? url
    : null;
};

/**
 * Answers the worker, then goes there in the client router: the same move as a
 * click on that ticket in the bell.
 */
export function useServiceWorkerNavigation(): void {
  const navigate = useNavigate();

  useEffect(() => {
    const container = 'serviceWorker' in navigator ? navigator.serviceWorker : undefined;
    if (container === undefined) {
      return;
    }
    const onMessage = (event: MessageEvent): void => {
      const url = openAddressOf(event.data);
      if (url === null) {
        return;
      }
      event.ports[0]?.postMessage({ type: OPENED_MESSAGE });
      void navigate(url);
    };

    container.addEventListener('message', onMessage);
    // With `addEventListener`, queued messages wait until this is called.
    container.startMessages?.();

    return () => {
      container.removeEventListener('message', onMessage);
    };
  }, [navigate]);
}
