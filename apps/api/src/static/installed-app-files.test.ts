import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import type { Env } from '@helpdock/config';
import fastify, { type FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdminSpaController } from './admin-spa.controller.js';
import type { InstallInfoService } from './install-info.service.js';

/**
 * The installed app's static files (M17-06): the manifests, the icons, the
 * offline page and the headers the api serves them with.
 */

const REPOSITORY = path.resolve(import.meta.dirname, '../../../..');
const PUBLIC = path.join(REPOSITORY, 'apps/admin/public');

const text = (file: string): string => readFileSync(path.join(PUBLIC, file), 'utf8');
const board = readFileSync(
  path.join(REPOSITORY, 'docs/design/artboards/AdminInstalledApp.dc.html'),
  'utf8',
);
const tokens = JSON.parse(
  readFileSync(path.join(REPOSITORY, 'packages/ui/tokens.json'), 'utf8'),
) as { semantic: Record<'light' | 'dark', Record<string, string>> };

interface Manifest {
  id: string;
  start_url: string;
  scope: string;
  display: string;
  name: string;
  short_name: string;
  lang: string;
  dir: string;
  theme_color: string;
  background_color: string;
  icons: { src: string; sizes: string; purpose: string }[];
  shortcuts: { name: string; url: string }[];
  launch_handler?: unknown;
}

const manifestOf = (file: string): Manifest => JSON.parse(text(file)) as Manifest;

describe.each([
  ['manifest.webmanifest', 'en', 'ltr', ['My open', 'Unassigned', 'New ticket']],
  ['manifest.ar.webmanifest', 'ar', 'rtl', ['المفتوحة لي', 'غير المسندة', 'تذكرة جديدة']],
])('%s', (file, lang, dir, shortcutNames) => {
  const manifest = manifestOf(file);

  it('describes one standalone app in its language', () => {
    expect(manifest).toMatchObject({
      id: '/',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      name: 'Helpdock',
      short_name: 'Helpdock',
      lang,
      dir,
      theme_color: tokens.semantic.light['bg.canvas'],
      background_color: tokens.semantic.light['bg.canvas'],
    });
    // A shortcut must not reload a window where somebody is writing.
    expect(manifest.launch_handler).toBeUndefined();
  });

  it('names the shortcuts as the board does, at the agreed addresses', () => {
    for (const name of shortcutNames) {
      expect(board).toContain(`>${name}<`);
    }
    expect(manifest.shortcuts.map(({ name, url }) => [name, url])).toEqual([
      [shortcutNames[0], '/tickets?shortcut=my-open'],
      [shortcutNames[1], '/tickets?shortcut=unassigned'],
      [shortcutNames[2], '/tickets?shortcut=new'],
    ]);
  });

  it('lists icons that exist at the sizes it states, one of them maskable', async () => {
    for (const icon of manifest.icons) {
      const { width, height, format } = await sharp(path.join(PUBLIC, icon.src)).metadata();
      expect([`${width}x${height}`, format], icon.src).toEqual([icon.sizes, 'png']);
    }
    expect(manifest.icons.map((icon) => `${icon.sizes} ${icon.purpose}`)).toEqual([
      '192x192 any',
      '512x512 any',
      '512x512 maskable',
    ]);
  });
});

describe('the other icons', () => {
  it('gives iOS a 180 pixel icon without transparency', async () => {
    const icon = await sharp(path.join(PUBLIC, 'icons/apple-touch-icon.png')).metadata();

    expect([icon.width, icon.height, icon.hasAlpha]).toEqual([180, 180, false]);
  });

  it('draws the notification badge in white alone, on transparency', async () => {
    const { data, info } = await sharp(path.join(PUBLIC, 'icons/badge.png'))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const opaque = new Set<string>();
    let transparent = 0;
    for (let at = 0; at < data.length; at += info.channels) {
      if (data[at + 3] === 255) {
        opaque.add(data.subarray(at, at + 3).join(','));
      } else if (data[at + 3] === 0) {
        transparent += 1;
      }
    }

    expect([...opaque]).toEqual(['255,255,255']);
    expect(transparent).toBeGreaterThan(0);
  });
});

describe('the admin document', () => {
  const html = readFileSync(path.join(REPOSITORY, 'apps/admin/index.html'), 'utf8');

  it('links the manifest of the language the page starts in, before fetching either', () => {
    expect(html).toContain('<link rel="manifest" />');
    expect(html.indexOf('<link rel="manifest"')).toBeLessThan(html.indexOf('<script>'));
    expect(html).toContain(
      "locale === 'ar' ? '/manifest.ar.webmanifest' : '/manifest.webmanifest'",
    );
  });

  it('colours the window with the canvas of each theme', () => {
    for (const mode of ['light', 'dark'] as const) {
      expect(html).toContain(
        `media="(prefers-color-scheme: ${mode})" content="${tokens.semantic[mode]['bg.canvas']}"`,
      );
    }
  });
});

describe('the offline page', () => {
  it('says what the board says, in both languages and both cases', () => {
    const script = text('offline.js');
    const offlineFrames = board.slice(board.indexOf('en · offline'));
    const sentences = [...offlineFrames.matchAll(/<(h1|p)[^>]*>([^<]+)<\/\1>/g)].map(
      (match) => match[2],
    );

    expect(sentences).toHaveLength(8);
    for (const sentence of [...sentences, 'Try again', 'إعادة المحاولة']) {
      expect(script).toContain(`'${sentence}'`);
    }
  });

  it('carries no inline code, which its policy would refuse', () => {
    const page = text('offline.html');

    expect(page).not.toMatch(/<script(?![^>]*\bsrc=)/);
    expect(page).not.toMatch(/<style|\sstyle=|\son\w+=/);
  });

  it('changes the worker whenever its own files change, so the stored copy is replaced', () => {
    const digest = createHash('sha256')
      .update(['offline.html', 'offline.css', 'offline.js'].map(text).join(''))
      .digest('hex')
      .slice(0, 8);

    expect(text('sw.js')).toContain(`'helpdock-offline-${digest}'`);
  });
});

describe('how the api serves them', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = fastify();
    await app.register(fastifyStatic, { root: PUBLIC, serve: false });
    const controller = new AdminSpaController(
      PUBLIC,
      { appName: async () => 'Helpdock' } as InstallInfoService,
      {
        S3_ENDPOINT: 'https://s3.example.com',
        S3_BUCKET: 'helpdock',
        S3_FORCE_PATH_STYLE: false,
      } as Env,
    );
    // The SPA's catch-all: whatever no other route answers.
    app.setNotFoundHandler((request, reply) => controller.serve(request, reply));
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['/sw.js', /javascript/, "default-src 'none'; connect-src 'self'; img-src 'self'"],
    ['/manifest.webmanifest', /^application\/manifest\+json/, undefined],
    ['/manifest.ar.webmanifest', /^application\/manifest\+json/, undefined],
    ['/offline.html', /^text\/html/, expect.stringContaining("script-src 'self'")],
    ['/offline.css', /^text\/css/, undefined],
    ['/offline.js', /javascript/, undefined],
  ])('answers %s to be revalidated, with its type and policy', async (url, type, policy) => {
    const response = await app.inject({ method: 'GET', url });

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-cache');
    expect(response.headers['content-type']).toMatch(type);
    expect(response.headers['content-security-policy']).toEqual(policy);
  });
});
