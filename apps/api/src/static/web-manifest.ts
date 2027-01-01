/** The installed app's manifests (M17-06), one per admin language. */
const MANIFEST_FILES: ReadonlySet<string> = new Set([
  'manifest.webmanifest',
  'manifest.ar.webmanifest',
]);

export const isManifest = (relativePath: string): boolean => MANIFEST_FILES.has(relativePath);

/**
 * The built manifest under the install's own name (M17-11). Only `name` and
 * `short_name` change: `id` above all has to stay, or an installed app would
 * become a second one. Parsed and serialised, so no name can break the JSON.
 */
export const renameManifest = (manifest: string, appName: string): string =>
  JSON.stringify({
    ...(JSON.parse(manifest) as Record<string, unknown>),
    name: appName,
    short_name: appName,
  });
