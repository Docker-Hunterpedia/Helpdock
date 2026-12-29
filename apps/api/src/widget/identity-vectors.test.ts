import { readFileSync } from 'node:fs';
import { canonicalIdentityJson, signedIdentityPayloadSchema } from '@helpdock/schemas';
import { describe, expect, it } from 'vitest';
import { checkSignedIdentity } from './visitor-credential.js';

// The same file the WordPress plugin's PHPUnit suite reads (ADR 0062), so a
// change to the signed bytes on either side fails in the same pull request.
const vectors = JSON.parse(
  readFileSync(
    new URL('../../../../integrations/wordpress/tests/vectors/identity.json', import.meta.url),
    'utf8',
  ),
) as {
  secret: string;
  cases: { title: string; input: unknown; canonical: string; signature: string }[];
};

describe('the signed identity vectors shared with the WordPress plugin', () => {
  it.each(vectors.cases)('$title', ({ input, canonical, signature }) => {
    // Parsed as the session route parses it: that is what the server signs.
    const payload = signedIdentityPayloadSchema.parse(input);

    expect(canonicalIdentityJson(payload)).toBe(canonical);
    expect(
      checkSignedIdentity({ payload, signature }, vectors.secret, new Date(payload.ts * 1000)),
    ).toBe('valid');
  });
});
