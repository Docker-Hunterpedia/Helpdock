/**
 * `text` without the slashes at its end. A loop, not `/\/+$/`: that expression
 * takes quadratic time on a long run of slashes followed by anything else.
 */
export const withoutTrailingSlashes = (text: string): string => {
  let end = text.length;
  while (end > 0 && text[end - 1] === '/') {
    end -= 1;
  }
  return text.slice(0, end);
};
