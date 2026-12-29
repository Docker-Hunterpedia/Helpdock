import { auditLog, type DbTransaction } from '@helpdock/db';

/** Every change to a connected system is written to `audit_log` (DOMAIN-RULES §22). */

export interface Who {
  readonly brandId: string;
  readonly principalType: 'staff' | 'apikey' | 'system';
  readonly principalId: string;
}

export type ConnectionAuditAction =
  | 'connection.created'
  | 'connection.updated'
  | 'connection.deleted'
  | 'connection.tested'
  | 'connection.keys_received'
  | 'connection.app_removed';

export const auditConnection = async (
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
