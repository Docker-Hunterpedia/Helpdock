import type { FastifyRequest } from 'fastify';
import { bearerTokenOf, verifyAccessToken } from './access-token.js';
import type { SigningKeys } from './signing-keys.js';

/**
 * The refresh family, which is to say the browser, behind an already
 * authorised request. Null for a principal that is not a browser session (the
 * dev header, an api key): no bearer token verifies as nothing, like a bad one.
 */
export const callerFamilyOf = async (
  request: FastifyRequest,
  keys: SigningKeys,
): Promise<string | null> => {
  const claims = await verifyAccessToken(bearerTokenOf(request.headers.authorization) ?? '', keys);
  return claims?.fam ?? null;
};
