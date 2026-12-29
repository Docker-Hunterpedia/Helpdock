import { encryptSecret, type Keyring } from '@helpdock/config';
import {
  isShopKind,
  sallaSecret,
  searchesByKind,
  shopifySecret,
  wooCommerceSecret,
  zidSecret,
} from '@helpdock/connections';
import type { Db, DbTransaction, ExternalConnectionRow } from '@helpdock/db';
import {
  CONNECTION_NAME_MAX,
  type Connection,
  type ConnectionCreated,
  type ConnectionCreateRequest,
  type ConnectionList,
  type ConnectionTestRequest,
  type ConnectionTestResult,
  type ConnectionUpdateRequest,
  connectionErrorCodeSchema,
  connectionKindSchema,
  connectionStatusSchema,
  MAX_CONNECTIONS_PER_BRAND,
  normalisePhone,
  SALLA_BASE_URL,
  ZID_BASE_URL,
} from '@helpdock/schemas';
import { NotFoundException } from '@nestjs/common';
import type { BrandActor } from '../context/brand-actor.js';
import { inRequestTenant } from '../tenant/step-transactions.js';
import { issueWebhookSecret } from '../webhooks/webhook-signature.js';
import { auditConnection, type Who } from './connection-audit.js';
import { statusAfter } from './connection-status.js';
import type { ConnectionsRepository } from './connections.repository.js';
import { ConnectionsFailure } from './connections-failure.js';
import type { ConnectionLookupService } from './lookup.service.js';
import { sallaReceived } from './salla.service.js';
import type { WooCommerceApprovals } from './woocommerce-approvals.js';

/**
 * Settings › Connected systems (M24-01): a brand's connections, for its Admin.
 *
 * A secret is sealed under `APP_MASTER_KEY` and never returned, except an own
 * system's signing secret in the answer that creates it. A new address needs
 * the secret again, so a stored credential is never sent to a host its owner
 * did not give it to. A shop's address and keys are never edited.
 * Every change is written to `audit_log`.
 */

export type DestinationCheck = (url: string) => Promise<void>;

/** The shop credential the admin typed, in the shape its connector keeps it. */
const pastedSecret = (request: ConnectionCreateRequest): string | undefined => {
  if (request.kind === 'shopify') {
    return shopifySecret({ clientId: request.clientId, clientSecret: request.clientSecret });
  }
  if (request.kind === 'salla') {
    const { clientId, clientSecret, webhookSecret } = request;
    return sallaSecret({ clientId, clientSecret, webhookSecret });
  }
  if (request.kind === 'zid') {
    return zidSecret({
      clientId: request.clientId,
      clientSecret: request.clientSecret,
      authorization: request.authorizationToken,
      managerToken: request.managerToken,
      refreshToken: request.refreshToken,
    });
  }
  return request.kind === 'woocommerce' &&
    request.consumerKey !== undefined &&
    request.consumerSecret !== undefined
    ? wooCommerceSecret(request.consumerKey, request.consumerSecret)
    : undefined;
};

export interface ConnectionsServiceDeps {
  readonly db: Db;
  readonly repository: ConnectionsRepository;
  readonly keyring: Keyring;
  readonly lookups: ConnectionLookupService;
  readonly approvals: WooCommerceApprovals;
  /** Refuses an address that is not public `https`. */
  readonly checkDestination: DestinationCheck;
}

export class ConnectionsService {
  readonly #deps: ConnectionsServiceDeps;

  constructor(deps: ConnectionsServiceDeps) {
    this.#deps = deps;
  }

