import { brands, type DbTransaction, userBrandRoles } from '@helpdock/db';
import { type CustomerLocale, LOCALE_REGISTRY, type TranslationLocale } from '@helpdock/i18n';
import { BadRequestException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { readBrandLocales } from './brand-locales.js';

/**
 * The write rule for a brand text in other languages (M17-10, DOMAIN-RULES
 * §5.1). The english and Arabic fields are not its business.
 */

type Stored<T> = Readonly<Partial<Record<string, T>>>;

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * What the column holds after a write. `incoming` left out keeps everything.
 * Sent, it replaces the languages the brand offers; a stopped language keeps
 * its stored text, and may be sent back only unchanged.
 */
export const mergeTranslations = <T = string>(
  stored: Stored<T> | null | undefined,
  incoming: Stored<T> | undefined,
  enabled: readonly CustomerLocale[],
): Partial<Record<TranslationLocale, T>> => {
  const before = (stored ?? {}) as Partial<Record<TranslationLocale, T>>;
  if (incoming === undefined) {
    return before;
  }

  const offered = enabled as readonly string[];
  const refused = Object.keys(incoming).find(
    (locale) =>
      !offered.includes(locale) && !same(incoming[locale], before[locale as TranslationLocale]),
  );
  if (refused !== undefined) {
    const name = LOCALE_REGISTRY[refused as CustomerLocale]?.nativeName ?? refused;
    throw new BadRequestException(`${name} (${refused}) is not a language this brand offers`);
  }

  return Object.fromEntries([
    ...Object.entries(before).filter(([locale]) => !offered.includes(locale)),
    ...Object.entries(incoming).filter(([locale]) => offered.includes(locale)),
  ]) as Partial<Record<TranslationLocale, T>>;
};

/** `{ translations }` for a response, or nothing when there is none. */
export function withTranslations<T = string>(
  translations: Stored<T> | null | undefined,
): { translations?: Partial<Record<string, T>> };
export function withTranslations<K extends string, T = string>(
  translations: Stored<T> | null | undefined,
  key: K,
): Partial<Record<K, Partial<Record<string, T>>>>;
export function withTranslations(translations: Stored<unknown> | null | undefined, key?: string) {
  return translations != null && Object.keys(translations).length > 0
    ? { [key ?? 'translations']: translations }
    : {};
}

/** A text stored as one JSON object, `{ en, ar, fr, … }`, as the api answers it. */
export const splitLocalized = (
  stored: Readonly<Record<string, string | undefined>>,
): { en: string; ar: string; translations?: Partial<Record<string, string>> } => {
  const { en, ar, ...others } = stored;
  return { en: en ?? '', ar: ar ?? '', ...withTranslations(others as Record<string, string>) };
};

/** …and back to the object a write stores, under the write rule. */
export const joinLocalized = (
  stored: Readonly<Record<string, string | undefined>> | undefined,
  incoming: {
    readonly en: string;
    readonly ar: string;
    readonly translations?: Stored<string> | undefined;
  },
  enabled: readonly CustomerLocale[],
): Record<string, string> => {
  const { en: _en, ar: _ar, ...others } = stored ?? {};
  return {
    en: incoming.en,
    ar: incoming.ar,
    ...mergeTranslations(others as Record<string, string>, incoming.translations, enabled),
  };
};

export { readBrandLocales };

/**
 * The brand's languages for a write, read only when the request sends other
 * languages: without them `mergeTranslations` keeps what is stored.
 */
export const enabledFor = async (
  tx: DbTransaction,
  brandId: string,
  ...texts: readonly ({ readonly translations?: unknown } | undefined)[]
): Promise<readonly CustomerLocale[]> =>
  texts.some((text) => text?.translations !== undefined)
    ? (await readBrandLocales(tx, brandId)).enabledLocales
    : [];

/**
 * The languages of every brand a person works in, for the texts that belong to
 * the person and not to one brand (job title, signature). Somebody in no brand,
 * an install administrator, may write any brand's.
 */
export const readStaffLocales = async (
  tx: DbTransaction,
  userId: string,
): Promise<CustomerLocale[]> => {
  const own = await tx
    .select({ enabled: brands.enabledLocales })
    .from(userBrandRoles)
    .innerJoin(brands, eq(brands.id, userBrandRoles.brandId))
    .where(eq(userBrandRoles.userId, userId));
  const rows =
    own.length > 0 ? own : await tx.select({ enabled: brands.enabledLocales }).from(brands);

  return [...new Set(rows.flatMap((row) => row.enabled))];
};
