import { describe, expect, it } from 'vitest';
import { PORTAL_FORM_ROUTE } from '../help-center/site/site.controller.js';

describe('PORTAL_FORM_ROUTE', () => {
  // Only the two forms with files take a large multipart body.
  it.each([
    ['/tickets/new', true],
    ['/tickets/HD-1/reply', true],
    ['/tickets/:reference/reply', true],
    ['/hc/0192c3f0-1a2b-7c3d-8e4f-000000000001/tickets/new', true],
    ['/hc/:brandId/tickets/HD-1/reply?lang=ar', true],
    ['/tickets/HD-1/solve', false],
    ['/tickets/HD-1/rating', false],
    ['/tickets', false],
    ['/tickets/HD-1/reply/more', false],
    ['/en/tickets/new', false],
  ])('%s: %s', (url, expected) => {
    expect(PORTAL_FORM_ROUTE.matches(url)).toBe(expected);
  });
});
