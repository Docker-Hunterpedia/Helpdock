import { type CaptchaRenderConfig, escapeHtml, type PowChallenge } from '@helpdock/channels';
import { type CustomerLocale, dir, LOCALE_REGISTRY } from '@helpdock/i18n';
import { createI18n } from '@helpdock/i18n/server';
import {
  WEB_FORM_REFERENCE_PLACEHOLDER,
  type WebFormFieldError,
  type WebFormFormError,
} from '@helpdock/schemas';
import { languageMenu } from '../../help-center/site/render/language-switcher.js';
import { ATTACHMENTS_FIELD } from '../submission.js';
import { countryOptions } from './country-options.js';
import { POW_SCRIPT } from './pow-script.js';
import { pageStylesheet } from './styles.js';

/**
 * The hosted form as HTML (M4-09, artboards `WebFormEN` and `WebFormAR`),
 * rendered by the api with no script of its own: the form posts, the server
 * answers with the page again — with its errors, or with the ticket reference.
 * ADR 0013 says why this page is not in the admin bundle.
 *
 * Everything that came from outside — the brand's name, the Admin's labels and
 * thank-you message, what the customer typed — goes through `escapeHtml`.
 * The i18n instance does not escape (`escapeValue: false`), so this file is
 * the only thing standing between a value and the markup.
 */

export interface PageField {
  /** The field reference, which is also the control's `name`. */
  readonly field: string;
  readonly label: string;
  /** `name`, `email`, `subject`, `long_text`, or a custom field type. */
  readonly type: string;
  readonly required: boolean;
  readonly options: readonly string[];
}

export interface PageAttachments {
  readonly max: number;
  /** The MIME types the file picker offers. */
  readonly accept: readonly string[];
  /** Sizes and types, already worded for the page's language. */
  readonly hint: string;
}

/** The built-in check on the page (ADR 0052): a challenge the page's own script solves. */
export interface PowFormCaptcha {
  readonly provider: 'pow';
  readonly challenge: PowChallenge;
}

/** A third-party provider's box, or the built-in check. */
export type FormCaptcha = CaptchaRenderConfig | PowFormCaptcha;

export type PageState =
  | {
      readonly kind: 'form';
      readonly fields: readonly PageField[];
      readonly values: ReadonlyMap<string, readonly string[]>;
      readonly fieldErrors: ReadonlyMap<string, WebFormFieldError>;
      readonly formError: WebFormFormError | null;
      readonly submissionId: string;
      readonly attachments: PageAttachments | null;
      readonly captcha: FormCaptcha | null;
      /** M5-08: the help center article "Still need help?" came from, carried to the post. */
      readonly articleId?: string | null;
    }
  | { readonly kind: 'success'; readonly reference: string; readonly thankYou: string }
  | { readonly kind: 'closed' | 'unavailable' | 'not_found' };

export interface PageView {
  readonly locale: CustomerLocale;
  /** The languages the brand offers (M17-01); English and Arabic when omitted. */
  readonly languages?: readonly CustomerLocale[];
  /** Null for the page that names no brand at all. */
  readonly brandName: string | null;
  /** The form's own path, without a query: where it posts and where "Send another" goes. */
  readonly path: string;
  /** `/` on the help center host; null where there is no help center to link to. */
  readonly helpCenterHref: string | null;
  readonly nonce: string;
  readonly state: PageState;
}

/** Served by `FontsController` from `packages/ui/fonts` (DESIGN §3: self-hosted, never a third party). */
export const FONTS_STYLESHEET = '/_hd/fonts/fonts.css';

export const HONEYPOT_FIELD = 'hd_website';
export const SUBMISSION_FIELD = 'hd_submission';
export const LANG_FIELD = 'lang';
/** M5-08: the article id, from `?article=` on the page to the hidden field of the post. */
export const ARTICLE_FIELD = 'hd_article';
/** The built-in check's solution, filled in by {@link POW_SCRIPT}. */
export const POW_FIELD = 'hd_pow';
/** Where "Try again" asks for a new challenge, below the form's own path. */
export const POW_CHALLENGE_PATH = '/challenge';

