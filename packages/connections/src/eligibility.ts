import type { ConnectionStatus, RecordAudience } from '@helpdock/schemas';

export interface EligibilityFacts {
  readonly status: ConnectionStatus;
  readonly showToAgents: boolean;
  readonly useInAutoReply: boolean;
  /** Empty: every department. */
  readonly departmentIds: readonly string[];
}

/**
 * The connections one reader may look in. A `pending` one is never used. A
 * null `departmentId` (the contact page) leaves only connections open to every
 * department.
 */
export const eligibleConnections = <T extends EligibilityFacts>(
  connections: readonly T[],
  {
    audience,
    departmentId,
  }: { readonly audience: RecordAudience; readonly departmentId: string | null },
): T[] =>
  connections.filter(
    (connection) =>
      connection.status !== 'pending' &&
      (audience === 'agent' ? connection.showToAgents : connection.useInAutoReply) &&
      (connection.departmentIds.length === 0 ||
        (departmentId !== null && connection.departmentIds.includes(departmentId))),
  );
