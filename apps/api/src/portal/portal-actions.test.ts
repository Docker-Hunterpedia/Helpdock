import { describe, expect, it } from 'vitest';
import {
  mayAct,
  mayMarkPrivate,
  type PortalAction,
  replyDecision,
  roleOf,
  type ViewerRole,
} from './portal-actions.js';

const NOW = new Date('2026-11-26T12:00:00Z');
const DAY = 86_400_000;
const ME = 'contact-me';
const OTHER = 'contact-other';

describe('who may do what to a ticket in the portal (DOMAIN-RULES §2.2, ADR 0060)', () => {
  const table: Record<ViewerRole, Record<PortalAction, boolean>> = {
    requester: { reply: true, solve: true, rate: true, new_about: true },
    staff_cc: { reply: true, solve: false, rate: false, new_about: false },
    account_viewer: { reply: true, solve: false, rate: false, new_about: false },
    stranger: { reply: false, solve: false, rate: false, new_about: false },
  };

  for (const [role, actions] of Object.entries(table) as [
    ViewerRole,
    Record<PortalAction, boolean>,
  ][]) {
    for (const [action, allowed] of Object.entries(actions) as [PortalAction, boolean][]) {
      it(`${role} ${allowed ? 'may' : 'may not'} ${action}`, () => {
        expect(mayAct(role, action)).toBe(allowed);
      });
    }
  }
});

describe('how the customer reaches a ticket', () => {
  it('is the requester when the ticket is theirs, whoever else is on it', () => {
    expect(roleOf({ contactId: ME, ticketContactId: ME, portalContactIds: [ME] })).toBe(
      'requester',
    );
    expect(roleOf({ contactId: ME, ticketContactId: ME, portalContactIds: [] })).toBe('requester');
  });

  it('is a staff CC when a staff-added CC names them in the ticket’s portal audience', () => {
    expect(roleOf({ contactId: ME, ticketContactId: OTHER, portalContactIds: [OTHER, ME] })).toBe(
      'staff_cc',
    );
  });

  it('is an account viewer when the ticket is a coworker’s and only the account lets them see it', () => {
    expect(roleOf({ contactId: ME, ticketContactId: OTHER, portalContactIds: [OTHER] })).toBe(
      'account_viewer',
    );
    expect(roleOf({ contactId: ME, ticketContactId: null, portalContactIds: [] })).toBe(
      'account_viewer',
    );
  });
});

describe('what a reply to a ticket does (DOMAIN-RULES §2.3)', () => {
  const policy = { kind: 'within_days', days: 7 } as const;
  const closedAgo = (days: number) => new Date(NOW.getTime() - days * DAY);

  it('is taken by an open ticket, whatever the policy', () => {
    expect(
      replyDecision({ closed: false, closedAt: null, policy: { kind: 'never' }, now: NOW }),
    ).toEqual({
      kind: 'open',
    });
  });

  it('reopens a closed ticket inside the window and not at exactly N days', () => {
    expect(replyDecision({ closed: true, closedAt: closedAgo(6.9), policy, now: NOW }).kind).toBe(
      'reopens',
    );
    expect(replyDecision({ closed: true, closedAt: closedAgo(7), policy, now: NOW })).toEqual({
      kind: 'closed',
      days: 7,
    });
  });

  it('always reopens under always, never under never, and says there is no window then', () => {
    expect(
      replyDecision({
        closed: true,
        closedAt: closedAgo(400),
        policy: { kind: 'always' },
        now: NOW,
      }).kind,
    ).toBe('reopens');
    expect(
      replyDecision({ closed: true, closedAt: closedAgo(0), policy: { kind: 'never' }, now: NOW }),
    ).toEqual({ kind: 'closed', days: null });
  });

  it('reopens a closed ticket with no closed_at, as the lifecycle does', () => {
    expect(replyDecision({ closed: true, closedAt: null, policy, now: NOW }).kind).toBe('reopens');
  });
});

describe('"Only I should see this ticket"', () => {
  it('is offered where the company can see tickets, under all or managers, and nowhere else', () => {
    expect(mayMarkPrivate({ visibility: 'all', accountId: 'a' })).toBe(true);
    expect(mayMarkPrivate({ visibility: 'managers', accountId: 'a' })).toBe(true);
    expect(mayMarkPrivate({ visibility: 'own', accountId: 'a' })).toBe(false);
    expect(mayMarkPrivate({ visibility: 'all', accountId: null })).toBe(false);
  });
});