/** A DOM id for a field reference: `custom:order_number` → `wf-custom-order_number`. */
export const fieldId = (field: string): string => `wf-${field.replace(/[^a-z0-9_-]/gi, '-')}`;

const ALERT_ICON =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>';
const SMALL_ALERT_ICON = ALERT_ICON.replaceAll('"16"', '"14"');
const CHECK_ICON =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
const svg20 = (paths: string, className: string): string =>
  `<svg class="${className}" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
/** Lucide `LoaderCircle`, `ShieldCheck` and `CircleAlert`, one shown per state. */
const POW_ICONS =
  svg20('<path d="M21 12a9 9 0 1 1-6.219-8.56"/>', 'hd-pow-spin') +
  svg20(
    '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
    'hd-pow-ok',
  ) +
  svg20('<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>', 'hd-pow-alert');
/** Lucide `RotateCcw`. */
const RETRY_ICON =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>';

type Translate = (key: string, options?: Record<string, unknown>) => string;

const translator = (locale: CustomerLocale): Translate => {
  const t = createI18n({ lng: locale }).getFixedT(locale, 'webform');
  // i18next's key union is checked where the keys are literals; here they are
  // built from codes, so the call goes through a looser signature.
  return (key, options) => (t as unknown as Translate)(key, options);
};

/** The brand's thank-you message with the reference in place of the placeholder. */
export const thankYouText = (template: string, reference: string): string =>
  template.replaceAll(WEB_FORM_REFERENCE_PLACEHOLDER, reference);

const langHref = (path: string, locale: CustomerLocale): string =>
  `${path}?${LANG_FIELD}=${locale}`;

/**
 * The way to another language (`HC/LanguageSwitcher`): one link between two,
 * a menu from three. English and Arabic alone keep the link they always had.
 */
const languageSwitcher = (view: PageView, t: Translate): string => {
  const languages = view.languages ?? ['en', 'ar'];
  if (languages.length > 2) {
    return languageMenu(
      view.locale,
      languages.map((locale) => ({ locale, href: langHref(view.path, locale) })),
      t('language.label'),
    );
  }
  const other = languages.find((locale) => locale !== view.locale);
  if (other === undefined || languages.length < 2) {
    return '';
  }
  const pair = languages.every((locale) => locale === 'en' || locale === 'ar');
  const name = pair ? t('otherLanguage') : LOCALE_REGISTRY[other].nativeName;
  return `<a class="hd-lang" href="${escapeHtml(langHref(view.path, other))}" lang="${other}" hreflang="${other}">${escapeHtml(name)}</a>`;
};

const header = (view: PageView, t: Translate): string => {
  const brand = view.brandName ?? '';
  const initial = escapeHtml(Array.from(brand.trim())[0]?.toUpperCase() ?? 'H');
  const home = view.helpCenterHref ?? langHref(view.path, view.locale);
  const helpCenter =
    view.helpCenterHref === null
      ? ''
      : `<a href="${escapeHtml(view.helpCenterHref)}">${escapeHtml(t('nav.helpCenter'))}</a>`;

  return `<header class="hd-header">
