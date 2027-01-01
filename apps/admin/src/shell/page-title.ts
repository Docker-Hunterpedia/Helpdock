import { useEffect } from 'react';
import { readPublicInstallInfo, useAppName } from '../install/public-info.js';

/**
 * `<page> · <app>`, so a tab, a window or a history entry says where it is. The
 * app is the install's own name (M17-11), "Helpdock" when it has none.
 */
export const pageTitle = (
  page: string | undefined,
  appName: string = readPublicInstallInfo().appName,
): string => (page === undefined || page.trim() === '' ? appName : `${page.trim()} · ${appName}`);

/** Sets the browser tab title for the page on screen. */
export function usePageTitle(page: string | undefined): void {
  const appName = useAppName();

  useEffect(() => {
    document.title = pageTitle(page, appName);
  }, [page, appName]);
}
