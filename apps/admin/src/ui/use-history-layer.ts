import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';

/**
 * A sheet, a choice inside it or the writing screen as one entry of the
 * browser's history (M17-07), so the phone's Back closes the topmost one and
 * ✕ is the same move. The entry keeps the URL and names its layers in
 * `location.state.layers`, which the browser keeps across a reload.
 */
export interface HistoryLayer {
  readonly open: boolean;
  show(): void;
  hide(): void;
}

/**
 * The key of the entry a move has already been made from, shared by every hook:
 * a second press before the router has re-rendered must not move twice.
 */
let movedFrom: string | null = null;

export function layersOf(state: unknown): readonly string[] {
  const layers = (state as { layers?: unknown } | null)?.layers;

  return Array.isArray(layers) ? layers.filter((layer) => typeof layer === 'string') : [];
}

export function useHistoryLayer(key: string): HistoryLayer {
  const location = useLocation();
  const navigate = useNavigate();
  const layers = layersOf(location.state);
  const at = layers.indexOf(key);

  useEffect(() => {
    if (movedFrom !== location.key) {
      movedFrom = null;
    }
  }, [location.key]);

  return {
    open: at !== -1,
    show() {
      if (at !== -1 || movedFrom === location.key) {
        return;
      }
      movedFrom = location.key;
      void navigate(
        { pathname: location.pathname, search: location.search, hash: location.hash },
        { state: { ...(location.state as object | null), layers: [...layers, key] } },
      );
    },
    hide() {
      if (at === -1 || movedFrom === location.key) {
        return;
      }
      movedFrom = location.key;
      // One entry for the top layer; closing a parent takes its choices along.
      void navigate(at - layers.length);
    },
  };
}

/**
 * The choice, or part, open inside a sheet: its own history entry, named
 * `<sheet>/<choice>`, so one hook serves however many the sheet has.
 */
export function useChoiceLayer(sheet: string): {
  readonly choice: string | null;
  show(choice: string): void;
  hide(): void;
} {
  const location = useLocation();
  const navigate = useNavigate();
  const layers = layersOf(location.state);
  const at = layers.findIndex((layer) => layer.startsWith(`${sheet}/`));

  useEffect(() => {
    if (movedFrom !== location.key) {
      movedFrom = null;
    }
  }, [location.key]);

  return {
    choice: at === -1 ? null : (layers[at] as string).slice(sheet.length + 1),
    show(choice) {
      if (at !== -1 || movedFrom === location.key) {
        return;
      }
      movedFrom = location.key;
      void navigate(
        { pathname: location.pathname, search: location.search, hash: location.hash },
        {
          state: {
            ...(location.state as object | null),
            layers: [...layers, `${sheet}/${choice}`],
          },
        },
      );
    },
    hide() {
      if (at === -1 || movedFrom === location.key) {
        return;
      }
      movedFrom = location.key;
      void navigate(at - layers.length);
    },
  };
}

/**
 * Leaves every layer once the window is wide enough for the wider layout, which
 * draws no sheet and would otherwise answer Back with presses nothing shows.
 */
export function useLeaveLayers(wide: boolean): void {
  const location = useLocation();
  const navigate = useNavigate();
  const count = layersOf(location.state).length;

  useEffect(() => {
    if (movedFrom !== location.key) {
      movedFrom = null;
    }
    if (wide && count > 0 && movedFrom !== location.key) {
      movedFrom = location.key;
      void navigate(-count);
    }
  }, [wide, count, location.key, navigate]);
}
