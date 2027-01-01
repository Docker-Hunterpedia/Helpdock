import { type System, systemOf } from './platform.js';

/**
 * Whether Helpdock can be installed here, and how (M17-06). The card on Your
 * account › Notifications draws one answer out of these.
 *
 * An interface because the real one needs a browser that fires
 * `beforeinstallprompt`; `MockInstallable` stands in for it in the unit tests
 * and the mock Playwright projects, as `MockBrowserPush` does for push.
 */

export type InstallStatus =
  /** This window is the installed app. */
  | 'installed'
  /** Plain http: no browser installs from it. */
  | 'insecure'
  /** The browser handed over its own install question. */
  | 'ready'
  /** That question was just answered yes; this tab stays a tab. */
  | 'accepted'
  /** Chromium without the question (never offered, or declined): menu steps. */
  | 'manual'
  | 'mac-safari'
  | 'ios'
  | 'android'
  | 'cannot';

export interface Installable {
  status(): InstallStatus;
  /** "iphone" or "ipad" in the iOS notice; the same words pick the steps. */
  system(): System;
  /** Called whenever `status()` may answer differently. Returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
  /** Opens the browser's own install question; only meaningful when `ready`. */
  prompt(): Promise<void>;
}

export interface InstallEnvironment {
  readonly userAgent: string;
  readonly maxTouchPoints: number;
  /** `display-mode: standalone`, or Safari's `navigator.standalone`. */
  readonly standalone: boolean;
  readonly secureContext: boolean;
  /** `onbeforeinstallprompt` exists, which only Chromium has. */
  readonly canPrompt: boolean;
  readonly hasPrompt: boolean;
  readonly accepted: boolean;
}

/** Safari has "Add to Dock" from version 17 (macOS Sonoma). */
const MAC_SAFARI_MINIMUM = 17;

const safariVersion = (userAgent: string): number | null => {
  if (/Chrome\/|Chromium\/|Edg\/|Firefox\//.test(userAgent)) return null;
  const version = /Version\/(\d+)[.\d]* .*Safari\//.exec(userAgent)?.[1];

  return version === undefined ? null : Number(version);
};

export function installStatusOf(environment: InstallEnvironment): InstallStatus {
  const { userAgent, canPrompt } = environment;
  const system = systemOf(userAgent, environment.maxTouchPoints);

  if (environment.standalone) return 'installed';
  if (!environment.secureContext) return 'insecure';
  if (environment.accepted) return 'accepted';
  if (environment.hasPrompt) return 'ready';
  if (system === 'iphone' || system === 'ipad') return 'ios';
  if (system === 'android') return canPrompt || /Chrome\//.test(userAgent) ? 'android' : 'cannot';
  if (canPrompt) return 'manual';
  if (system === 'mac' && (safariVersion(userAgent) ?? 0) >= MAC_SAFARI_MINIMUM) {
    return 'mac-safari';
  }

  return 'cannot';
}

/** Chromium's event; TypeScript's DOM library does not carry it. */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
  readonly userChoice: Promise<{ readonly outcome: 'accepted' | 'dismissed' }>;
}

interface PromptStore {
  event: BeforeInstallPromptEvent | null;
  accepted: boolean;
  readonly listeners: Set<() => void>;
}

const store: PromptStore = { event: null, accepted: false, listeners: new Set() };

const changed = (): void => {
  for (const listener of store.listeners) listener();
};

/**
 * `beforeinstallprompt` can fire before React has mounted anything, and it
 * fires once, so the entry point listens and the card reads what was kept.
 * `preventDefault` also stops the browser's own banner: Helpdock never asks
 * anybody to install it.
 */
export function listenForInstallPrompt(target: Window = window): () => void {
  const onPrompt = (event: Event): void => {
    event.preventDefault();
    store.event = event as BeforeInstallPromptEvent;
    store.accepted = false;
    changed();
  };
  const onInstalled = (): void => {
    store.event = null;
    store.accepted = true;
    changed();
  };
  target.addEventListener('beforeinstallprompt', onPrompt);
  target.addEventListener('appinstalled', onInstalled);

  return () => {
    target.removeEventListener('beforeinstallprompt', onPrompt);
    target.removeEventListener('appinstalled', onInstalled);
    store.event = null;
    store.accepted = false;
  };
}

const STANDALONE_QUERY = '(display-mode: standalone)';

export const isStandalone = (): boolean =>
  window.matchMedia?.(STANDALONE_QUERY).matches === true ||
  (navigator as { standalone?: boolean }).standalone === true;

export class NavigatorInstallable implements Installable {
  status(): InstallStatus {
    return installStatusOf({
      userAgent: navigator.userAgent,
      maxTouchPoints: navigator.maxTouchPoints,
      standalone: isStandalone(),
      secureContext: window.isSecureContext,
      canPrompt: 'onbeforeinstallprompt' in window,
      hasPrompt: store.event !== null,
      accepted: store.accepted,
    });
  }

  system(): System {
    return systemOf(navigator.userAgent, navigator.maxTouchPoints);
  }

  subscribe(listener: () => void): () => void {
    store.listeners.add(listener);
    const media = window.matchMedia?.(STANDALONE_QUERY);
    media?.addEventListener('change', listener);

    return () => {
      store.listeners.delete(listener);
      media?.removeEventListener('change', listener);
    };
  }

  async prompt(): Promise<void> {
    const event = store.event;
    if (event === null) return;
    // The event answers once, whatever the person chooses.
    store.event = null;
    await event.prompt();
    const { outcome } = await event.userChoice;
    store.accepted = outcome === 'accepted';
    changed();
  }
}

/** A mock Playwright project sets this to one of the statuses, or `ipad`. */
export const MOCK_INSTALL_STORAGE = 'helpdock.mock.install';

const readMockStatus = (): string | null => {
  try {
    return globalThis.localStorage?.getItem(MOCK_INSTALL_STORAGE) ?? null;
  } catch {
    return null;
  }
};

export class MockInstallable implements Installable {
  #status: InstallStatus;
  readonly #system: System;
  readonly #listeners = new Set<() => void>();
  readonly #answer: 'accepted' | 'dismissed';

  constructor({
    status,
    system,
    answer = 'dismissed',
  }: {
    status?: InstallStatus;
    system?: System;
    answer?: 'accepted' | 'dismissed';
  } = {}) {
    const stored = readMockStatus();
    this.#status =
      status ?? (stored === 'ipad' ? 'ios' : ((stored as InstallStatus | null) ?? 'ready'));
    this.#system =
      system ?? (stored === 'ipad' ? 'ipad' : this.#status === 'ios' ? 'iphone' : 'mac');
    this.#answer = answer;
  }

  status(): InstallStatus {
    return this.#status;
  }

  system(): System {
    return this.#system;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);

    return () => {
      this.#listeners.delete(listener);
    };
  }

  async prompt(): Promise<void> {
    this.#status = this.#answer === 'accepted' ? 'accepted' : 'manual';
    for (const listener of this.#listeners) listener();
  }
}
