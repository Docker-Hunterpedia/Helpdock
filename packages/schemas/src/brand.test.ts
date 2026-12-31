import { describe, expect, it } from 'vitest';
import {
  brandIdParamSchema,
  brandSchema,
  brandSettingsSchema,
  brandUpdateRequestSchema,
  customerIdLabelUpdateRequestSchema,
  defaultBrandSettings,
  feedbackSettingsUpdateRequestSchema,
  parseBrandSettings,
  resolveCustomerIdLabel,
} from './brand.js';
import { DEFAULT_CONTENT_POLICY } from './media.js';

const BRAND = '01937f5e-7e53-7000-8000-00000000000a';

const settings = {
  autoAwaitOnAgentReply: true,
  reopenPolicy: { kind: 'within_days', days: 7 },
  // M1-10 nested the brand's content policy in here rather than adding a column
  // of its own; it fills itself in the same way every other key does.
  contentPolicy: DEFAULT_CONTENT_POLICY,
  offerBlockSender: true,
  csatEnabled: true,
  timeTrackingEnabled: false,
  timerStartsWithComposer: false,
  aiCountsAsFirstResponse: true,
  slaCountReopens: false,
  priorityLabels: {},
  customerIdLabel: { en: null, ar: null },
  portal: { enabled: false, newCustomers: false, departmentIds: 'all' },
};

const row = {
  id: BRAND,
  name: 'Helpdock',
  prefix: 'HD',
  defaultLocale: 'en',
  timezone: 'UTC',
  status: 'active',
  settings,
};

describe('brandSchema', () => {
  it('drops a column the response must not carry', () => {
    const parsed = brandSchema.parse({ ...row, deletedAt: null, createdAt: new Date() });

    expect(parsed).toEqual(row);
  });

  it('accepts any customer language and rejects one outside the registry', () => {
    expect(brandSchema.safeParse({ ...row, defaultLocale: 'fr' }).success).toBe(true);
    expect(brandSchema.safeParse({ ...row, defaultLocale: 'he' }).success).toBe(false);
  });
});

describe('brandIdParamSchema', () => {
  it('rejects a path parameter that is not a uuid', () => {
    expect(brandIdParamSchema.safeParse({ brandId: 'not-a-uuid' }).success).toBe(false);
    expect(brandIdParamSchema.safeParse({ brandId: BRAND }).success).toBe(true);
  });
});

describe('brandSettingsSchema', () => {
  it('fills a brand that was created before a key existed', () => {
    expect(brandSettingsSchema.parse({})).toEqual({
      autoAwaitOnAgentReply: true,
      reopenPolicy: { kind: 'within_days', days: 7 },
      contentPolicy: DEFAULT_CONTENT_POLICY,
      // M1-11: the "Mark as spam" dialog offers "Block sender" unless told not to.
      offerBlockSender: true,
      // M1-12: CSAT on, as DOMAIN-RULES §2.2 schedules it; time tracking off,
      // as REQUIREMENTS §4.1 makes it optional.
      csatEnabled: true,
      timeTrackingEnabled: false,
      timerStartsWithComposer: false,
      aiCountsAsFirstResponse: true,
      slaCountReopens: false,
      priorityLabels: {},
      customerIdLabel: { en: null, ar: null },
      portal: { enabled: false, newCustomers: false, departmentIds: 'all' },
    });
  });

  it('starts every brand on the DOMAIN-RULES §2.3 default', () => {
    expect(defaultBrandSettings().reopenPolicy).toEqual({ kind: 'within_days', days: 7 });
  });

  it('accepts the two policies that carry no day count', () => {
    for (const kind of ['always', 'never'] as const) {
      expect(brandSettingsSchema.parse({ reopenPolicy: { kind } }).reopenPolicy).toEqual({ kind });
    }
  });

  it('refuses a day count on a policy that has none', () => {
    const parsed = brandSettingsSchema.safeParse({
      reopenPolicy: { kind: 'never', days: 7 },
    });

    // `days` is not a key of that member, so it is stripped rather than stored
    // under a policy nothing would read it for.
    expect(parsed.success && parsed.data.reopenPolicy).toEqual({ kind: 'never' });
  });

  it('refuses a reopen window outside one day to a year', () => {
    for (const days of [0, -1, 366]) {
      expect(
        brandSettingsSchema.safeParse({ reopenPolicy: { kind: 'within_days', days } }).success,
      ).toBe(false);
    }
  });

  it('refuses a policy kind nobody implements', () => {
    expect(brandSettingsSchema.safeParse({ reopenPolicy: { kind: 'sometimes' } }).success).toBe(
      false,
    );
  });
});

describe('parseBrandSettings and the portal block (M21-01)', () => {
  it('starts every brand with the portal off', () => {
    expect(defaultBrandSettings().portal).toEqual({
      enabled: false,
      newCustomers: false,
      departmentIds: 'all',
    });
    expect(parseBrandSettings({}).portal.enabled).toBe(false);
  });

  it('keeps a portal the brand switched on', () => {
    const dept = '01937f5e-7e53-7000-8000-00000000000d';

    expect(
      parseBrandSettings({ portal: { enabled: true, newCustomers: true, departmentIds: [dept] } })
        .portal,
    ).toEqual({ enabled: true, newCustomers: true, departmentIds: [dept] });
  });

  it('turns a bad portal block off without resetting the other settings', () => {
    const parsed = parseBrandSettings({
      autoAwaitOnAgentReply: false,
      reopenPolicy: { kind: 'never' },
      portal: { enabled: true, departmentIds: ['not a uuid'] },
    });

    expect(parsed.portal).toEqual({ enabled: false, newCustomers: false, departmentIds: 'all' });
    expect(parsed.autoAwaitOnAgentReply).toBe(false);
    expect(parsed.reopenPolicy).toEqual({ kind: 'never' });
  });

  it('keeps a good portal block when the priority names are the bad part', () => {
    const parsed = parseBrandSettings({
      reopenPolicy: { kind: 'never' },
      priorityLabels: { high: { en: '' } },
      portal: { enabled: true },
    });

    expect(parsed.portal.enabled).toBe(true);
    expect(parsed.priorityLabels).toEqual({});
    expect(parsed.reopenPolicy).toEqual({ kind: 'never' });
  });

  it('falls back to the defaults when something outside both blocks is bad', () => {
    expect(
      parseBrandSettings({ reopenPolicy: { kind: 'sometimes' }, portal: { enabled: true } }),
    ).toEqual(defaultBrandSettings());
  });
});

