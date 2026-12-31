import { brands, type DbTransaction } from '@helpdock/db';
import type { BrandLocales } from '@helpdock/i18n';
import { eq } from 'drizzle-orm';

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
