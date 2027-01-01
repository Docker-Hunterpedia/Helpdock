import { describe, expect, it } from 'vitest';
import { bottomTabAt, largeScreenAreaAt, shellHeaderAt } from './phone-areas.js';

describe('largeScreenAreaAt', () => {
  it.each([
    ['/settings/brand/general', 'settings'],
    ['/settings/install/system/', 'settings'],
    ['/help-center', 'helpCenter'],
    ['/help-center/articles/a1', 'helpCenter'],
    ['/reports', 'reports'],
  ])('asks for a larger screen on %s', (pathname, area) => {
    expect(largeScreenAreaAt(pathname)).toBe(area);
  });

  it.each([
    '/settings',
    '/settings/',
    '/settings/account',
    '/settings/account/security',
    '/help-center/open',
    '/tickets/t1',
    '/contacts/c1',
    '/reportsx',
  ])('leaves %s open', (pathname) => {
    expect(largeScreenAreaAt(pathname)).toBeNull();
  });
});

describe('shellHeaderAt', () => {
  it.each(['/', '/tickets', '/tickets/t1', '/search', '/notifications', '/you'])(
    'draws no header of the shell on %s',
    (pathname) => {
      expect(shellHeaderAt(pathname)).toBeNull();
    },
  );

  it.each([
    ['/contacts', 'admin:nav.contacts', '/you'],
    ['/contacts/accounts', 'admin:nav.contacts', '/you'],
    ['/contacts/c1', 'admin:nav.contacts', '/contacts'],
    ['/settings/account/profile', 'me:account.tabs.profile', '/you'],
    ['/settings/brand/general', 'admin:nav.settings', '/you'],
    ['/nowhere', 'admin:notFound.title', '/tickets'],
  ])('heads %s with %s, back to %s', (pathname, titleKey, backTo) => {
    expect(shellHeaderAt(pathname)).toEqual({ titleKey, backTo });
  });
});

describe('bottomTabAt', () => {
  it.each([
    ['/tickets', 'tickets'],
    ['/search', 'search'],
    ['/notifications', 'notifications'],
    ['/you', 'you'],
    ['/contacts', 'you'],
    ['/settings/account/profile', 'you'],
  ])('marks %s as %s', (pathname, tab) => {
    expect(bottomTabAt(pathname)).toBe(tab);
  });
});