<a class="hd-brand" href="${escapeHtml(home)}"><span class="hd-mark" aria-hidden="true">${initial}</span>${escapeHtml(brand)}</a>
<nav class="hd-nav" aria-label="${escapeHtml(t('nav.label'))}">${helpCenter}<a href="${escapeHtml(langHref(view.path, view.locale))}" aria-current="page">${escapeHtml(t('nav.contact'))}</a></nav>
${languageSwitcher(view, t)}
</header>`;
};

const labelFor = (field: PageField, t: Translate): string =>
  `${escapeHtml(field.label)} <span>${escapeHtml(field.required ? t('required') : t('optional'))}</span>`;

const errorLine = (id: string, error: WebFormFieldError, t: Translate): string =>
  `<p class="hd-error" id="${id}">${SMALL_ALERT_ICON}${escapeHtml(t(`errors.${error}`))}</p>`;

const describedBy = (ids: readonly string[]): string =>
  ids.length === 0 ? '' : ` aria-describedby="${ids.join(' ')}"`;

const WIDE_TYPES = new Set(['long_text', 'multi_select', 'checkbox']);

const control = (
  field: PageField,
  value: readonly string[],
  error: WebFormFieldError | undefined,
  t: Translate,
  locale: CustomerLocale,
): string => {
  const id = fieldId(field.field);
  const errorId = `${id}-e`;
  const invalid = error === undefined ? '' : ' aria-invalid="true"';
  const required = field.required ? ' required' : '';
  const described = describedBy(error === undefined ? [] : [errorId]);
  const name = escapeHtml(field.field);
  const current = value[0] ?? '';
  const errorHtml = error === undefined ? '' : errorLine(errorId, error, t);
  const wide = WIDE_TYPES.has(field.type) ? ' hd-wide' : '';

  switch (field.type) {
    case 'long_text':
      return `<div class="hd-field${wide}"><label class="hd-label" for="${id}">${labelFor(field, t)}</label><textarea class="hd-input" id="${id}" name="${name}" rows="5"${required}${invalid}${described}>${escapeHtml(current)}</textarea>${errorHtml}</div>`;
    case 'select':
    case 'country': {
      // A country posts its code and is named in the page's language (M23-03).
      const choices =
        field.type === 'country'
          ? countryOptions(locale)
          : field.options.map((option) => ({ code: option, name: option }));
      const options = choices
        .map(
          ({ code, name: text }) =>
            `<option value="${escapeHtml(code)}"${code === current ? ' selected' : ''}>${escapeHtml(text)}</option>`,
        )
        .join('');
      return `<div class="hd-field${wide}"><label class="hd-label" for="${id}">${labelFor(field, t)}</label><select class="hd-input" id="${id}" name="${name}"${required}${invalid}${described}><option value="">${escapeHtml(t('choose'))}</option>${options}</select>${errorHtml}</div>`;
    }
    case 'multi_select': {
      const boxes = field.options
        .map(
          (option, index) =>
            `<label class="hd-check"><input type="checkbox" id="${id}-${String(index)}" name="${name}" value="${escapeHtml(option)}"${value.includes(option) ? ' checked' : ''}>${escapeHtml(option)}</label>`,
        )
        .join('');
      return `<fieldset class="hd-field${wide}" id="${id}"${invalid}${described}><legend class="hd-label">${labelFor(field, t)}</legend>${boxes}${errorHtml}</fieldset>`;
    }
    case 'checkbox':
      return `<div class="hd-field${wide}"><label class="hd-check"><input type="checkbox" id="${id}" name="${name}" value="on"${value.length > 0 ? ' checked' : ''}${required}${invalid}${described}>${labelFor(field, t)}</label>${errorHtml}</div>`;
    default: {
      const kind =
        field.type === 'email'
          ? ' type="email" autocomplete="email" dir="ltr" spellcheck="false"'
          : field.type === 'number'
            ? ' type="text" inputmode="decimal" dir="ltr"'
            : field.type === 'date'
              ? ' type="date"'
              : field.type === 'name'
                ? ' type="text" autocomplete="name"'
                : ' type="text"';
      return `<div class="hd-field${wide}"><label class="hd-label" for="${id}">${labelFor(field, t)}</label><input class="hd-input" id="${id}" name="${name}"${kind} value="${escapeHtml(current)}"${required}${invalid}${described}>${errorHtml}</div>`;
    }
  }
};

const attachmentsControl = (
  attachments: PageAttachments,
  error: WebFormFieldError | undefined,
  t: Translate,
): string => {
  const id = fieldId(ATTACHMENTS_FIELD);
  const hintId = `${id}-h`;
  const errorId = `${id}-e`;
  const invalid = error === undefined ? '' : ' aria-invalid="true"';
  const described = describedBy(error === undefined ? [hintId] : [hintId, errorId]);
  const multiple = attachments.max > 1 ? ' multiple' : '';

  return `<div class="hd-field hd-wide"><label class="hd-label" for="${id}">${escapeHtml(t('fields.attachments'))} <span>${escapeHtml(t('optional'))}</span></label><input class="hd-file" id="${id}" name="${ATTACHMENTS_FIELD}" type="file"${multiple} accept="${escapeHtml(attachments.accept.join(','))}"${invalid}${described}><p class="hd-hint" id="${hintId}">${escapeHtml(attachments.hint)}</p>${error === undefined ? '' : errorLine(errorId, error, t)}</div>`;
};

const summary = (
  errors: ReadonlyMap<string, WebFormFieldError>,
  labels: ReadonlyMap<string, string>,
  t: Translate,
): string => {
  const links = [...errors.keys()]
    .map((field) => `<a href="#${fieldId(field)}">${escapeHtml(labels.get(field) ?? field)}</a>`)
    .join('');
  return `<div class="hd-banner hd-banner-danger" role="alert" tabindex="-1" autofocus aria-labelledby="wf-summary">${ALERT_ICON}<div class="hd-banner-body"><span class="hd-banner-title" id="wf-summary">${escapeHtml(t('summary', { count: errors.size }))}</span><span class="hd-banner-links">${links}</span></div></div>`;
};

const formBanner = (error: WebFormFormError, t: Translate): string =>
  `<div class="hd-banner hd-banner-danger" role="alert" tabindex="-1" autofocus>${ALERT_ICON}<span>${escapeHtml(t(`formErrors.${error}`))}</span></div>`;

const formBody = (
  view: PageView,
  state: Extract<PageState, { kind: 'form' }>,
  t: Translate,
): string => {
  const labels = new Map<string, string>(state.fields.map((field) => [field.field, field.label]));
  labels.set(ATTACHMENTS_FIELD, t('fields.attachments'));

  const banner =
    state.fieldErrors.size > 0
      ? summary(state.fieldErrors, labels, t)
      : state.formError === null
        ? ''
        : formBanner(state.formError, t);
  const controls = state.fields
    .map((field) =>
      control(
        field,
        state.values.get(field.field) ?? [],
        state.fieldErrors.get(field.field),
        t,
        view.locale,
      ),
    )
    .join('\n');
  const attachments =
    state.attachments === null
      ? ''
      : attachmentsControl(state.attachments, state.fieldErrors.get(ATTACHMENTS_FIELD), t);
  const captcha =
    state.captcha === null
      ? '<span></span>'
      : state.captcha.provider === 'pow'
        ? powStrip(view, state.captcha, t)
        : `<div class="hd-captcha" role="group" aria-label="${escapeHtml(t('captcha.label'))}"><div class="${escapeHtml(state.captcha.widgetClass)}" data-sitekey="${escapeHtml(state.captcha.siteKey)}"${state.captcha.action === null ? '' : ` data-action="${escapeHtml(state.captcha.action)}"`}${state.captcha.cdata === null ? '' : ` data-cdata="${escapeHtml(state.captcha.cdata)}"`} data-language="${view.locale}"></div></div>`;

  return `<form class="hd-card" method="post" action="${escapeHtml(view.path)}" enctype="multipart/form-data" novalidate aria-labelledby="wf-heading">
