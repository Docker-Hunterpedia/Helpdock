import type { ConnectionKind, IdentifierKind } from '@helpdock/schemas';
import type { Connector } from './connector.js';
import type { CredentialStore } from './credentials.js';
import type { ConnectionTransport } from './http.js';
import { createOwnSystemConnector, OWN_SYSTEM_SEARCHES_BY } from './own-system.js';
import { createSallaConnector, readSallaShop, renewSalla, SALLA_SEARCHES_BY } from './salla.js';
import { createShopifyConnector, readShopifyShop, SHOPIFY_SEARCHES_BY } from './shopify.js';
import {
  createWooCommerceConnector,
  readWooCommerceShop,
  WOOCOMMERCE_SEARCHES_BY,
} from './woocommerce.js';
import { createZidConnector, readZidShop, renewZid, ZID_SEARCHES_BY } from './zid.js';

/** Which kinds have a connector. A row of a kind without one answers `unsupported`. */

export interface ConnectorConfig {
  readonly baseUrl: string;
  readonly credentials: CredentialStore;
  readonly transport: ConnectionTransport;
}

/** What a shop says of itself when its key is checked. */
export interface ShopIdentity {
  readonly name: string;
  /** Set when the key only reaches orders of the last so many days. */
  readonly recentOnlyDays?: number | undefined;
  /** The vendor did not say what the key may do. */
  readonly accessUnchecked?: boolean;
}

interface ConnectorKind {
  readonly searchesBy: readonly IdentifierKind[];
  readonly create: (config: ConnectorConfig) => Connector;
  /** Present for a shop: the check the admin confirms before the key is used. */
  readonly readShop?: (config: ConnectorConfig, signal: AbortSignal) => Promise<ShopIdentity>;
  /**
   * Present where tokens end if nothing replaces them: replaces the ones that
   * are due, without a look-up. Answers whether it did.
   */
  readonly renew?: (config: ConnectorConfig) => Promise<boolean>;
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
    readShop: (config, signal) => readWooCommerceShop(config, signal),
  },
  shopify: {
    searchesBy: SHOPIFY_SEARCHES_BY,
    create: (config) => createShopifyConnector(config),
    readShop: (config, signal) => readShopifyShop(config, signal),
  },
  zid: {
    searchesBy: ZID_SEARCHES_BY,
    create: (config) => createZidConnector(config),
    readShop: (config, signal) => readZidShop(config, signal),
    renew: (config) => renewZid(config),
  },
  salla: {
    searchesBy: SALLA_SEARCHES_BY,
    create: (config) => createSallaConnector(config),
    readShop: (config, signal) => readSallaShop(config, signal),
    renew: (config) => renewSalla(config),
  },
};

export const RENEWABLE_KINDS = (Object.keys(CONNECTORS) as ConnectionKind[]).filter(
  (kind) => CONNECTORS[kind]?.renew !== undefined,
);

/** @throws {ConnectionError} */
export const renewConnection = async (
  kind: ConnectionKind,
  config: ConnectorConfig,
): Promise<boolean> => (await CONNECTORS[kind]?.renew?.(config)) ?? false;

/** A shop's address and keys are set by connecting it, never edited. */
export const isShopKind = (kind: ConnectionKind): boolean =>
  CONNECTORS[kind]?.readShop !== undefined;

export const readShop = (
  kind: ConnectionKind,
  config: ConnectorConfig,
  signal: AbortSignal,
): Promise<ShopIdentity> | undefined => CONNECTORS[kind]?.readShop?.(config, signal);

export const searchesByKind = (kind: ConnectionKind): readonly IdentifierKind[] =>
  CONNECTORS[kind]?.searchesBy ?? [];

export const createConnector = (
  kind: ConnectionKind,
  config: ConnectorConfig,
): Connector | undefined => CONNECTORS[kind]?.create(config);
