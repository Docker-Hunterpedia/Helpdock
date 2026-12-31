import { brands, type DbTransaction, hcArticles, hcArticleVersions } from '@helpdock/db';
import { CUSTOMER_LOCALES, type CustomerLocale, LOCALE_REGISTRY } from '@helpdock/i18n';
import { isBeta, isOffered, LOCALE_COMPLETENESS } from '@helpdock/i18n/server';
import type { BrandLanguage, BrandLanguages } from '@helpdock/schemas';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { and, count, eq } from 'drizzle-orm';
import { missingTextsIn, readBrandTexts } from './brand-texts.js';

/**
 * The languages a brand offers its customers (M17-01, `Admin/Brand-Languages`):
 * one list for the chat, help center, forms and email.
 */

/** The languages with an AI quality set (DOMAIN-RULES §9). */
const AI_EVALUATED: readonly CustomerLocale[] = ['en', 'ar'];

export interface Languages {
  readonly defaultLocale: CustomerLocale;
  readonly enabledLocales: readonly CustomerLocale[];
}

/**
 * The languages a brand holds after a change, in the registry's order. A
 * language is added only while Helpdock offers it; one already on stays on
 * whatever its catalogs have since become. The default is always one of them,
 * so it cannot be removed, only replaced.
 */
export const changedLanguages = (
  current: Languages,
  request: {
    readonly defaultLocale?: CustomerLocale | undefined;
    readonly enabledLocales?: readonly CustomerLocale[] | undefined;
  },
  completeness: Readonly<Record<CustomerLocale, number>> = LOCALE_COMPLETENESS,
): Languages => {
  const wanted = request.enabledLocales ?? current.enabledLocales;
  const defaultLocale = request.defaultLocale ?? current.defaultLocale;
  const refused = wanted.find(
    (locale) => !current.enabledLocales.includes(locale) && !isOffered(completeness[locale]),
  );

  if (refused !== undefined) {
    throw new BadRequestException(
      `${LOCALE_REGISTRY[refused].nativeName} (${refused}) is not translated enough to be offered`,
    );
  }
  if (!wanted.includes(defaultLocale)) {
    throw new BadRequestException('The default language has to be one the brand offers');
  }

  return {
    defaultLocale,
    enabledLocales: CUSTOMER_LOCALES.filter((locale) => wanted.includes(locale)),
  };
};

export const readBrandLanguages = async (
  tx: DbTransaction,
  brandId: string,
): Promise<BrandLanguages> => {
  const [brand] = await tx
    .select({ defaultLocale: brands.defaultLocale, enabledLocales: brands.enabledLocales })
    .from(brands)
    .where(eq(brands.id, brandId))
    .limit(1);
  if (brand === undefined) {
    throw new NotFoundException('No such brand');
  }

  const [articles] = await tx
    .select({ total: count() })
    .from(hcArticles)
    .where(eq(hcArticles.brandId, brandId));
  const published = await tx
    .select({ locale: hcArticleVersions.locale, total: count() })
    .from(hcArticleVersions)
    .where(and(eq(hcArticleVersions.brandId, brandId), eq(hcArticleVersions.status, 'published')))
    .groupBy(hcArticleVersions.locale);
  const publishedIn = new Map(published.map((row) => [row.locale, row.total]));

  const languageOf = (locale: CustomerLocale): BrandLanguage => ({
    locale,
    completeness: LOCALE_COMPLETENESS[locale],
    beta: isBeta(LOCALE_COMPLETENESS[locale]),
    aiEvaluated: AI_EVALUATED.includes(locale),
    publishedArticles: publishedIn.get(locale) ?? 0,
  });
  const enabled = CUSTOMER_LOCALES.filter((locale) => brand.enabledLocales.includes(locale));

  const texts = await readBrandTexts(tx, brandId);
  const withTexts = (locale: CustomerLocale) => {
    const missingTexts = missingTextsIn(texts, locale);
    const missing = missingTexts.reduce((sum, group) => sum + group.count, 0);
    return { ...languageOf(locale), texts: { total: texts.length, missing }, missingTexts };
  };

  return {
    defaultLocale: brand.defaultLocale,
    totalArticles: articles?.total ?? 0,
    enabled: enabled.map(withTexts),
    available: CUSTOMER_LOCALES.filter(
      (locale) => !enabled.includes(locale) && isOffered(LOCALE_COMPLETENESS[locale]),
    ).map(languageOf),
  };
};