<div class="hd-intro"><h1 id="wf-heading">${escapeHtml(t('heading'))}</h1><p class="hd-lead">${escapeHtml(t('intro'))}</p></div>
${banner}
<input type="hidden" name="${LANG_FIELD}" value="${view.locale}">
<input type="hidden" name="${SUBMISSION_FIELD}" value="${escapeHtml(state.submissionId)}">
${state.articleId ? `<input type="hidden" name="${ARTICLE_FIELD}" value="${escapeHtml(state.articleId)}">\n` : ''}<div class="hd-hp"><label for="wf-hp">Website</label><input id="wf-hp" name="${HONEYPOT_FIELD}" type="text" tabindex="-1" autocomplete="off"></div>
<div class="hd-grid">
${controls}
${attachments}
</div>
<div class="hd-actions">${captcha}<button class="hd-button" type="submit">${escapeHtml(t('submit'))}</button></div>
</form>`;
};

/**
 * The built-in check's strip (artboard `HelpCenter/WebForm-Verify`). Drawn in
 * its no-script state; {@link POW_SCRIPT} moves it to checking, verified or
 * failed with the words it carries.
 */
const powStrip = (view: PageView, captcha: PowFormCaptcha, t: Translate): string => {
  const words = (['checking', 'verified', 'failed'] as const)
    .map((state) => ` data-${state}="${escapeHtml(t(`captcha.${state}`))}"`)
    .join('');
  return `<div class="hd-captcha hd-pow" id="wf-pow" role="status" aria-live="polite" aria-label="${escapeHtml(t('captcha.label'))}" data-state="noscript" data-challenge="${escapeHtml(JSON.stringify(captcha.challenge))}" data-refresh="${escapeHtml(`${view.path}${POW_CHALLENGE_PATH}`)}"${words}>${POW_ICONS}<span class="hd-pow-text">${escapeHtml(t('captcha.needsScript'))}</span><span class="hd-pow-caption">${escapeHtml(t('captcha.builtIn'))}</span><button class="hd-pow-retry" type="button" hidden>${RETRY_ICON}${escapeHtml(t('captcha.retry'))}</button><input type="hidden" name="${POW_FIELD}" value=""></div>`;
};

const successBody = (
  view: PageView,
  state: Extract<PageState, { kind: 'success' }>,
  t: Translate,
): string => {
  const MARK = '\u0000ref\u0000';
  const heading = escapeHtml(t('success.heading', { reference: MARK })).replace(
    MARK,
    `<bdi class="mono">${escapeHtml(state.reference)}</bdi>`,
  );
  const helpCenter =
    view.helpCenterHref === null
      ? ''
      : `<a href="${escapeHtml(view.helpCenterHref)}">${escapeHtml(t('success.helpCenter'))}</a>`;

  return `<section class="hd-card" aria-labelledby="wf-ok">
