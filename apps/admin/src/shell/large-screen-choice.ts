/**
 * "Open it here anyway": one choice for every area made for a computer, kept
 * until the tab or the installed app closes. Storage can refuse (a private
 * window, blocked site data); the choice then lasts as long as the shell does.
 */
export const OPEN_ANYWAY_KEY = 'helpdock.admin.openAnyway';

export function readOpenAnyway(): boolean {
  try {
    return globalThis.sessionStorage?.getItem(OPEN_ANYWAY_KEY) === '1';
  } catch {
    return false;
  }
}

export function storeOpenAnyway(): void {
  try {
    globalThis.sessionStorage?.setItem(OPEN_ANYWAY_KEY, '1');
  } catch {
    // Nothing to keep it in.
  }
}
