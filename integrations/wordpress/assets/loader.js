/**
 * Loads the Helpdock widget and, for a signed-in customer, hands it a freshly
 * signed identity. It runs from a page that may be cached, so everything about
 * the person is read now: who is signed in from a cookie, the nonce and the
 * identity from the server.
 */
(() => {
  const config = window.helpdockConfig;
  if (!config) {
    return;
  }

  const TIMEOUT_MS = 5000;
  // The widget's own key (docs/guides/widget-protocol.md): holding it is
  // holding this browser's conversations.
  const visitorKey = `helpdock:${config.brand}:visitor`;
  const ownerKey = `helpdock:${config.brand}:wordpress-user`;

  const cookie = () => {
    const found = document.cookie.split('; ').find((part) => part.startsWith(`${config.cookie}=`));
    return found ? found.slice(config.cookie.length + 1) : '';
  };

  /**
   * Records whose chat this browser holds, and forgets it when somebody else is
   * here now. An anonymous chat stays with whoever signs in next, as it would
   * without this plugin.
   */
  const claim = (marker) => {
    try {
      const owner = window.localStorage.getItem(ownerKey) || '';
      if (owner !== '' && owner !== marker) {
        window.localStorage.removeItem(visitorKey);
      }
      if (marker === '') {
        window.localStorage.removeItem(ownerKey);
      } else {
        window.localStorage.setItem(ownerKey, marker);
      }
    } catch {
      // No storage: the widget keeps the chat in memory, so nothing outlives the page.
    }
  };

  const load = () => {
    if (!config.widgetUrl) {
      return;
    }
    const script = document.createElement('script');
    script.type = 'module';
    script.src = config.widgetUrl;
    script.dataset.brand = config.brand;
    document.head.appendChild(script);
  };

  const request = (url, options) =>
    window.fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...options,
    });

  const identify = async () => {
    // Core's own endpoint: a nonce for whoever the cookie says, or "0".
    const nonce = await request(config.nonceUrl);
    const text = (await nonce.text()).trim();
    if (!nonce.ok) {
      if (text === '0') {
        claim('');
      }
      return;
    }
    const response = await request(config.identityUrl, {
      method: 'POST',
      headers: { 'X-WP-Nonce': text },
    });
    if (!response.ok) {
      return;
    }
    const { marker, payload, signature } = await response.json();
    claim(marker);
    window.Helpdock =
      window.Helpdock ||
      function queue() {
        queue.q = queue.q || [];
        // biome-ignore lint/complexity/noArguments: the queue the widget documents
        queue.q.push(arguments);
      };
    window.Helpdock('identify', { ...payload, signature });
  };

  const marker = cookie();
  claim(marker);
  if (marker === '' || !config.identity) {
    load();
    return;
  }
  identify()
    .catch(() => undefined)
    .then(load);
})();