<div class="hd-banner hd-banner-success" role="status">${CHECK_ICON}<span>${escapeHtml(t('success.status'))}</span></div>
<h1 id="wf-ok">${heading}</h1>
<p class="hd-secondary">${escapeHtml(thankYouText(state.thankYou, state.reference))}</p>
<div class="hd-links">${helpCenter}<a href="${escapeHtml(langHref(view.path, view.locale))}">${escapeHtml(t('success.another'))}</a></div>
</section>`;
};

const noticeBody = (heading: string, body: string): string =>
  `<section class="hd-card" aria-labelledby="wf-notice"><h1 id="wf-notice">${escapeHtml(heading)}</h1><p class="hd-secondary">${escapeHtml(body)}</p></section>`;

const bodyFor = (view: PageView, t: Translate): string => {
  const brand = view.brandName ?? '';
  switch (view.state.kind) {
    case 'form':
      return formBody(view, view.state, t);
    case 'success':
      return successBody(view, view.state, t);
    case 'closed':
      return noticeBody(t('closed.heading'), t('closed.body', { brand }));
    case 'unavailable':
      return noticeBody(t('unavailable.heading'), t('unavailable.body', { brand }));
    case 'not_found':
      return noticeBody(t('notFound.heading'), t('notFound.body'));
  }
};

/** A third-party provider's script, in the head. */
const captchaScript = (view: PageView): string =>
  view.state.kind === 'form' && view.state.captcha !== null && view.state.captcha.provider !== 'pow'
    ? `<script src="${escapeHtml(view.state.captcha.scriptUrl)}" async defer nonce="${view.nonce}"></script>`
    : '';

/** The built-in check's own script, after the strip it drives. */
const powScript = (view: PageView): string =>
  view.state.kind === 'form' && view.state.captcha?.provider === 'pow'
    ? `<script nonce="${view.nonce}">${POW_SCRIPT}</script>`
    : '';

export const renderWebFormPage = (view: PageView): string => {
  const t = translator(view.locale);
  const title =
    view.state.kind === 'not_found'
      ? t('notFound.title')
      : t('title', { brand: view.brandName ?? '' });
  const main = bodyFor(view, t);

  return `<!doctype html>
<html lang="${view.locale}" dir="${dir(view.locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="${FONTS_STYLESHEET}">
<style nonce="${view.nonce}">${pageStylesheet()}</style>
${captchaScript(view)}
</head>
<body>
${view.brandName === null ? '' : header(view, t)}
<main class="hd-main">
${main}
</main>
${powScript(view)}
</body>
</html>`;
};
