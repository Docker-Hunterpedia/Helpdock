/**
 * Which of this browser's subscriptions the api knows it by. Per browser, so
 * the key is in this browser's storage; the id is not a secret.
 */
export const PUSH_SUBSCRIPTION_STORAGE = 'helpdock.push.subscriptionId';

export const readPushSubscriptionId = (): string | null => {
  try {
    return window.localStorage.getItem(PUSH_SUBSCRIPTION_STORAGE);
  } catch {
    return null;
  }
};

export const storePushSubscriptionId = (id: string | null): void => {
  try {
    if (id === null) {
      window.localStorage.removeItem(PUSH_SUBSCRIPTION_STORAGE);
    } else {
      window.localStorage.setItem(PUSH_SUBSCRIPTION_STORAGE, id);
    }
  } catch {
    // A browser that refuses storage still gets push; it just forgets which
    // row is its own and offers "Turn on" again next time.
  }
};
