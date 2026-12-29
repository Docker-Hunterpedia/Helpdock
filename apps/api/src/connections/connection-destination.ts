import type { ResolveHostPolicy } from '@helpdock/net';
import { inspectDestination } from '../http/outbound-destination.js';
import type { DestinationCheck } from './connections.service.js';
import { ConnectionsFailure } from './connections-failure.js';

/**
 * The check an address passes when it is saved. `https` always: unlike a
 * webhook endpoint, `OUTBOUND_ALLOW_CIDRS` does not allow plain `http` here.
 * Every look-up checks the resolved address again (DOMAIN-RULES §13).
 */
export const createConnectionDestinationCheck =
  (policy: ResolveHostPolicy): DestinationCheck =>
  async (url) => {
    if (new URL(url).protocol !== 'https:') {
      throw new ConnectionsFailure('connection-https-required');
    }
    const problem = await inspectDestination(url, policy);
    if (problem?.kind === 'destination-blocked') {
      throw new ConnectionsFailure('connection-destination-blocked', problem.address);
    }
  };
