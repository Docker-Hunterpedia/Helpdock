import { CacheProvider } from '@emotion/react';
import {
  type CustomerLocale,
  createI18n,
  dir,
  isCustomerLocale,
  type Locale,
  SUPPORTED_LNGS,
} from '@helpdock/i18n';
import { CSAT_RATING_MAX, CSAT_RATING_MIN, type CsatSurveyView } from '@helpdock/schemas';
import {
  createHelpdockTheme,
  createLtrCache,
  createRtlCache,
  resolveBrandTheme,
  resolveSemanticTokens,
} from '@helpdock/ui';
import '@helpdock/ui/fonts.css';
import { CssBaseline, ThemeProvider, useMediaQuery } from '@mui/material';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { readCspNonce } from '../../app/csp-nonce.js';
import type { CsatApi, CsatLinkProblem } from '../../csat/api.js';
import { isCsatLinkError } from '../../csat/api.js';
import { CSAT_PREVIEW_TOKEN, type CsatSample, PreviewCsatApi } from '../../csat/preview-api.js';
import { createCsatApi } from '../../csat/select-api.js';
import { CsatPage } from './csat-page.tsx';

/**
 * The public rating page (M1-12, `CsatEN` and `CsatAR`), mounted on its own.
 *
 * `main.tsx` renders this instead of the admin app for `/csat/<token>`: the
 * person here is a customer, so none of the staff providers — the session, the
 * refresh cookie, the staff member's saved language and theme — may be in play.
 * It builds the three things a page needs for itself:
 *
 * - **the language**: `?lang=` when it names one the app ships (a channel can
 *   send the contact's own), otherwise the brand's default;
 * - **the score already pressed**: `?rating=` from a survey email's link
 *   (M8-06), which records nothing until the customer presses Send;
 * - **the direction**, from that language, with the matching Emotion cache;
 * - **the theme**, from DESIGN §8's brand accent when the brand has one, and
 *   the stock accent otherwise. Only the accent is brand-configurable here, as
 *   §8 allows; spacing, type and status hues are the system's.
 *
 * `/csat/preview` is the Feedback tab's preview (M1-15 part 2): the same page
 * over {@link PreviewCsatApi}'s sample, with a line saying it is one.
 */

/**
 * The page's words in the customer languages the admin bundle leaves out
 * (M17-01), fetched only when one is shown. A language without a catalog reads
 * in English.
 */
export const CSAT_CATALOGS: Partial<
  Record<CustomerLocale, () => Promise<{ default: Record<string, unknown> }>>
> = {
  fr: () => import('@helpdock/i18n/locales/fr/csat.json'),
};

export type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly view: CsatSurveyView }
  | { readonly kind: 'failed'; readonly problem: CsatLinkProblem };

const requestedLocale = (search: string): Locale | undefined => {
  const lang = new URLSearchParams(search).get('lang');

  return SUPPORTED_LNGS.find((candidate) => candidate === lang);
};

/** A customer language the admin bundle has no catalog for: the server decides if it is offered. */
const otherRequestedLocale = (search: string): string | undefined => {
  const lang = new URLSearchParams(search).get('lang');

  return lang !== null && isCustomerLocale(lang) && requestedLocale(search) === undefined
    ? lang
    : undefined;
};

/** `?rating=` from a survey email's link, when it is a score from 1 to 5. */
export const requestedRating = (search: string): number | null => {
  const rating = Number(new URLSearchParams(search).get('rating'));

  return Number.isInteger(rating) && rating >= CSAT_RATING_MIN && rating <= CSAT_RATING_MAX
    ? rating
    : null;
};

/** The preview's sample, in whichever language the page settled on. */
const sampleSurvey = (i18n: ReturnType<typeof createI18n>, lng: Locale): CsatSample => ({
  state: 'open',
  brand: {
    name: i18n.t('csat:preview.brand', { lng }),
    locale: lng,
    accent: null,
    // The preview reads nothing, so it cannot know whether the brand's help center is published.
    helpCenterUrl: null,
  },
  ticket: {
    reference: 'HD-1042',
    subject: i18n.t('csat:preview.subject', { lng }),
    closedBy: i18n.t('csat:preview.agent', { lng }),
  },
});