describe('parseBrandSettings', () => {
  it('keeps what a brand actually chose', () => {
    expect(
      parseBrandSettings({ autoAwaitOnAgentReply: false, reopenPolicy: { kind: 'never' } }),
    ).toEqual({
      autoAwaitOnAgentReply: false,
      reopenPolicy: { kind: 'never' },
      contentPolicy: DEFAULT_CONTENT_POLICY,
      offerBlockSender: true,
      csatEnabled: true,
      timeTrackingEnabled: false,
      timerStartsWithComposer: false,
      aiCountsAsFirstResponse: true,
      slaCountReopens: false,
      priorityLabels: {},
      customerIdLabel: { en: null, ar: null },
      portal: { enabled: false, newCustomers: false, departmentIds: 'all' },
    });
  });

  it('keeps a content policy a brand narrowed, and fills the rest of it', () => {
    const narrowed = parseBrandSettings({
      contentPolicy: { video: { enabled: false, maxBytes: 1_000, allowedMime: ['video/mp4'] } },
    });

    expect(narrowed.contentPolicy.video.enabled).toBe(false);
    expect(narrowed.contentPolicy.image).toEqual(DEFAULT_CONTENT_POLICY.image);
  });

  it('falls back to the defaults rather than throwing on a column edited by hand', () => {
    expect(parseBrandSettings({ reopenPolicy: 'whenever' })).toEqual(defaultBrandSettings());
    expect(parseBrandSettings(null)).toEqual(defaultBrandSettings());
  });
});

describe('brandUpdateRequestSchema', () => {
  it('accepts one field on its own', () => {
    expect(brandUpdateRequestSchema.safeParse({ name: 'Acme Support' }).success).toBe(true);
  });

  it('refuses a body that changes nothing', () => {
    expect(brandUpdateRequestSchema.safeParse({}).success).toBe(false);
  });

  it('never lets the prefix through, because a ticket number is forever', () => {
    const parsed = brandUpdateRequestSchema.parse({ name: 'Acme', prefix: 'NEW' });

    expect(parsed).not.toHaveProperty('prefix');
  });

  it('trims a name so two brands cannot differ by a space', () => {
    expect(brandUpdateRequestSchema.parse({ name: '  Acme  ' }).name).toBe('Acme');
  });
});

describe('feedbackSettingsUpdateRequestSchema', () => {
  it('takes any of the three toggles on their own', () => {
    expect(feedbackSettingsUpdateRequestSchema.parse({ csatEnabled: false })).toEqual({
      csatEnabled: false,
    });
  });

  it('refuses an empty change, so a retry cannot look like a success', () => {
    expect(feedbackSettingsUpdateRequestSchema.safeParse({}).success).toBe(false);
  });

  it('drops a key it does not own, so the reply behaviour cannot ride along', () => {
    expect(
      feedbackSettingsUpdateRequestSchema.parse({
        timeTrackingEnabled: true,
        autoAwaitOnAgentReply: false,
      }),
    ).toEqual({ timeTrackingEnabled: true });
  });
});

describe('customerIdLabel (M23-02)', () => {
  it('is unset until a brand names it', () => {
    expect(brandSettingsSchema.parse({}).customerIdLabel).toEqual({ en: null, ar: null });
  });

  it('trims, and reads a blank box as unset', () => {
    expect(customerIdLabelUpdateRequestSchema.parse({ en: ' Passport ', ar: '  ' })).toEqual({
      en: 'Passport',
      ar: null,
    });
  });

  it('asks for both languages and at most 120 characters', () => {
    expect(customerIdLabelUpdateRequestSchema.safeParse({ en: 'Passport' }).success).toBe(false);
    expect(
      customerIdLabelUpdateRequestSchema.safeParse({ en: 'a'.repeat(121), ar: null }).success,
    ).toBe(false);
  });

  it.each([
    ['en', { en: 'Passport', ar: 'جواز السفر' }, 'Passport'],
    ['ar', { en: 'Passport', ar: 'جواز السفر' }, 'جواز السفر'],
    ['ar', { en: 'Passport', ar: null }, 'Passport'],
    ['en', { en: null, ar: 'جواز السفر' }, 'جواز السفر'],
    ['en', { en: null, ar: null }, null],
  ] as const)('reads %s from %j', (locale, label, expected) => {
    expect(resolveCustomerIdLabel(label, locale)).toBe(expected);
  });

  it('loses only itself when the stored value is bad', () => {
    const settings = parseBrandSettings({ csatEnabled: false, customerIdLabel: { en: 7 } });

    expect(settings.customerIdLabel).toEqual({ en: null, ar: null });
    expect(settings.csatEnabled).toBe(false);
  });
});
