import { describe, expect, it } from 'vitest';
import { isManifest, renameManifest } from './web-manifest.js';

const built = JSON.stringify({
  id: '/',
  name: 'Helpdock',
  short_name: 'Helpdock',
  shortcuts: [{ name: 'New ticket', url: '/tickets?shortcut=new' }],
});

describe('renameManifest (M17-11)', () => {
  it.each([
    'Acme Support',
    'The "best" desk \\ 1',
    '</script><script>alert(1)</script>',
    'دعم أكمي',
    'Help 👩‍💻',
    "$& $' $1",
  ])('names the app %s and changes nothing else', (name) => {
    expect(JSON.parse(renameManifest(built, name))).toEqual({
      ...JSON.parse(built),
      name,
      short_name: name,
    });
  });

  it('knows the two manifests and no other file', () => {
    expect(['manifest.webmanifest', 'manifest.ar.webmanifest'].every(isManifest)).toBe(true);
    expect(isManifest('sw.js')).toBe(false);
  });
});
