import type { Namespace } from './resources.js';

/**
 * How much of what a customer reads a language has (M17-01). Counted from the
 * catalogs against English, over the namespaces below, by base key: languages
 * differ in how many plural forms a key has, so `count_one` and `count_other`
 * are one string to translate.
 */
export const CUSTOMER_NAMESPACES = [
  'widget',
  'hcSite',
  'csat',
  'webform',
  'email',
  'ticket',
  'telegram',
  'meta',
  'unsubscribe',
] as const satisfies readonly Namespace[];

/**
 * Sections of those namespaces that only staff read, so a language is not held
 * back by them: staff mail goes out in the staff member's `en` or `ar`, and
 * the two previews are shown to signed-in staff alone.
 */
const STAFF_ONLY_SECTIONS: Partial<Record<Namespace, readonly string[]>> = {
  email: [
    'magicLink',
    'passwordReset',
    'invite',
    'securityChange',
    'smtpTest',
    'outgoingTest',
    'staffNotification',
    'notificationBatch',
    'notificationTest',
  ],
  hcSite: ['preview'],
  csat: ['preview'],
};

/** A brand may turn a language on at this share or more. */
export const OFFERED_AT = 90;

export type Catalogs = Partial<Record<Namespace, object>>;

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

const baseKeys = (value: object, prefix: string): string[] =>
  Object.entries(value).flatMap(([key, child]) =>
    typeof child === 'string'
      ? [`${prefix}${key.replace(PLURAL_SUFFIX, '')}`]
      : baseKeys(child as object, `${prefix}${key}.`),
  );

const customerKeys = (catalogs: Catalogs): ReadonlySet<string> =>
  new Set(
    CUSTOMER_NAMESPACES.flatMap((namespace) => {
      const staffOnly = STAFF_ONLY_SECTIONS[namespace] ?? [];

      return baseKeys(catalogs[namespace] ?? {}, '')
        .filter((key) => !staffOnly.includes(key.split('.')[0] ?? ''))
        .map((key) => `${namespace}:${key}`);
    }),
  );

/** A whole percentage, rounded down, so 100 means nothing is missing. */
export const completenessOf = (translation: Catalogs, english: Catalogs): number => {
  const wanted = customerKeys(english);
  const has = customerKeys(translation);
  const translated = [...wanted].filter((key) => has.has(key)).length;

  return Math.floor((translated * 100) / wanted.size);
};

export const isOffered = (completeness: number): boolean => completeness >= OFFERED_AT;

export const isBeta = (completeness: number): boolean => completeness < 100;
