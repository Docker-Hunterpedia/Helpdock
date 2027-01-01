import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  adminContentSecurityPolicy,
  assetContentSecurityPolicy,
  inlineScriptHashes,
} from './content-security-policy.js';

const sha256 = (script: string): string =>
  `'sha256-${createHash('sha256').update(script, 'utf8').digest('base64')}'`;

describe('inlineScriptHashes', () => {
  it('hashes the body of an inline script exactly as a browser would', () => {
    const body = "document.documentElement.lang = 'ar';";

    expect(inlineScriptHashes(`<html><head><script>${body}</script></head></html>`)).toEqual([
      sha256(body),
    ]);
  });

  it('skips a script that loads a file, which has no body to hash', () => {
    expect(
      inlineScriptHashes('<script type="module" src="/assets/index-Abc1.js"></script>'),
    ).toEqual([]);
  });

  it('hashes every inline script, in document order', () => {
    const html = '<script>one();</script><script src="/a.js"></script><script>two();</script>';

    expect(inlineScriptHashes(html)).toEqual([sha256('one();'), sha256('two();')]);
  });
});

describe('the installed app’s policies (M17-06)', () => {
  const directives = (policy: string): string[] => policy.split('; ');

  it('lets the admin register its worker and read its manifest from its own origin', () => {
    const admin = directives(adminContentSecurityPolicy('<html></html>'));

    expect(admin).toContain("worker-src 'self'");
    expect(admin).toContain("manifest-src 'self'");
  });

  it('lets the worker reach its own origin only', () => {
    expect(directives(assetContentSecurityPolicy('sw.js') ?? '')).toEqual([
      "default-src 'none'",
      "connect-src 'self'",
      "img-src 'self'",
    ]);
  });

  it('gives the offline page its own files and no inline code', () => {
    const policy = assetContentSecurityPolicy('offline.html') ?? '';

    expect(directives(policy)).toEqual(
      expect.arrayContaining([
        "default-src 'none'",
        "script-src 'self'",
        "style-src 'self'",
        "font-src 'self'",
        "frame-ancestors 'none'",
      ]),
    );
    expect(policy).not.toContain('unsafe');
  });

  it('leaves every other file under the api’s own policy', () => {
    expect(assetContentSecurityPolicy('favicon.svg')).toBeUndefined();
  });
});

describe('adminContentSecurityPolicy', () => {
  const policy = adminContentSecurityPolicy('<script>boot();</script>');
  const directive = (name: string): string =>
    policy.split('; ').find((entry) => entry.startsWith(`${name} `)) ?? '';

  it('admits the inline script by hash rather than by unsafe-inline', () => {
    expect(directive('script-src')).toBe(`script-src 'self' ${sha256('boot();')}`);
    expect(directive('script-src')).not.toContain('unsafe-inline');
  });

  it('keeps everything the SPA needs to its own origin', () => {
    expect(directive('default-src')).toBe("default-src 'none'");
    expect(directive('connect-src')).toBe("connect-src 'self'");
    expect(directive('font-src')).toBe("font-src 'self'");
    expect(directive('frame-ancestors')).toBe("frame-ancestors 'none'");
    expect(directive('base-uri')).toBe("base-uri 'none'");
  });

  it('keeps an older external build usable while it has no nonce marker', () => {
    expect(directive('style-src')).toBe("style-src 'self' 'unsafe-inline'");
  });

  it('admits only Emotion styles carrying this response nonce', () => {
    const withNonce = adminContentSecurityPolicy('<script>boot();</script>', undefined, 'fresh');
    const style = withNonce.split('; ').find((entry) => entry.startsWith('style-src '));

    expect(style).toBe("style-src 'self' 'nonce-fresh'");
    expect(style).not.toContain('unsafe-inline');
  });

  it('leaves no trailing space when the document has no inline script', () => {
    expect(adminContentSecurityPolicy('<html></html>')).toContain("script-src 'self';");
  });

  it('lets media play from the bucket and nowhere else (M6-03)', () => {
    expect(directive('media-src')).toBe("media-src 'self'");
    expect(adminContentSecurityPolicy('', 'https://helpdock.s3.example.com')).toContain(
      "media-src 'self' https://helpdock.s3.example.com;",
    );
  });

  it('lets the browser PUT uploads to the bucket and show its images (M1-10)', () => {
    const withBucket = adminContentSecurityPolicy('', 'https://helpdock.s3.example.com');
    expect(withBucket).toContain("connect-src 'self' https://helpdock.s3.example.com;");
    expect(withBucket).toContain("img-src 'self' data: https://helpdock.s3.example.com;");
  });
});
