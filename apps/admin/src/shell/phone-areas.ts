import { ROUTES } from '../app/route-paths.js';
import { settingsEntryAt } from './settings-nav.js';

/**
 * What the shell does with a path below 600 px (M17-07): which pages ask for a
 * larger screen, which get the shell's header, and which bottom bar destination
 * they belong to. Pure, so each rule is tested without a screen.
 */

export type LargeScreenArea = 'settings' | 'helpCenter' | 'reports';

export type BottomTab = 'tickets' | 'search' | 'notifications' | 'you';

const within = (pathname: string, path: string): boolean =>
  pathname === path || pathname.startsWith(`${path}/`);

/**
 * The area made for a computer the path is in, or null. Your own account is
 * never one, and neither are the two paths that only redirect: `/settings`
 * alone, and `/help-center/open`.
 */
export function largeScreenAreaAt(pathname: string): LargeScreenArea | null {
  const path = pathname.replace(/(.)\/$/, '$1');

  if (within(path, ROUTES.reports)) return 'reports';
  if (within(path, ROUTES.helpCenter)) {
    return path === ROUTES.helpCenterOpen ? null : 'helpCenter';
  }
  if (within(path, ROUTES.settings)) {
    return path === ROUTES.settings || within(path, ROUTES.myAccount) ? null : 'settings';
  }

  return null;
}

/** Pages that draw their own phone header, or none at all. */
const OWN_HEADER = [
  ROUTES.tickets,
  ROUTES.search,
  ROUTES.notifications,
  ROUTES.you,
  ROUTES.helpCenterOpen,
];

export interface ShellHeader {
  /** `namespace:key` of the title. */
  readonly titleKey: string;
  readonly backTo: string;
}

/** The header the shell draws over a page that has none of its own, or null. */
export function shellHeaderAt(pathname: string): ShellHeader | null {
  if (pathname === '/' || OWN_HEADER.some((path) => within(pathname, path))) {
    return null;
  }

  const area = largeScreenAreaAt(pathname);
  if (area !== null) {
    return { titleKey: `admin:nav.${area}`, backTo: ROUTES.you };
  }
  if (within(pathname, ROUTES.contacts)) {
    const list = pathname === ROUTES.contacts || pathname === ROUTES.contactsAccounts;
    return { titleKey: 'admin:nav.contacts', backTo: list ? ROUTES.you : ROUTES.contacts };
  }
  if (within(pathname, ROUTES.settings)) {
    return {
      titleKey: settingsEntryAt(pathname)?.labelKey ?? 'admin:nav.settings',
      backTo: ROUTES.you,
    };
  }

  return { titleKey: 'admin:notFound.title', backTo: ROUTES.tickets };
}

/** The destination marked in the bottom bar; everything reached from You is You's. */
export function bottomTabAt(pathname: string): BottomTab {
  if (pathname === '/' || within(pathname, ROUTES.tickets)) return 'tickets';
  if (within(pathname, ROUTES.search)) return 'search';
  if (within(pathname, ROUTES.notifications)) return 'notifications';

  return 'you';
}
