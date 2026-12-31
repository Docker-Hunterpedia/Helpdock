import { resolveStoredText } from '@helpdock/i18n';
import type { WidgetAppearance, WidgetLocale, WidgetTheme } from '@helpdock/schemas';
import { fontFacesFor, resolveBrandTheme, resolveSemanticTokens } from '@helpdock/ui/resolve';

/**
 * The widget's theme (M4-06), resolved here so the widget ships no colour
 * maths: DESIGN §8's brand resolver turns the Widget tab's accent and colour
 * scheme into the semantic tokens of both schemes, and the widget writes them
 * into its shadow root as `--hd-*` properties.
 *
 * The brand does not pick a font or a radius on the Widget tab, so both are
 * the design system's defaults, and only the default pair's faces are sent. The
 * fonts are files `packages/ui/fonts` ships, which the widget build copies to `widget-fonts/` and the api serves
 * from its own origin (`widget-bundle.controller.ts`).
 */

/** Where the widget's font files are served, under the api's origin. */
export const WIDGET_FONTS_PATH = '/widget-fonts';

export const widgetThemeOf = (appearance: WidgetAppearance, assetOrigin: string): WidgetTheme => {
  const brand = resolveBrandTheme({ accent: appearance.accent, mode: appearance.colorScheme });
  const origin = assetOrigin.replace(/\/$/, '');

  return {
    colorScheme: appearance.colorScheme,
    tokens: {
      light: { ...resolveSemanticTokens('light', brand) },
      dark: { ...resolveSemanticTokens('dark', brand) },
    },
    radius: { md: brand.radius.md, lg: brand.radius.lg },
    fontFamily: { ...brand.fontFamily },
    fonts: fontFacesFor(brand.font).map((face) => ({
      family: face.family,
      weight: face.weight,
      url: `${origin}${WIDGET_FONTS_PATH}/${face.file}`,
      unicodeRange: face.unicodeRange,
    })),
    launcher: { style: appearance.launcher, label: null, position: appearance.position },
  };
};

/**
 * The greeting in `locale`: the Arabic falls back to the English, and empty is
 * none. A third language reads its own, else the brand's default language,
 * else whichever was written (M17-01, M17-10).
 */
export const greetingIn = (
  appearance: WidgetAppearance,
  locale: WidgetLocale,
  defaultLocale: WidgetLocale = 'en',
  enabledLocales: readonly WidgetLocale[] = [defaultLocale],
): string | null => {
  const { greetingEn, greetingAr, greetingTranslations } = appearance;
  return (
    resolveStoredText(
      { en: greetingEn, ar: greetingAr, translations: greetingTranslations },
      locale,
      { defaultLocale, enabledLocales },
      () => greetingEn,
    ) || null
  );
};
