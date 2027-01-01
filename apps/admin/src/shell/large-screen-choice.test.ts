import { afterEach, describe, expect, it, vi } from 'vitest';
import { readOpenAnyway, storeOpenAnyway } from './large-screen-choice.js';

describe('the "open it here anyway" choice', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  it('is off until it is made, and then kept for the tab', () => {
    expect(readOpenAnyway()).toBe(false);

    storeOpenAnyway();

    expect(readOpenAnyway()).toBe(true);
  });

  it('reads as off, without throwing, where storage refuses', () => {
    const refuse = (): never => {
      throw new Error('blocked');
    };
    vi.stubGlobal('sessionStorage', { getItem: refuse, setItem: refuse });

    expect(() => {
      storeOpenAnyway();
    }).not.toThrow();
    expect(readOpenAnyway()).toBe(false);
  });
});
