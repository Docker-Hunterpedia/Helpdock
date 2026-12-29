/**
 * `@helpdock/connections` — read-only look-ups of a customer's records in the
 * systems a brand connects (M24, DOMAIN-RULES §22).
 */
export type {
  ConnectionErrorCode,
  ConnectionKind,
  CustomerIdentifiers,
  CustomerRecord,
  Identifier,
  IdentifierKind,
  LookedUpRecord,
  RecordAudience,
  RecordField,
} from '@helpdock/schemas';
export type {
  Connector,
  FoundRecord,
  LookupQuery,
  LookupResult,
  RecordOwner,
  ResolvedIdentifier,
} from './connector.js';
export {
  type CredentialStore,
  type Credentials,
  REFRESH_TIMEOUT_MS,
  type Rotate,
} from './credentials.js';
export { type EligibilityFacts, eligibleConnections } from './eligibility.js';
export { ConnectionError, REFUSED_CREDENTIAL_CODES } from './errors.js';
export type { ConnectionFetch, ConnectionTransport } from './http.js';
export { requestJson } from './http.js';
export { type ConnectionSettings, LOOKUP_TIMEOUT_MS, lookUpRecords, queryFor } from './lookup.js';
export {
  createOwnSystemConnector,
  OWN_SYSTEM_CONTRACT_VERSION,
  OWN_SYSTEM_MAX_BYTES,
  type OwnSystemOptions,
  ownSystemRequestBody,
} from './own-system.js';
export { acceptedRecords, recordForAudience } from './records.js';
export {
  type ConnectorConfig,
  createConnector,
  isShopKind,
  RENEWABLE_KINDS,
  readShop,
  renewConnection,
  type ShopIdentity,
  searchesByKind,
} from './registry.js';
export {
  createSallaConnector,
  openSallaSecret,
  readSallaShop,
  SALLA_API,
  SALLA_MAX_BYTES,
  SALLA_RENEW_BEFORE_MS,
  SALLA_TOKEN_URL,
  SALLA_USER_INFO_URL,
  type SallaOptions,
  type SallaSecret,
  sallaExpiry,
  sallaSecret,
} from './salla.js';
export {
  createShopifyConnector,
  readShopifyShop,
  SHOPIFY_API_VERSION,
  SHOPIFY_MAX_BYTES,
  type ShopifyOptions,
  shopifySecret,
} from './shopify.js';
export {
  createWooCommerceConnector,
  readWooCommerceShop,
  WOOCOMMERCE_MAX_BYTES,
  type WooCommerceOptions,
  wooCommerceSecret,
  wooCommerceUrl,
} from './woocommerce.js';
export {
  createZidConnector,
  readZidShop,
  ZID_API,
  ZID_MAX_BYTES,
  ZID_TOKEN_URL,
  ZID_TRACKED_ORDERS,
  type ZidOptions,
  type ZidTokens,
  zidSecret,
} from './zid.js';
