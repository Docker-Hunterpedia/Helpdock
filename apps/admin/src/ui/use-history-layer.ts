import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';

/**
 * A sheet, a choice inside it or the writing screen as one entry of the
 * browser's history (M17-07), so the phone's Back closes the topmost one and
 * ✕ is the same move. The entry keeps the URL and names its layers in
 * `location.state.layers`, with the page load that made them: what a layer
 * showed is held in memory, so after a reload it is not drawn again.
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

interface LayerState {
  readonly layers?: unknown;
  readonly load?: unknown;
}

/** Tells this page load from the one before a reload or a restored tab. */
const pageLoad = (): number => performance.timeOrigin;

const namedIn = (state: LayerState | null): readonly string[] =>
  Array.isArray(state?.layers) ? state.layers.filter((layer) => typeof layer === 'string') : [];

export function layersOf(state: unknown): readonly string[] {
  const held = state as LayerState | null;

  return held?.load === pageLoad() ? namedIn(held) : [];
}

/**
 * Called once as the app starts. An entry left on a layer by an earlier page
 * load is made the plain screen, then the entries its layers added are stepped
 * back over, as far as this app's own history goes (`idx` is the router's).
 */
export function leaveLoadedLayers(history: Pick<History, 'state' | 'replaceState' | 'go'>): void {
  const state = history.state as { idx?: number; usr?: LayerState | null } | null;
  const held = state?.usr;
  const count = namedIn(held ?? null).length;
  if (!held || count === 0) {
    return;
  }
  const { layers: _layers, load: _load, ...rest } = held;
  history.replaceState({ ...state, usr: rest }, '');
  if ((state?.idx ?? 0) >= count) {
    history.go(-count);
  }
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
        {
          state: {
            ...(location.state as object | null),
            layers: [...layers, key],
            load: pageLoad(),
          },
        },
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
            load: pageLoad(),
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
 * Leaves every layer as the window grows wide enough for the wider layout, whose
 * tickets draw no sheet and would otherwise answer Back with presses nothing
 * shows. Only as it grows: the You page opens its sheets in a wide window too.
 */
export function useLeaveLayers(wide: boolean): void {
  const location = useLocation();
  const navigate = useNavigate();
  const count = layersOf(location.state).length;
  const wasWide = useRef(wide);
  const leaving = useRef(false);

  useEffect(() => {
    if (wide !== wasWide.current) {
      wasWide.current = wide;
      leaving.current = wide;
    }
    if (movedFrom !== location.key) {
      movedFrom = null;
    }
    if (count === 0) {
      leaving.current = false;
    } else if (leaving.current && movedFrom !== location.key) {
      leaving.current = false;
      movedFrom = location.key;
      void navigate(-count);
    }
  }, [wide, count, location.key, navigate]);
}