  async list({ tx, brandId }: BrandActor): Promise<ConnectionList> {
    const rows = await this.#deps.repository.list(tx);
    return {
      connections: await Promise.all(rows.map((row) => this.#view(brandId, row))),
      limit: MAX_CONNECTIONS_PER_BRAND,
    };
  }

  /**
   * An own system gets a signing secret, returned once. A WooCommerce shop gets
   * the address its owner approves at, unless a key was pasted; a Shopify or Zid
   * app's credentials are typed in.
   */
  async create(actor: BrandActor, request: ConnectionCreateRequest): Promise<ConnectionCreated> {
    const { tx, brandId } = actor;
    const baseUrl =
      request.kind === 'zid'
        ? ZID_BASE_URL
        : request.kind === 'salla'
          ? SALLA_BASE_URL
          : request.baseUrl;
    await this.#deps.checkDestination(baseUrl);
    const departmentIds = await this.#departments(tx, request.departmentIds);
    const signingSecret = request.kind === 'custom' ? issueWebhookSecret() : undefined;
    const pasted = pastedSecret(request);
    const approve = request.kind === 'woocommerce' && pasted === undefined;
    if (approve && !this.#deps.approvals.available) {
      throw new ConnectionsFailure('connection-approval-unavailable');
    }
    if ((await this.#deps.repository.countForInsert(tx, brandId)) >= MAX_CONNECTIONS_PER_BRAND) {
      throw new ConnectionsFailure('connection-limit');
    }

    const secret = signingSecret ?? pasted;
    const row = await this.#deps.repository.insert(tx, {
      // Salla's is in the address its app already sends to.
      ...(request.kind === 'salla' ? { id: request.id } : {}),
      brandId,
      kind: request.kind,
      name: request.name ?? new URL(baseUrl).host.slice(0, CONNECTION_NAME_MAX),
      baseUrl,
      secretEncrypted: secret === undefined ? null : encryptSecret(secret, this.#deps.keyring),
      status: 'pending',
      createdBy: actor.principalType === 'staff' ? actor.principalId : null,
      externalIdIsCustomerId: request.externalIdIsCustomerId ?? false,
      showToAgents: request.showToAgents ?? true,
      useInAutoReply: request.useInAutoReply ?? false,
      departmentIds: departmentIds ?? [],
    });
    await auditConnection(tx, actor, 'connection.created', row.id, {
      kind: row.kind,
      baseUrl: row.baseUrl,
      showToAgents: row.showToAgents,
      useInAutoReply: row.useInAutoReply,
    });

    const connection = await this.#view(brandId, row);
    if (approve) {
      const binding = { brandId, connectionId: row.id };
      return { ...connection, approval: await this.#deps.approvals.issue(binding, row.baseUrl) };
    }
    return signingSecret === undefined ? connection : { ...connection, signingSecret };
  }

  async update(
    actor: BrandActor,
    connectionId: string,
    request: ConnectionUpdateRequest,
  ): Promise<Connection> {
    const { tx, brandId } = actor;
    // Locked: a confirm must apply to the address it was given for.
    const current = await this.#require(tx, connectionId, { lock: true });
    const { baseUrl, secret, confirm, revision, departmentIds: requested, ...switches } = request;
    const moved = baseUrl !== undefined && baseUrl !== current.baseUrl;
    const confirming = confirm === true && current.status === 'pending';
    if (isShopKind(connectionKindSchema.parse(current.kind))) {
      // Its address and key are set by connecting it again, never edited.
      if (moved || secret !== undefined) {
        throw new ConnectionsFailure('connection-reconnect');
      }
      // Confirm only what the admin was shown: the key may have changed since.
      const unreceived =
        current.secretEncrypted === null ||
        (current.kind === 'salla' && !sallaReceived(current, this.#deps.keyring));
      if (confirming && (unreceived || revision !== current.configVersion)) {
        throw new ConnectionsFailure('connection-changed');
      }
    }
    if (moved) {
      if (secret === undefined) {
        throw new ConnectionsFailure('connection-secret-required');
      }
      await this.#deps.checkDestination(baseUrl);
    }
    const departmentIds = await this.#departments(tx, requested);

    const row = await this.#deps.repository.update(tx, connectionId, {
      ...Object.fromEntries(Object.entries(switches).filter(([, value]) => value !== undefined)),
      ...(departmentIds === undefined ? {} : { departmentIds }),
      ...(secret === undefined
        ? {}
        : { secretEncrypted: encryptSecret(secret, this.#deps.keyring) }),
      ...(confirming ? { status: 'connected', lastErrorCode: null } : {}),
      // A new address is untested, whatever else was asked in the same request.
      ...(moved ? { baseUrl, status: 'pending', lastErrorCode: null } : {}),
      // New credentials end a refresh under way: its answer belongs to the old ones.
      ...(moved || secret !== undefined ? { refreshClaim: null, refreshClaimedUntil: null } : {}),
      configVersion: current.configVersion + 1,
    });
    /* c8 ignore next 3 -- the row was read in this transaction a moment ago. */
    if (row === undefined) {
      throw new NotFoundException('No such connection');
    }
    if (moved || secret !== undefined) {
      await this.#deps.lookups.forget(brandId, connectionId);
    }
    if (confirming) {
      await this.#deps.approvals.revoke(brandId, connectionId);
    }
    await auditConnection(tx, actor, 'connection.updated', connectionId, {
      fields: Object.keys(request),
      // The new values, but never the secret.
      ...switches,
      ...(departmentIds === undefined ? {} : { departmentIds }),
      ...(moved ? { baseUrl: row.baseUrl } : {}),
    });

    return this.#view(brandId, row);
  }

  async remove(actor: BrandActor, connectionId: string): Promise<void> {
    if (!(await this.#deps.repository.delete(actor.tx, connectionId))) {
      throw new NotFoundException('No such connection');
    }
    await this.#deps.lookups.forget(actor.brandId, connectionId);
    await this.#deps.approvals.revoke(actor.brandId, connectionId);
    await auditConnection(actor.tx, actor, 'connection.deleted', connectionId);
  }

  /**
   * Looks up an address the admin types. Runs under `@StepTransactions()`: the
   * system is asked with no transaction open.
   */
  async test(
    who: Who,
    connectionId: string,
    { kind, value }: ConnectionTestRequest,
  ): Promise<ConnectionTestResult> {
    const { db, repository, lookups } = this.#deps;
    const connection = await inRequestTenant(db, (tx) => this.#require(tx, connectionId));

    const started = performance.now();
    // An external id typed by the admin is the system's own, whatever the switch says.
    const probed =
      kind === 'externalId' ? { ...connection, externalIdIsCustomerId: true } : connection;
    const phone = kind === 'phone' ? normalisePhone(value) : undefined;
    const sent = { value: phone?.ok ? phone.value : value, verified: false };
    // One literal per kind: the request names which, never a property to write.
    const customers = {
      email: { email: sent },
      phone: { phone: sent },
      externalId: { externalId: sent },
    };
    const { outcome } = await lookups.probe(who.brandId, probed, {
      purpose: 'agent',
      customer: customers[kind],
      recordNumber: null,
      limit: 20,
    });
    const durationMs = Math.round(performance.now() - started);
    const code = outcome.status === 'error' ? outcome.code : null;

    await inRequestTenant(db, async (tx) => {
      const change = statusAfter(connection, outcome, { test: true });
      if (change !== undefined) {
        await repository.recordOutcome(tx, connection, change);
      }
      await auditConnection(tx, who, 'connection.tested', connectionId, { outcome: code ?? 'ok' });
    });

    return {
      outcome: code === null ? 'ok' : 'error',
      records: outcome.status === 'records' ? outcome.records.length : 0,
      ...(outcome.status !== 'error' && outcome.recentOnlyDays !== undefined
        ? { recentOnlyDays: outcome.recentOnlyDays }
        : {}),
      code,
      durationMs,
    };
  }

  async #require(
    tx: DbTransaction,
    connectionId: string,
    options?: { readonly lock: boolean },
  ): Promise<ExternalConnectionRow> {
    const row = await this.#deps.repository.find(tx, connectionId, options);
    if (row === undefined) {
      throw new NotFoundException('No such connection');
    }
    return row;
  }

  async #departments(
    tx: DbTransaction,
    ids: readonly string[] | undefined,
  ): Promise<string[] | undefined> {
    if (ids === undefined) {
      return undefined;
    }
    const unique = [...new Set(ids)];
    if (
      unique.length > 0 &&
      (await this.#deps.repository.countDepartments(tx, unique)) !== unique.length
    ) {
      throw new ConnectionsFailure('connection-department-unknown');
    }
    return unique;
  }

  async #view(brandId: string, row: ExternalConnectionRow): Promise<Connection> {
    const kind = connectionKindSchema.parse(row.kind);
    return {
      id: row.id,
      kind,
      name: row.name,
      baseUrl: row.baseUrl,
      status: connectionStatusSchema.parse(row.status),
      lastErrorCode: connectionErrorCodeSchema.nullable().parse(row.lastErrorCode),
      externalIdIsCustomerId: row.externalIdIsCustomerId,
      showToAgents: row.showToAgents,
      useInAutoReply: row.useInAutoReply,
      departmentIds: row.departmentIds,
      searchesBy: [...searchesByKind(kind)],
      lastLookupAt: await this.#deps.lookups.lastLookupAt(brandId, row.id),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
