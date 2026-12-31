import { dir } from '@helpdock/i18n';
import type { HcLocale, HcStructure } from '@helpdock/schemas';
import { useCallback } from 'react';
import { useT } from '../../app/i18n.js';
import { usePreferences } from '../../app/providers.tsx';
import { languageName } from '../admin/brand/language-names.ts';

/**
 * The languages articles are written in (M17-04, `Admin/HelpCenter-ArticleLanguages`):
 * the brand's enabled ones, which are not the staff app's two.
 */

/** A content language's name in the interface language: "French", "الفرنسية". */
export const useContentLanguageName = (): ((locale: HcLocale) => string) => {
  const t = useT();
  const { locale: ui } = usePreferences();
  return useCallback(
    (locale) =>
      locale === 'en' || locale === 'ar'
        ? t(`helpCenter:languages.${locale}`)
        : languageName(locale, ui),
    [t, ui],
  );
};

export const contentDirection = (locale: HcLocale): 'ltr' | 'rtl' => dir(locale);

/** A language beyond the two the screens were first drawn for. */
export const offersMoreThanEnglishAndArabic = (enabled: readonly HcLocale[]): boolean =>
  enabled.some((locale) => locale !== 'en' && locale !== 'ar');

/** The brand's default language first, then as the brand lists them. */
export const defaultFirst = ({
  defaultLocale,
  enabledLocales,
}: Pick<HcStructure, 'defaultLocale' | 'enabledLocales'>): HcLocale[] => [
  ...enabledLocales.filter((locale) => locale === defaultLocale),
  ...enabledLocales.filter((locale) => locale !== defaultLocale),
];
