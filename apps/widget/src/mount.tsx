import { render } from 'preact';
import { direction, loadTranslator, translatorFor } from './i18n/catalogs.js';
import { WidgetController } from './state/controller.js';
import styles from './styles.css?inline';
import { registerFonts, resolveScheme, themeCss } from './theme.js';
import type { WidgetLocale, WidgetTransport } from './transport/types.js';
import { App } from './ui/App.js';
import { WidgetContext } from './ui/context.js';

export interface MountOptions {
  readonly transport: WidgetTransport;
  /** What to ask for until the config answers with the language chosen. */
  readonly locale: WidgetLocale;
  /** The languages the visitor asks for, best first. */
  readonly candidates?: readonly WidgetLocale[];
}

export interface MountedWidget {
  readonly controller: WidgetController;
  unmount(): void;
}

/**
 * Constructable stylesheets are not subject to the host page's CSP
 * `style-src`, which a `<style>` element would be; the fallback is for
 * engines without them.
 */
function adopt(root: ShadowRoot, css: string): (next: string) => void {
  if ('adoptedStyleSheets' in root && typeof CSSStyleSheet !== 'undefined') {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    return (next) => sheet.replaceSync(next);
  }
  const element = document.createElement('style');
  element.textContent = css;
  root.append(element);
  return (next) => {
    element.textContent = next;
  };
}

/**
 * Applies a stylesheet only when its text differs from the last one. The
 * controller notifies on every state change, and replacing an identical theme
 * each time restyles the whole shadow tree while the window is updating.
 */
export function changesOnly(apply: (css: string) => void): (css: string) => void {
  let last: string | null = null;
  return (css) => {
    if (css !== last) {
      last = css;
      apply(css);
    }
  };
}

/** Renders the widget into `host`'s shadow root and starts talking to the server. */
export function mountWidget(
  host: HTMLElement,
  { transport, locale: asked, candidates }: MountOptions,
): MountedWidget {
  const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  adopt(root, styles);
  const setTheme = changesOnly(adopt(root, ''));
  const mountPoint = document.createElement('div');

  let locale = asked;
  let t = translatorFor(asked);
  const controller = new WidgetController(transport, asked, {
    ...(candidates ? { candidates } : {}),
    prepare: async (chosen) => {
      t = await loadTranslator(chosen);
    },
  });

  const draw = () => {
    const dir = direction(locale);
    host.setAttribute('dir', dir);
    host.setAttribute('lang', locale);
    mountPoint.setAttribute('dir', dir);
    render(
      <WidgetContext.Provider value={{ controller, t, locale }}>
        <App />
      </WidgetContext.Provider>,
      mountPoint,
    );
  };

  const media = window.matchMedia?.('(prefers-color-scheme: dark)');
  let fontsRegistered = false;

  const paint = () => {
    const theme = controller.state.config?.theme;
    if (!theme) {
      return;
    }
    const scheme = resolveScheme(theme.mode, media?.matches ?? false);
    host.dataset.scheme = scheme;
    host.dataset.position = theme.launcher.position;
    setTheme(themeCss(theme, scheme, direction(locale) === 'rtl'));
    if (!fontsRegistered) {
      fontsRegistered = true;
      registerFonts(theme, document.fonts);
    }
  };
  // Subscribed before the App is, so the words are in place when it redraws.
  const stopSpeaking = controller.subscribe((state) => {
    if (state.locale !== locale) {
      locale = state.locale;
      draw();
    }
  });
  const stopPainting = controller.subscribe(paint);
  media?.addEventListener?.('change', paint);

  root.append(mountPoint);
  draw();
  void controller.init();

  return {
    controller,
    unmount() {
      stopSpeaking();
      stopPainting();
      media?.removeEventListener?.('change', paint);
      render(null, mountPoint);
      mountPoint.remove();
      controller.destroy();
    },
  };
}
