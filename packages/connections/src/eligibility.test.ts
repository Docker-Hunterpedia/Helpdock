import { describe, expect, it } from 'vitest';
import { type EligibilityFacts, eligibleConnections } from './eligibility.js';

const connection = (changes: Partial<EligibilityFacts> = {}): EligibilityFacts => ({
  status: 'connected',
  showToAgents: true,
  useInAutoReply: false,
  departmentIds: [],
  ...changes,
});

const count = (
  facts: EligibilityFacts,
  audience: 'agent' | 'assistant',
  departmentId: string | null,
) => eligibleConnections([facts], { audience, departmentId }).length;

describe('which connections a reader may look in', () => {
  it.each([
    ['open to every department, on a ticket', connection(), 'agent', 'd1', 1],
    ['open to every department, on a contact', connection(), 'agent', null, 1],
    ['on for the ticket’s department', connection({ departmentIds: ['d1'] }), 'agent', 'd1', 1],
    ['on for another department', connection({ departmentIds: ['d2'] }), 'agent', 'd1', 0],
    [
      'limited to a department, on a contact',
      connection({ departmentIds: ['d1'] }),
      'agent',
      null,
      0,
    ],
    ['not yet confirmed', connection({ status: 'pending' }), 'agent', 'd1', 0],
    ['failing', connection({ status: 'needs_auth' }), 'agent', 'd1', 1],
    ['hidden from agents', connection({ showToAgents: false }), 'agent', 'd1', 0],
    ['off for the assistant', connection(), 'assistant', 'd1', 0],
    ['on for the assistant', connection({ useInAutoReply: true }), 'assistant', 'd1', 1],
  ] as const)('%s', (_name, facts, audience, departmentId, expected) => {
    expect(count(facts, audience, departmentId)).toBe(expected);
  });
});
