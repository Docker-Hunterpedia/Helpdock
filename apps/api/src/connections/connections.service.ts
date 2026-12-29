import { encryptSecret, type Keyring } from '@helpdock/config';
import { searchesByKind } from '@helpdock/connections';
import { auditLog, type Db, type DbTransaction, type ExternalConnectionRow } from '@helpdock/db';
import {
  type Connection,
  type ConnectionCreateRequest,
  type ConnectionList,
  type ConnectionTestRequest,
  type ConnectionTestResult,
  type ConnectionUpdateRequest,
  type ConnectionWithSecret,
  connectionErrorCodeSchema,
  connectionKindSchema,
  connectionStatusSchema,
  MAX_CONNECTIONS_PER_BRAND,
  normalisePhone,
} from '@helpdock/schemas';
import { NotFoundException } from '@nestjs/common';
import type { BrandActor } from '../context/brand-actor.js';
import { inRequestTenant } from '../tenant/step-transactions.js';
import { issueWebhookSecret } from '../webhooks/webhook-signature.js';
import { statusAfter } from './connection-status.js';
import type { ConnectionsRepository } from './connections.repository.js';
import { ConnectionsFailure } from './connections-failure.js';
import type { ConnectionLookupService } from './lookup.service.js';

/**
 * Settings › Connected systems (M24-01): a brand's connections, for its Admin.
 *
 * A secret is sealed under `APP_MASTER_KEY` and never returned, except an own
 * system's signing secret in the answer that creates it. A new address needs
 * the secret again, so a stored credential is never sent to a host its owner
 * did not give it to. Every change is written to `audit_log`.
 */

export type DestinationCheck = (url: string) => Promise<void>;

export interface ConnectionsServiceDeps {
  readonly db: Db;
  readonly repository: ConnectionsRepository;
  readonly keyring: Keyring;
  readonly lookups: ConnectionLookupService;
  /** Refuses an address that is not public `https`. */
  readonly checkDestination: DestinationCheck;
}

interface Who {
  readonly brandId: string;
  readonly principalType: 'staff' | 'apikey';
  readonly principalId: string;
}

type ConnectionAuditAction =
  | 'connection.created'
  | 'connection.updated'
  | 'connection.deleted'
  | 'connection.tested';

const audit = async (
  tx: DbTransaction,
  { brandId, principalType, principalId }: Who,
  action: ConnectionAuditAction,
  connectionId: string,
  meta: Record<string, unknown> = {},
): Promise<void> => {
  await tx.insert(auditLog).values({
    brandId,
    actorType: principalType,
    actorId: principalId,
    action,
    targetType: 'external_connection',
    targetId: connectionId,
    meta,
  });
};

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

  async create(actor: BrandActor, request: ConnectionCreateRequest): Promise<ConnectionWithSecret> {
    const { tx, brandId } = actor;
    await this.#deps.checkDestination(request.baseUrl);
    const departmentIds = await this.#departments(tx, request.departmentIds);
    if ((await this.#deps.repository.countForInsert(tx, brandId)) >= MAX_CONNECTIONS_PER_BRAND) {
      throw new ConnectionsFailure('connection-limit');
    }

    const signingSecret = issueWebhookSecret();
    const row = await this.#deps.repository.insert(tx, {
      brandId,
      kind: request.kind,
      name: request.name,
      baseUrl: request.baseUrl,
      secretEncrypted: encryptSecret(signingSecret, this.#deps.keyring),
      status: 'pending',
      createdBy: actor.principalType === 'staff' ? actor.principalId : null,
      externalIdIsCustomerId: request.externalIdIsCustomerId ?? false,
      showToAgents: request.showToAgents ?? true,
      useInAutoReply: request.useInAutoReply ?? false,
      departmentIds: departmentIds ?? [],
    });
    await audit(tx, actor, 'connection.created', row.id, {
      kind: row.kind,
      baseUrl: row.baseUrl,
      showToAgents: row.showToAgents,
      useInAutoReply: row.useInAutoReply,
    });

    return { ...(await this.#view(brandId, row)), signingSecret };
  }

  async update(
    actor: BrandActor,
    connectionId: string,
    request: ConnectionUpdateRequest,
  ): Promise<Connection> {
    const { tx, brandId } = actor;
    // Locked: a confirm must apply to the address it was given for.
    const current = await this.#require(tx, connectionId, { lock: true });
    const { baseUrl, secret, confirm, departmentIds: requested, ...switches } = request;
    const moved = baseUrl !== undefined && baseUrl !== current.baseUrl;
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
      ...(confirm === true && current.status === 'pending'
        ? { status: 'connected', lastErrorCode: null }
        : {}),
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
    await audit(tx, actor, 'connection.updated', connectionId, {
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
    await audit(actor.tx, actor, 'connection.deleted', connectionId);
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
    const { outcome } = await lookups.probe(who.brandId, probed, {
      purpose: 'agent',
      customer: { [kind]: { value: phone?.ok ? phone.value : value, verified: false } },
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
      await audit(tx, who, 'connection.tested', connectionId, { outcome: code ?? 'ok' });
    });

    return {
      outcome: code === null ? 'ok' : 'error',
      records: outcome.status === 'records' ? outcome.records.length : 0,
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
