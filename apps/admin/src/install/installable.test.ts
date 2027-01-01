import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type InstallEnvironment,
  type InstallStatus,
  installStatusOf,
  listenForInstallPrompt,
  MOCK_INSTALL_STORAGE,
  MockInstallable,
  NavigatorInstallable,
} from './installable.js';
import { browserOf, systemOf } from './platform.js';

const UA = {
  iphoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  iphoneChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/129.0.6668.69 Mobile/15E148 Safari/604.1',
  /** iPadOS asks for the desktop site, so it says it is a Mac. */
  ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  macSafari16:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Safari/605.1.15',
  macChrome:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36',
  windowsEdge:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36 Edg/129.0.0.0',
  linuxFirefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0',
  androidChrome:
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36',
  androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:130.0) Gecko/130.0 Firefox/130.0',
} as const;

describe('systemOf', () => {
  it('tells an iPad from a Mac by its touch points', () => {
    expect(systemOf(UA.ipad, 5)).toBe('ipad');
    expect(systemOf(UA.ipad, 0)).toBe('mac');
  });

  it('names the browser an iPhone tab runs in', () => {
    expect(browserOf(UA.iphoneChrome)).toBe('Chrome');
    expect(browserOf(UA.iphoneSafari)).toBe('Safari');
  });
});

describe('installStatusOf', () => {
  const browser: InstallEnvironment = {
    userAgent: UA.macChrome,
    maxTouchPoints: 0,
    standalone: false,
    secureContext: true,
    canPrompt: true,
    hasPrompt: false,
    accepted: false,
  };

  it.each<[string, Partial<InstallEnvironment>, InstallStatus]>([
    ['iPhone Safari', { userAgent: UA.iphoneSafari, canPrompt: false }, 'ios'],
    ['iPhone Chrome', { userAgent: UA.iphoneChrome, canPrompt: false }, 'ios'],
    ['an iPad', { userAgent: UA.ipad, maxTouchPoints: 5, canPrompt: false }, 'ios'],
    ['Safari 17 on a Mac', { userAgent: UA.ipad, canPrompt: false }, 'mac-safari'],
    ['Safari 16 on a Mac', { userAgent: UA.macSafari16, canPrompt: false }, 'cannot'],
    ['Chrome that has asked', { hasPrompt: true }, 'ready'],
    ['Edge that has not asked', { userAgent: UA.windowsEdge }, 'manual'],
    ['Firefox on Linux', { userAgent: UA.linuxFirefox, canPrompt: false }, 'cannot'],
    ['Android Chrome', { userAgent: UA.androidChrome }, 'android'],
    ['Android Firefox', { userAgent: UA.androidFirefox, canPrompt: false }, 'cannot'],
    ['an accepted question', { accepted: true, hasPrompt: false }, 'accepted'],
    ['plain http', { secureContext: false }, 'insecure'],
    ['inside the app', { standalone: true, secureContext: false }, 'installed'],
  ])('reads %s', (_name, change, expected) => {
    expect(installStatusOf({ ...browser, ...change })).toBe(expected);
  });
});

describe('NavigatorInstallable', () => {
  let stop: () => void = () => undefined;

  const offer = (outcome: 'accepted' | 'dismissed') => {
    const event = new Event('beforeinstallprompt', { cancelable: true });
    const prompt = vi.fn(() => Promise.resolve());
    Object.assign(event, { prompt, userChoice: Promise.resolve({ outcome }) });
    window.dispatchEvent(event);

    return { event, prompt };
  };

  afterEach(() => {
    // `appinstalled` drops the kept event, so one test's offer is not the next one's.
    window.dispatchEvent(new Event('appinstalled'));
    stop();
    vi.unstubAllGlobals();
  });

  it('keeps the browser question for the button, and asks it once', async () => {
    vi.stubGlobal('isSecureContext', true);
    stop = listenForInstallPrompt();
    const installable = new NavigatorInstallable();
    const listener = vi.fn();
    const unsubscribe = installable.subscribe(listener);

    const { event, prompt } = offer('dismissed');

    expect(event.defaultPrevented).toBe(true);
    expect(listener).toHaveBeenCalled();
    expect(installable.status()).toBe('ready');

    await installable.prompt();
    await installable.prompt();

    expect(prompt).toHaveBeenCalledTimes(1);
    expect(installable.status()).not.toBe('ready');
    unsubscribe();
  });

  it('says accepted once the person agrees', async () => {
    vi.stubGlobal('isSecureContext', true);
    stop = listenForInstallPrompt();
    const installable = new NavigatorInstallable();
    offer('accepted');

    await installable.prompt();

    expect(installable.status()).toBe('accepted');
  });
});

describe('MockInstallable', () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it('takes the state a browser test stored, with an iPad told apart', () => {
    window.localStorage.setItem(MOCK_INSTALL_STORAGE, 'ipad');
    const installable = new MockInstallable();

    expect(installable.status()).toBe('ios');
    expect(installable.system()).toBe('ipad');
  });
});
