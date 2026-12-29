import { describe, expect, it } from 'vitest';
import { sseRetryUrl } from './sse-retry-url.js';

describe('the address an SSE chunk is fetched from again', () => {
  const chunk = 'https://help.example.com/widget/chunks/sse-AbC123.js';

  it.each([
    ['its first failure', chunk, `${chunk}?`],
    ['a later one', `${chunk}?`, `${chunk}??`],
  ])('is a new one after %s', (_, failed, next) => {
    const error = new TypeError(`Failed to fetch dynamically imported module: ${failed}`);

    expect(sseRetryUrl(error)).toBe(next);
  });

  it('is unknown when the error names none, as WebKit words it', () => {
    expect(sseRetryUrl(new TypeError('Importing a module script failed.'))).toBeUndefined();
  });
});
