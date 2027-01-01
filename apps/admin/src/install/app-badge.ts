/**
 * The number on the installed app's icon (Badging API). Not every browser has
 * it, and one that does may refuse until notifications are allowed; either way
 * the bell still says it, so a failure is silent.
 */
export function showAppBadge(count: number): void {
  const badging = navigator as Partial<Pick<Navigator, 'setAppBadge' | 'clearAppBadge'>>;
  try {
    const done = count > 0 ? badging.setAppBadge?.(count) : badging.clearAppBadge?.();
    done?.catch(() => undefined);
  } catch {
    // The same refusal, thrown rather than rejected.
  }
}
