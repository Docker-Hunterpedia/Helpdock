/**
 * Draws the installed app's PNG icons (M17-06) from `public/favicon.svg`, so the
 * mark has one source. The PNGs are committed; run this after changing the mark:
 * `node apps/admin/scripts/generate-app-icons.ts`.
 */
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import type Sharp from 'sharp';

// `sharp` is the api's dependency (it re-encodes uploads); the admin has none.
const sharp = createRequire(new URL('../../api/package.json', import.meta.url))(
  'sharp',
) as typeof Sharp;

const publicDirectory = path.resolve(import.meta.dirname, '../public');
const out = path.join(publicDirectory, 'icons');

const favicon = await readFile(path.join(publicDirectory, 'favicon.svg'), 'utf8');
const ground = /<rect[^>]*fill="(#[0-9A-Fa-f]{6})"/.exec(favicon)?.[1];
const mark = /<path d="([^"]+)"/.exec(favicon)?.[1];
if (ground === undefined || mark === undefined) {
  throw new Error('favicon.svg no longer has the ground and the mark this script reads');
}

const svg = (size: number, content: string): Buffer =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32">${content}</svg>`,
  );

const square = `<rect width="32" height="32" fill="${ground}"/>`;
/** The mark scaled about the centre, so a platform's mask has room around it. */
const scaled = (factor: number, fill: string): string =>
  `<path transform="translate(16 16) scale(${factor}) translate(-16 -16)" d="${mark}" fill="${fill}"/>`;

const png = (source: Buffer, name: string): Promise<unknown> =>
  sharp(source).png().toFile(path.join(out, name));

await mkdir(out, { recursive: true });
for (const size of [192, 512]) {
  await png(
    await sharp(Buffer.from(favicon), { density: (72 * size) / 32 })
      .resize(size, size)
      .png()
      .toBuffer(),
    `icon-${size}.png`,
  );
}
// A mask may cut everything outside a circle of 40% of the width.
await png(svg(512, `${square}${scaled(0.9, '#FFFFFF')}`), 'icon-maskable-512.png');
// iOS paints transparency black and rounds the corners itself.
await sharp(svg(180, `${square}${scaled(1, '#FFFFFF')}`))
  .flatten({ background: ground })
  .removeAlpha()
  .png()
  .toFile(path.join(out, 'apple-touch-icon.png'));
// Android draws the badge from its alpha channel alone.
await png(svg(96, scaled(1.6, '#FFFFFF')), 'badge.png');
