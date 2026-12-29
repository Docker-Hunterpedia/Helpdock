import { describe, expect, it } from 'vitest';
import { withoutTrailingSlashes } from './trailing-slashes.js';

describe('withoutTrailingSlashes', () => {
  it.each([
    ['https://shop.example.com', 'https://shop.example.com'],
    ['https://shop.example.com/store//', 'https://shop.example.com/store'],
    ['/a//b/', '/a//b'],
    ['///', ''],
    ['', ''],
  ])('reads %j as %j', (text, trimmed) => {
    expect(withoutTrailingSlashes(text)).toBe(trimmed);
  });
});
