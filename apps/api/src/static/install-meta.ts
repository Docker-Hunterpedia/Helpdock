import type { InstallState } from '@helpdock/schemas';

/**
 * The meta tags the admin reads out of `index.html` before anything has been
 * fetched (`apps/admin/src/install/public-info.ts`). The checked-in
 * `index.html` carries the development fixture; the api rewrites them per
 * install on the way out, so no endpoint has to answer questions about an
 * install to an anonymous visitor (DOMAIN-RULES §1.1).
 *
 * There are six. The first two are what the sign-in card says; the third
 * decides whether the app is a wizard or an admin at all, which has to be known
 * before the first route renders; the fourth is the version in the wizard's
 * caption, which the System page cannot supply because nobody is signed in yet;
 * the fifth says whether step 1 asks for `HD_SETUP_TOKEN` — whether, never what.
 * The sixth is what the installed app is called (M17-11), which is written into
 * Apple's own title tag as well.
 */

export interface InstallMeta {
  /** Help-center host of the install's first brand. */
  readonly primaryDomain: string;
  /** How many brands this install serves. The caption drops its clause at 1. */
  readonly brandCount: number;
  /** `fresh` while the `users` table is empty; see `install/install-state.ts`. */
  readonly installState: InstallState;
  /** The api's own version, as the wizard's `v0.1.0 · …` caption prints it. */
  readonly version: string;
  /** Whether `HD_SETUP_TOKEN` is set, so step 1 draws the setup key field (#43). */
  readonly setupKeyRequired: boolean;
  /** `app.name`, or the product's name when the install has none (M17-11). */
  readonly appName: string;
}

export const PRIMARY_DOMAIN_META = 'helpdock:primary-domain';
export const BRAND_COUNT_META = 'helpdock:brand-count';
export const INSTALL_STATE_META = 'helpdock:install-state';
export const VERSION_META = 'helpdock:version';
export const SETUP_KEY_META = 'helpdock:setup-key-required';
export const CSP_NONCE_META = 'helpdock:csp-nonce';
export const APP_NAME_META = 'helpdock:app-name';
/** What iOS calls a Home Screen app; it reads this and not the manifest. */
export const APPLE_TITLE_META = 'apple-mobile-web-app-title';

/** Escapes a value for HTML text. */
const escapeText = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** Escapes a value for a double-quoted HTML attribute. */
const escapeAttribute = (value: string): string => escapeText(value).replaceAll('"', '&quot;');

// The names are module constants, and `:` is not a regular-expression
// metacharacter, so nothing here interpolates anything a request supplied.
const metaPattern = (name: string): RegExp => new RegExp(`<meta\\s+name="${name}"[^>]*>`, 'i');

/** Whether this admin build knows how to pass a CSP nonce to its style engine. */
export const hasCspNonceMeta = (html: string): boolean => metaPattern(CSP_NONCE_META).test(html);

// A replacer function, so a `$` in a value is a `$` and not a back-reference.
const replaceMeta = (html: string, name: string, content: string): string =>
  html.replace(
    metaPattern(name),
    () => `<meta name="${name}" content="${escapeAttribute(content)}" />`,
  );

/** What a tab and an installed app's window are called before the admin names its page. */
const replaceTitle = (html: string, title: string): string =>
  html.replace(/<title>[^<]*<\/title>/i, () => `<title>${escapeText(title)}</title>`);

/** Gives the admin bundle the same per-response nonce its CSP admits for styles. */
export const rewriteCspNonce = (html: string, nonce: string): string =>
  replaceMeta(html, CSP_NONCE_META, nonce);

/**
 * Rewrites every tag in place. A document that carries none is returned
 * unchanged: the admin falls back to the host it was served from, to a single
 * brand and to a configured install, which is the right answer for a build
 * served from somewhere else.
 */
export const rewriteInstallMeta = (html: string, meta: InstallMeta): string => {
  const replacements: readonly (readonly [string, string])[] = [
    [PRIMARY_DOMAIN_META, meta.primaryDomain],
    [BRAND_COUNT_META, String(meta.brandCount)],
    [INSTALL_STATE_META, meta.installState],
    [VERSION_META, meta.version],
    [SETUP_KEY_META, String(meta.setupKeyRequired)],
    [APP_NAME_META, meta.appName],
    [APPLE_TITLE_META, meta.appName],
  ];

  return replacements.reduce(
    (document, [name, content]) => replaceMeta(document, name, content),
    replaceTitle(html, meta.appName),
  );
};
