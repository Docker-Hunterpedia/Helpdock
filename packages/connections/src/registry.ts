import type { ConnectionKind, IdentifierKind } from '@helpdock/schemas';
import type { Connector } from './connector.js';
import type { CredentialStore } from './credentials.js';
import type { ConnectionTransport } from './http.js';
import { createOwnSystemConnector, OWN_SYSTEM_SEARCHES_BY } from './own-system.js';
import { createWooCommerceConnector, WOOCOMMERCE_SEARCHES_BY } from './woocommerce.js';

/**
 * Which kinds have a connector. M24-04 to M24-06 add the other shops here; a row
 * of a kind without one answers `unsupported`.
 */

export interface ConnectorConfig {
  readonly baseUrl: string;
  readonly credentials: CredentialStore;
  readonly transport: ConnectionTransport;
}

interface ConnectorKind {
  readonly searchesBy: readonly IdentifierKind[];
  readonly create: (config: ConnectorConfig) => Connector;
}

const CONNECTORS: Readonly<Partial<Record<ConnectionKind, ConnectorKind>>> = {
  custom: {
    searchesBy: OWN_SYSTEM_SEARCHES_BY,
    create: ({ baseUrl, credentials, transport }) =>
      createOwnSystemConnector({ url: baseUrl, credentials, transport }),
  },
  woocommerce: {
    searchesBy: WOOCOMMERCE_SEARCHES_BY,
    create: (config) => createWooCommerceConnector(config),
  },
};

export const searchesByKind = (kind: ConnectionKind): readonly IdentifierKind[] =>
  CONNECTORS[kind]?.searchesBy ?? [];

export const createConnector = (
  kind: ConnectionKind,
  config: ConnectorConfig,
): Connector | undefined => CONNECTORS[kind]?.create(config);
