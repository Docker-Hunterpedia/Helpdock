import { type ReactNode, useEffect, useRef } from 'react';
import { useRealtime } from '../realtime/realtime-provider.tsx';
import { useCheckForUpdate } from './update-strip.tsx';
import { useAppBadge, useReportDevice } from './use-running-app.js';

/**
 * What the running app does for a signed-in person, mounted once per session
 * rather than per screen: the icon number, reporting this device, and looking
 * for a newer server when the socket comes back (a server restart drops it).
 */
export function SessionRuntime(): ReactNode {
  useReportDevice();
  useAppBadge();

  const { connection } = useRealtime();
  const check = useCheckForUpdate();
  const connected = useRef(false);
  const dropped = useRef(false);

  useEffect(() => {
    if (connection !== 'connected') {
      dropped.current = connected.current;
      return;
    }
    if (dropped.current) {
      check();
    }
    connected.current = true;
    dropped.current = false;
  }, [connection, check]);

  return null;
}
