import { describe, expect, it } from 'vitest';
import { readPublicInstallInfo, writeAppName } from './public-info.js';

const documentWith = (head: string): Document =>
  new DOMParser().parseFromString(`<html><head>${head}</head><body></body></html>`, 'text/html');

describe('readPublicInstallInfo', () => {
  it('reads what the api rendered into the page', () => {
    const doc = documentWith(
      '<meta name="helpdock:primary-domain" content="support.helpdock.com" />' +
        '<meta name="helpdock:brand-count" content="3" />' +
        '<meta name="helpdock:install-state" content="fresh" />' +
        '<meta name="helpdock:version" content="1.2.3" />' +
        '<meta name="helpdock:setup-key-required" content="true" />' +
        '<meta name="helpdock:app-name" content="Acme Support" />',
    );

    expect(readPublicInstallInfo(doc)).toEqual({
      primaryDomain: 'support.helpdock.com',
      brandCount: 3,
      installState: 'fresh',
      version: '1.2.3',
      setupKeyRequired: true,
      appName: 'Acme Support',
    });
  });

  it.each(['0', '-1', 'many', ''])(
    'treats %s as a single brand, so the caption never claims a count it does not have',
    (content) => {
      const doc = documentWith(`<meta name="helpdock:brand-count" content="${content}" />`);

      expect(readPublicInstallInfo(doc).brandCount).toBe(1);
    },
  );

  it('falls back to the host it is served from when the tag is missing', () => {
    expect(readPublicInstallInfo(documentWith('')).primaryDomain).toBe(location.hostname);
  });

  it.each(['', 'half', 'FRESH'])(
    'treats an install state of %j as configured, never as an install to claim',
    (content) => {
      const doc = documentWith(`<meta name="helpdock:install-state" content="${content}" />`);

      // A build served from somewhere else, or a tag a proxy stripped, must
      // land on sign-in rather than offer to create an owner.
      expect(readPublicInstallInfo(doc).installState).toBe('configured');
    },
  );

  it.each(['', 'false', 'TRUE', 'yes'])(
    'treats a setup-key tag of %j as not asking for one',
    (content) => {
      const doc = documentWith(`<meta name="helpdock:setup-key-required" content="${content}" />`);

      expect(readPublicInstallInfo(doc).setupKeyRequired).toBe(false);
    },
  );

  it('reports no version rather than a wrong one when the tag is missing', () => {
    expect(readPublicInstallInfo(documentWith('')).version).toBe('');
  });

  it('calls the app Helpdock when the tag is missing (M17-11)', () => {
    expect(readPublicInstallInfo(documentWith('')).appName).toBe('Helpdock');
  });

  it('writes a saved name where the admin and iOS read it (M17-11)', () => {
    const doc = documentWith(
      '<meta name="helpdock:app-name" content="Helpdock" />' +
        '<meta name="apple-mobile-web-app-title" content="Helpdock" />',
    );
    const content = () => [...doc.querySelectorAll('meta')].map((meta) => meta.content);

    writeAppName('Acme Support', doc);
    expect(content()).toEqual(['Acme Support', 'Acme Support']);

    writeAppName('', doc);
    expect(content()).toEqual(['Helpdock', 'Helpdock']);
  });
});
