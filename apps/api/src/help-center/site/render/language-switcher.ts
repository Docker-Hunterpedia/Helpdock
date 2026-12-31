import { dir, LOCALE_REGISTRY } from '@helpdock/i18n';
import type { HcLocale } from '@helpdock/schemas';
import { icon } from './icons.js';
import { esc } from './text.js';

/**
 * The language menu of the public pages (`HC/LanguageSwitcher`): a native
 * disclosure listing every language by its own name, which works with a
 * keyboard and without script, and no flags.
 */

export interface LanguageLink {
  readonly locale: HcLocale;
  readonly href: string;
}

export const languageAttributes = (locale: HcLocale): string =>
  ` lang="${locale}" hreflang="${locale}" dir="${dir(locale)}"`;

export const languageMenu = (
  current: HcLocale,
  languages: readonly LanguageLink[],
  label: string,
): string => {
  const items = languages
    .map(({ locale, href }) => {
      const selected = locale === current;
      return `<li><a href="${esc(href)}"${languageAttributes(locale)}${selected ? ' aria-current="true"' : ''}><span>${esc(LOCALE_REGISTRY[locale].nativeName)}</span>${selected ? icon('tick', 16) : ''}</a></li>`;
    })
    .join('');
  return `<details class="hd-languages"><summary>${icon('globe', 16)}<span class="hd-sr">${esc(label)}</span><span lang="${current}">${esc(LOCALE_REGISTRY[current].nativeName)}</span>${icon('chevronDown', 16)}</summary><ul class="hd-languages-panel">${items}</ul></details>`;
};

/** On a phone the panel spans the header, in two columns. */
export const LANGUAGE_CSS = `
.hd-languages { position: relative; }
.hd-languages summary {
  min-block-size: 44px; padding-inline: 12px; display: inline-flex; align-items: center; gap: 8px; cursor: pointer; list-style: none;
  border-radius: var(--hd-radius-md); border: 1px solid var(--hd-border-strong); background: var(--hd-bg-surface); font-size: 14px;
}
.hd-languages summary::-webkit-details-marker { display: none; }
.hd-languages[open] summary { border-color: var(--hd-action-primary); }
.hd-languages-panel {
  position: absolute; inset-block-start: 100%; inset-inline-end: 0; z-index: 2; margin: 4px 0 0; min-inline-size: 240px;
  padding: 8px; list-style: none; border-radius: var(--hd-radius-lg); border: 1px solid var(--hd-border-default);
  background: var(--hd-bg-surface); box-shadow: var(--hd-elevation-2); display: grid; gap: 4px;
}
.hd-languages-panel a {
  min-block-size: 44px; padding-inline: 12px; display: flex; align-items: center; justify-content: space-between; gap: 8px;
  border-radius: var(--hd-radius-md); color: var(--hd-text-primary); font-size: 14px;
}
.hd-languages-panel a:hover { background: var(--hd-bg-muted); text-decoration: none; }
.hd-languages-panel a[aria-current="true"] { background: var(--hd-bg-muted); font-weight: 600; }
@media (max-width: 720px) {
  .hd-languages { position: static; }
  .hd-languages-panel { inset-inline: 16px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .hd-languages-panel a { border: 1px solid var(--hd-border-default); }
  .hd-languages-panel a[aria-current="true"] { border-color: var(--hd-action-primary); }
}
`;
