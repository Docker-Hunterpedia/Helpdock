import type { LanguageHints } from '@helpdock/ai';
import { brands, type DbTransaction } from '@helpdock/db';
import { eq } from 'drizzle-orm';

/**
 * What a brand's unlabelled text may be read as: its enabled languages, with
 * its default as the guess for a language the detector cannot tell apart.
 */
export const languageHintsOf = async (
  tx: DbTransaction,
  brandId: string,
): Promise<LanguageHints> => {
  const [brand] = await tx
    .select({ offered: brands.enabledLocales, fallback: brands.defaultLocale })
    .from(brands)
    .where(eq(brands.id, brandId))
    .limit(1);
  return brand === undefined
    ? { offered: ['en', 'ar'] }
    : { offered: brand.offered, preferred: [brand.fallback] };
};
