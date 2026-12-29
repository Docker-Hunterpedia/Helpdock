/**
 * Where to fetch the SSE chunk from after a failed download. Chromium keeps the
 * failure for that URL and answers every later `import()` with it, so the next
 * attempt needs another one; its error message is the only place the built
 * URL is told, and each retry adds another `?`. Undefined when the error names none: WebKit does not, and asks again
 * by itself.
 */
export const sseRetryUrl = (error: unknown): string | undefined =>
  /\S+js\?*/.exec(error as string)?.[0].concat('?');
