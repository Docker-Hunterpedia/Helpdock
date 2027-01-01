import { createContext, type ReactNode, useContext, useSyncExternalStore } from 'react';
import type { Installable, InstallStatus } from './installable.js';
import type { System } from './platform.js';

const InstallContext = createContext<Installable | null>(null);

export function InstallProvider({
  installable,
  children,
}: {
  readonly installable: Installable;
  readonly children: ReactNode;
}): ReactNode {
  return <InstallContext.Provider value={installable}>{children}</InstallContext.Provider>;
}

export function useInstall(): {
  readonly status: InstallStatus;
  readonly system: System;
  prompt(): Promise<void>;
} {
  const installable = useContext(InstallContext);
  if (!installable) {
    throw new Error('useInstall needs an <InstallProvider> above it');
  }
  const status = useSyncExternalStore(
    (listener) => installable.subscribe(listener),
    () => installable.status(),
  );

  return { status, system: installable.system(), prompt: () => installable.prompt() };
}
