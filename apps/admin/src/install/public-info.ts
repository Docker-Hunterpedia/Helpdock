import type { InstallState } from '@helpdock/schemas';
import { DEFAULT_APP_NAME, installStateSchema } from '@helpdock/schemas';
import { useSyncExternalStore } from 'react';

export interface PublicInstallInfo {
  /** Help center host of the install's first brand, shown on the sign-in card. */
  readonly primaryDomain: string;
  /** How many brands this install serves. 1 drops the "and n others" clause. */
  readonly brandCount: number;
  /**
   * Whether anybody has set this install up. `fresh` sends every route to the
   * wizard; `configured` means there is no wizard to reach (M0-08).
   */
  readonly installState: InstallState;
  /** What the wizard's caption prints, because nobody is signed in to ask. */
  readonly version: string;
  /**
   * Whether step 1 asks for `HD_SETUP_TOKEN` (#43). Only whether: the key
   * itself never reaches a browser.
   */
  readonly setupKeyRequired: boolean;
  /** What the installed app is called (M17-11), for the steps that show it. */
  readonly appName: string;
}

const DOMAIN_META = 'helpdock:primary-domain';
const BRAND_COUNT_META = 'helpdock:brand-count';
const INSTALL_STATE_META = 'helpdock:install-state';
const VERSION_META = 'helpdock:version';
const SETUP_KEY_META = 'helpdock:setup-key-required';

const APP_NAME_META = 'helpdock:app-name';

const metaContent = (doc: Document, name: string): string | undefined =>
  doc.querySelector(`meta[name="${name}"]`)?.getAttribute('content')?.trim() || undefined;

/**
 * The only thing the app knows before anyone has signed in, and the only thing
 * it is allowed to know: no endpoint may enumerate brands to an anonymous
 * visitor. The api serves `index.html` (ARCHITECTURE §3) and rewrites these
 * meta tags per install; the checked-in values are the dev fixture.
 *
 * Anything missing or unreadable falls back to the safe answer. For the install
 * state that is `configured`: a build served from somewhere else, or a tag a
 * proxy stripped, must land on sign-in rather than offer to create an owner.
 * For the setup key it is "not asked": the api still refuses step 1 without
 * one, and the wizard draws the field as soon as it does.
 */
export function readPublicInstallInfo(doc: Document = document): PublicInstallInfo {
  const parsed = Number.parseInt(metaContent(doc, BRAND_COUNT_META) ?? '', 10);
  const state = installStateSchema.safeParse(metaContent(doc, INSTALL_STATE_META));

  return {
    primaryDomain: metaContent(doc, DOMAIN_META) ?? globalThis.location?.hostname ?? '',
    brandCount: Number.isInteger(parsed) && parsed > 0 ? parsed : 1,
    installState: state.success ? state.data : 'configured',
    version: metaContent(doc, VERSION_META) ?? '',
    setupKeyRequired: metaContent(doc, SETUP_KEY_META) === 'true',
    appName: metaContent(doc, APP_NAME_META) ?? DEFAULT_APP_NAME,
  };
}

const appNameListeners = new Set<() => void>();

/**
 * Keeps this page's own tags in step with a name saved in it, without a reload.
 * Apple's tag too: iOS reads it when the page is added to the Home Screen.
 */
export function writeAppName(name: string, doc: Document = document): void {
  for (const tag of [APP_NAME_META, 'apple-mobile-web-app-title']) {
    doc.querySelector(`meta[name="${tag}"]`)?.setAttribute('content', name || DEFAULT_APP_NAME);
  }
  for (const listener of appNameListeners) {
    listener();
  }
}

const subscribeAppName = (listener: () => void): (() => void) => {
  appNameListeners.add(listener);

  return () => appNameListeners.delete(listener);
};

/** The app's name, current after a save on this page. */
export function useAppName(): string {
  return useSyncExternalStore(subscribeAppName, () => readPublicInstallInfo().appName);
}
