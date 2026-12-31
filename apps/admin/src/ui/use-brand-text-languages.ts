import { type CustomerLocale, isCustomerLocale } from '@helpdock/i18n';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { currentBrand, useSession, useTicketingApi } from '../auth/session.tsx';

/** The languages a brand-text form draws (M17-10). */
export interface BrandTextLanguages {
  readonly languages: readonly CustomerLocale[];
  readonly defaultLanguage: CustomerLocale;
  /** `?lang=`, which "Write it" on the Languages screen adds. */
  readonly initialLanguage: CustomerLocale | undefined;
}

/** What every brand offered before it could add a language; drawn while the brand loads. */
const BEFORE_LOADING: readonly CustomerLocale[] = ['en', 'ar'];

function useInitialLanguage(): CustomerLocale | undefined {
  const [params] = useSearchParams();
  const asked = params.get('lang');

  return asked !== null && isCustomerLocale(asked) ? asked : undefined;
}

export function useBrandTextLanguages(): BrandTextLanguages {
  const api = useTicketingApi();
  const brandId = currentBrand(useSession()).id;
  const initialLanguage = useInitialLanguage();
  const brand = useQuery({ queryKey: ['brand', brandId], queryFn: () => api.brand(brandId) });

  return {
    languages: brand.data?.enabledLocales ?? BEFORE_LOADING,
    defaultLanguage: brand.data?.defaultLocale ?? 'en',
    initialLanguage,
  };
}

/** For a person's own texts, which every brand they work in may read. */
export function useOwnTextLanguages(): BrandTextLanguages {
  const api = useTicketingApi();
  const session = useSession();
  const current = currentBrand(session).id;
  const initialLanguage = useInitialLanguage();
  const brands = useQueries({
    queries: session.brands.map(({ id }) => ({
      queryKey: ['brand', id],
      queryFn: () => api.brand(id),
    })),
  });
  const offered = brands.flatMap((brand) => brand.data?.enabledLocales ?? []);
  const own = brands[session.brands.findIndex((brand) => brand.id === current)]?.data;

  return {
    languages: offered.length === 0 ? BEFORE_LOADING : [...new Set(offered)],
    defaultLanguage: own?.defaultLocale ?? 'en',
    initialLanguage,
  };
}
