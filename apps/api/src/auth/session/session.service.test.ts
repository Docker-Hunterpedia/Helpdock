import type { Settings } from '@helpdock/config';
import type { Redis } from 'ioredis';
import { describe, expect, it } from 'vitest';
import type { Logger } from '../../logging/logger.js';
import type { StaffRepository } from '../staff.repository.js';
import {
  PUSH_EFFECT_OF_REVOCATION,
  type RevocationReason,
  type SessionPushDevices,
} from './push-revocation.js';
import type { RefreshStore, RotationOutcome } from './refresh-store.js';
import { SessionService } from './session.service.js';
import type { SigningKeys } from './signing-keys.js';

/** Which push subscriptions a revocation ends (DOMAIN-RULES §12). */

const ENDING: RevocationReason[] = [
  'sign-out',
  'sign-out-everywhere',
  'session-revoked',
  'password-change',
  'password-reset',
  'second-factor-reset',
  'deactivated',
  'deleted',
  'refresh-token-reuse',
];
const KEEPING: RevocationReason[] = [
  'session-expired',
  'role-change',
  'role-removed',
  'no-brand-role',
  'sso-roles-synced',
];

const service = ({
  rotation = { status: 'unknown' },
  familyOwner = 'user-1',
  failing = false,
}: {
  rotation?: RotationOutcome;
  familyOwner?: string | null;
  failing?: boolean;
} = {}) => {
  const ended: unknown[] = [];
  const errors: string[] = [];
  const record = async (call: unknown): Promise<void> => {
    if (failing) {
      throw new Error('the database is away');
    }
    ended.push(call);
  };
  const pushDevices: SessionPushDevices = {
    endFamilies: (families) => record({ families }),
    endUser: (userId) => record({ userId }),
    endUserExcept: (userId, keep) => record({ userId, keep }),
  };
  const sessions = new SessionService({
    staff: {} as StaffRepository,
    refresh: {
      rotate: async () => rotation,
      revokeFamily: async () => familyOwner,
      revokeAllForUser: async () => 2,
      familiesOf: async () => [{ familyId: 'here' }, { familyId: 'there' }],
    } as unknown as RefreshStore,
    redis: { publish: async () => 1 } as unknown as Redis,
    keys: {} as SigningKeys,
    logger: {
      info: () => undefined,
      warn: () => undefined,
      error: (_fields: unknown, message: string) => void errors.push(message),
    } as unknown as Logger,
    appUrl: 'https://support.example.com',
    settings: {} as Settings,
    pushDevices,
  });

  return { sessions, ended, errors };
};

describe('push subscriptions when sessions end', () => {
  it('classifies every reason', () => {
    const byEffect = (effect: 'end' | 'keep') =>
      Object.entries(PUSH_EFFECT_OF_REVOCATION)
        .filter(([, value]) => value === effect)
        .map(([reason]) => reason)
        .sort();

    expect(byEffect('end')).toEqual([...ENDING].sort());
    expect(byEffect('keep')).toEqual([...KEEPING].sort());
  });

  it.each(ENDING)('%s ends them, for one session, for all and for all but one', async (reason) => {
    const { sessions, ended } = service();

    await sessions.revokeFamily('there', reason);
    await sessions.revokeEverything('user-1', reason);
    await sessions.revokeEverythingExcept('user-1', 'here', reason);

    expect(ended).toEqual([
      { families: ['there'] },
      { userId: 'user-1' },
      { userId: 'user-1', keep: 'here' },
    ]);
  });

  it.each(KEEPING)('%s keeps them', async (reason) => {
    const { sessions, ended } = service();

    await sessions.revokeFamily('there', reason);
    await sessions.revokeEverything('user-1', reason);
    await sessions.revokeEverythingExcept('user-1', 'here', reason);

    expect(ended).toEqual([]);
  });

  it('ends them for a signed-out session Redis has already forgotten', async () => {
    const { sessions, ended } = service({ familyOwner: null });

    await sessions.revokeFamily('there', 'sign-out');

    expect(ended).toEqual([{ families: ['there'] }]);
  });

  it.each([
    ['reused', [{ families: ['there'] }]],
    ['expired', []],
  ] as const)('handles a %s refresh token', async (status, expected) => {
    const { sessions, ended } = service({ rotation: { status, userId: 'user-1' } });

    await sessions.refresh({ familyId: 'there', token: 't', userAgent: undefined });

    expect(ended).toEqual(expected);
  });

  it('logs a database failure and still revokes', async () => {
    const { sessions, errors } = service({ failing: true });

    await expect(sessions.revokeEverything('user-1', 'deactivated')).resolves.toBe(2);
    expect(errors).toEqual(['Could not end the push subscriptions of a revoked session']);
  });
});
