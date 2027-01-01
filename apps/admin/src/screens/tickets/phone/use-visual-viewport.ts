import { useEffect, useState } from 'react';

/**
 * What of the screen is visible, which is less than `100dvh` while iPhone's
 * keyboard covers the bottom of the page. `null` where the browser cannot say.
 * Zooming shrinks the visual viewport too, and must not shrink the screen, so
 * the size is taken back to what it would be without the zoom.
 */
export function useVisualViewport(active: boolean): { height: number; top: number } | null {
  const [box, setBox] = useState<{ height: number; top: number } | null>(null);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!active || viewport === null || viewport === undefined) {
      setBox(null);
      return;
    }
    const read = (): void => {
      const zoomed = viewport.scale > 1.01;
      setBox({
        height: Math.round(viewport.height * viewport.scale),
        // Zoomed, the offset follows the reader's panning, not the keyboard.
        top: zoomed ? 0 : viewport.offsetTop,
      });
    };
    read();
    viewport.addEventListener('resize', read);
    viewport.addEventListener('scroll', read);

    return () => {
      viewport.removeEventListener('resize', read);
      viewport.removeEventListener('scroll', read);
    };
  }, [active]);

  return box;
}
