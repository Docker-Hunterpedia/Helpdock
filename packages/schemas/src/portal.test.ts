import { describe, expect, it } from 'vitest';
import {
  type AccountRole,
  customerSees,
  type PortalVisibility,
  portalNewTicketFormSchema,
  portalRatingFormSchema,
  portalRatingSchema,
  portalReplyFormSchema,
  portalSettingsSchema,
} from './portal.js';

describe('customerSees', () => {
  // ADR 0060 §5, as a table: setting x role x has-an-account.
  const cases: readonly [PortalVisibility, AccountRole, boolean, 'own' | 'account'][] = [
    ['own', 'member', true, 'own'],
    ['own', 'manager', true, 'own'],
    ['managers', 'member', true, 'own'],
    ['managers', 'manager', true, 'account'],
    ['all', 'member', true, 'account'],
    ['all', 'manager', true, 'account'],
    // No account: the account's id is what the policy matches on, so there is
    // nothing to widen to whatever the role says.
    ['own', 'member', false, 'own'],
    ['managers', 'manager', false, 'own'],
    ['all', 'member', false, 'own'],
    ['all', 'manager', false, 'own'],
  ];

  it.each(cases)('under %s, a %s with account=%s sees %s', (visibility, role, hasAccount, sees) => {
    expect(customerSees({ visibility, role, hasAccount })).toBe(sees);
  });
});

describe('portalSettingsSchema', () => {
  it('is off, closed to strangers and shows every department by default', () => {
    expect(portalSettingsSchema.parse({})).toEqual({
      enabled: false,
      newCustomers: false,
      departmentIds: 'all',
    });
  });

  it('keeps a list of departments, and refuses a department that is not a uuid', () => {
    const id = '01937f5e-7e53-7000-8000-00000000000a';

    expect(portalSettingsSchema.parse({ departmentIds: [id] }).departmentIds).toEqual([id]);
    expect(portalSettingsSchema.safeParse({ departmentIds: ['support'] }).success).toBe(false);
    expect(portalSettingsSchema.safeParse({ departmentIds: 'some' }).success).toBe(false);
  });
});

describe('the portal’s write forms', () => {
  it('reads a post with nothing in it as empty fields, so the page can answer with errors', () => {
    expect(portalReplyFormSchema.parse({})).toEqual({ csrf: '', key: '', text: '' });
    expect(portalRatingFormSchema.parse({})).toEqual({ csrf: '', rating: '' });
    expect(portalNewTicketFormSchema.parse({})).toEqual({
      csrf: '',
      key: '',
      department: '',
      about: '',
      private: '',
    });
  });

  it('leaves the brand’s own fields of the new-ticket form to the web form’s reader', () => {
    expect(portalNewTicketFormSchema.parse({ subject: 'x', contactId: 'y' })).not.toHaveProperty(
      'contactId',
    );
  });

  it('refuses a body far past what the reply box allows', () => {
    expect(portalReplyFormSchema.safeParse({ text: 'a'.repeat(200_001) }).success).toBe(false);
  });

  it('takes the five star values and nothing else', () => {
    expect(['1', '5'].map((value) => portalRatingSchema.parse(value))).toEqual([1, 5]);
    for (const value of ['', '0', '6', '2.5', 'five']) {
      expect(portalRatingSchema.safeParse(value).success, value).toBe(false);
    }
  });
});
