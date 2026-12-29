import { createContext, type ReactNode, useContext } from 'react';
import type { ConnectionsApi } from './api.js';

/** The connected-systems adapter, in a context of its own as `DevelopersApiProvider` is. */
const ConnectionsApiContext = createContext<ConnectionsApi | null>(null);

export function ConnectionsApiProvider({
  api,
  children,
}: {
  readonly api: ConnectionsApi;
  readonly children: ReactNode;
}): ReactNode {
  return <ConnectionsApiContext.Provider value={api}>{children}</ConnectionsApiContext.Provider>;
}

export function useConnectionsApi(): ConnectionsApi {
  const api = useContext(ConnectionsApiContext);
  if (!api) {
    throw new Error('useConnectionsApi needs a <ConnectionsApiProvider> above it');
  }
  return api;
}