const brandThemeFor = (accent: string | null) => {
  if (accent === null) {
    return undefined;
  }

  try {
    return resolveBrandTheme({ accent });
  } catch {
    // An accent the admin should have refused is not a reason to fail the page.
    return undefined;
  }
};

export function CsatApp({
  token,
  search = '',
  api: given,
}: {
  readonly token: string;
  /** `location.search`, for `?lang=`. */
  readonly search?: string;
  readonly api?: CsatApi;
}): ReactNode {
  const preview = token === CSAT_PREVIEW_TOKEN;
  const [i18n] = useState(() => createI18n({ lng: requestedLocale(search) ?? 'en' }));
  const [api] = useState(() => {
    if (given !== undefined) {
      return given;
    }
    if (!preview) {
      return createCsatApi();
    }
    const lng = requestedLocale(search) ?? 'en';

    return new PreviewCsatApi(() => sampleSurvey(i18n, lng));
  });
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const prefersDark = useMediaQuery('(prefers-color-scheme: dark)', { noSsr: true });

  useEffect(() => {
    let current = true;
    const lang = otherRequestedLocale(search);
    (lang === undefined ? api.survey(token) : api.survey(token, lang)).then(
      (view) => {
        if (current) {
          setState({ kind: 'ready', view });
        }
      },
      (error: unknown) => {
        if (current) {
          setState({
            kind: 'failed',
            problem: isCsatLinkError(error) ? error.problem : 'unavailable',
          });
        }
      },
    );

    return () => {
      current = false;
    };
  }, [api, token, search]);

  const brand = state.kind === 'ready' ? state.view.brand : null;
  const locale = requestedLocale(search) ?? brand?.locale ?? 'en';
  const direction = dir(locale);
  const mode = prefersDark ? 'dark' : 'light';
  const accent = brand?.accent ?? null;
  const [cspNonce] = useState(readCspNonce);

  const cache = useMemo(
    () =>
      direction === 'rtl' ? createRtlCache('hdrtl', cspNonce) : createLtrCache('hd', cspNonce),
    [direction, cspNonce],
  );
  const brandTheme = useMemo(() => brandThemeFor(accent), [accent]);
  const theme = useMemo(
    () => createHelpdockTheme({ mode, direction, ...(brandTheme ? { brand: brandTheme } : {}) }),
    [mode, direction, brandTheme],
  );
  const tokens = useMemo(() => resolveSemanticTokens(mode, brandTheme), [mode, brandTheme]);

  useEffect(() => {
    let current = true;
    const show = () => {
      void i18n.changeLanguage(locale);
      document.title = i18n.t('csat:title', { lng: locale });
    };
    const root = document.documentElement;
    root.lang = locale;
    root.dir = direction;
    root.style.colorScheme = mode;

    const load = CSAT_CATALOGS[locale];
    if (load === undefined || i18n.hasResourceBundle(locale, 'csat')) {
      show();
    } else {
      void load().then((catalog) => {
        if (current) {
          i18n.addResourceBundle(locale, 'csat', catalog.default);
          show();
        }
      });
    }

    return () => {
      current = false;
    };
  }, [i18n, locale, direction, mode]);

  return (
    <CacheProvider value={cache}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <I18nextProvider i18n={i18n}>
          <CsatPage
            tokens={tokens}
            brandName={brand?.name ?? null}
            state={state}
            preview={preview}
            initialRating={requestedRating(search)}
            onRate={(request) => {
              const lang = otherRequestedLocale(search);

              return lang === undefined ? api.rate(token, request) : api.rate(token, request, lang);
            }}
          />
        </I18nextProvider>
      </ThemeProvider>
    </CacheProvider>
  );
}
