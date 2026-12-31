import { brands, contacts, type DbTransaction } from '@helpdock/db';
import {
  type BrandLocales,
  type CustomerLocale,
  customerLocaleFor,
  resolveStoredText,
  storedTextLocale,
} from '@helpdock/i18n';
import { eq } from 'drizzle-orm';

/** {@link storedTextLocale} for a brand, reading its default only when it is needed. */
export const readStoredTextLocale = async (
  tx: DbTransaction,
  brandId: string,
  locale: CustomerLocale,
): Promise<'en' | 'ar'> =>
  locale === 'en' || locale === 'ar'
    ? locale
    : storedTextLocale(locale, (await readBrandLocales(tx, brandId)).defaultLocale);

/** The languages a brand offers its customers, for code that already holds its scope. */
export const readBrandLocales = async (
  tx: DbTransaction,
  brandId: string,
): Promise<BrandLocales> => {
  const [row] = await tx
    .select({ defaultLocale: brands.defaultLocale, enabledLocales: brands.enabledLocales })
    .from(brands)
    .where(eq(brands.id, brandId))
    .limit(1);
  return row ?? { defaultLocale: 'en', enabledLocales: ['en'] };
};

/**
 * A name or label whose English is always written (a department, a field
 * label), in the reader's language (M17-10).
 */
export const nameFor = (
  {
    en,
    ar,
    translations,
  }: {
    readonly en: string;
    readonly ar: string | null | undefined;
    readonly translations?: Readonly<Partial<Record<string, string>>> | null | undefined;
  },
  locale: CustomerLocale,
  brand: BrandLocales,
): string => resolveStoredText({ en, ar, translations }, locale, brand, () => en) ?? en;

/**
 * The job title to sign with, in the reader's language. It belongs to the
 * person, so which languages count is the ticket's brand's (M17-10).
 */
export const jobTitleIn = (
  agent: {
    readonly jobTitleEn?: string | null | undefined;
    readonly jobTitleAr?: string | null | undefined;
    readonly jobTitleTranslations?: Readonly<Partial<Record<string, string>>> | null | undefined;
  },
  locale: CustomerLocale,
  brand: BrandLocales,
): string | null =>
  resolveStoredText(
    { en: agent.jobTitleEn, ar: agent.jobTitleAr, translations: agent.jobTitleTranslations },
    locale,
    brand,
    () => agent.jobTitleEn,
  ) ?? null;

/** The language a ticket's customer is written to, and the brand's languages. */
export const readTicketReader = async (
  tx: DbTransaction,
  ticket: { readonly brandId: string; readonly contactId: string | null },
): Promise<BrandLocales & { readonly locale: CustomerLocale }> => {
  const brand = await readBrandLocales(tx, ticket.brandId);
  const [contact] =
    ticket.contactId === null
      ? []
      : await tx
          .select({ locale: contacts.locale })
          .from(contacts)
          .where(eq(contacts.id, ticket.contactId))
          .limit(1);
  return { ...brand, locale: customerLocaleFor(contact?.locale, brand) };
};
