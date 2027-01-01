import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useVisualViewport } from './use-visual-viewport.js';

/** What of the screen the writing screen may fill. */

const viewport = (measure: { height: number; offsetTop: number; scale: number }) => {
  vi.stubGlobal('visualViewport', {
    ...measure,
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  vi.stubGlobal('innerHeight', 844);

  return renderHook(() => useVisualViewport(true)).result.current;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useVisualViewport', () => {
  it.each([
    ['the keyboard is up', { height: 500, offsetTop: 10, scale: 1 }, { height: 500, top: 10 }],
    ['somebody zoomed in', { height: 422, offsetTop: 200, scale: 2 }, { height: 844, top: 0 }],
    [
      'zoomed with the keyboard up',
      { height: 250, offsetTop: 90, scale: 2 },
      { height: 500, top: 0 },
    ],
  ])('fills what is left when %s', (_case, measure, expected) => {
    expect(viewport(measure)).toEqual(expected);
  });
});
