import { Box, Button, Typography } from '@mui/material';
import { RefreshCw } from 'lucide-react';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useT } from '../app/i18n.js';
import { useSemanticTokens } from '../app/tokens.js';
import { readPublicInstallInfo } from './public-info.js';
import {
  fetchServedVersion,
  isOtherVersion,
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_CHECK_MINIMUM_GAP_MS,
  updateChecksEnabled,
} from './update-check.js';

/**
 * Custom property holding the strip's height, so a screen that fills the
 * viewport (`calc(100dvh - var(--hd-strip, 0px))`) still fits under it.
 */
export const STRIP_HEIGHT_PROPERTY = '--hd-strip';

const CheckContext = createContext<() => void>(() => undefined);

/** Asks now whether the server was updated; at most once a minute is answered. */
export const useCheckForUpdate = (): (() => void) => useContext(CheckContext);

/**
 * The UpdateStrip (DESIGN §6.3, `Admin/InstalledApp`) above the whole app, and
 * the checks that raise it: a window coming back into view, every 30 minutes,
 * and whatever calls {@link useCheckForUpdate}. Only Reload reloads.
 */
export function UpdateProvider({
  children,
  enabled = updateChecksEnabled(),
  running,
  fetchVersion = fetchServedVersion,
  reload = () => {
    window.location.reload();
  },
}: {
  readonly children: ReactNode;
  readonly enabled?: boolean;
  readonly running?: string;
  readonly fetchVersion?: () => Promise<string>;
  readonly reload?: () => void;
}): ReactNode {
  const own = useMemo(() => running ?? readPublicInstallInfo().version, [running]);
  const [updated, setUpdated] = useState(false);
  const last = useRef(Number.NEGATIVE_INFINITY);
  const fetcher = useRef(fetchVersion);
  fetcher.current = fetchVersion;

  const check = useCallback(() => {
    if (!enabled || Date.now() - last.current < UPDATE_CHECK_MINIMUM_GAP_MS) {
      return;
    }
    last.current = Date.now();
    fetcher.current().then(
      (served) => {
        if (isOtherVersion(own, served)) {
          setUpdated(true);
        }
      },
      // Offline, or a server mid-restart: the next check asks again.
      () => undefined,
    );
  }, [enabled, own]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') {
        check();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(check, UPDATE_CHECK_INTERVAL_MS);

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [enabled, check]);

  return (
    <CheckContext.Provider value={check}>
      {/* Mounted before it has anything to say, so a screen reader hears it arrive. */}
      {enabled ? <UpdateStrip updated={updated} onReload={reload} /> : null}
      {children}
    </CheckContext.Provider>
  );
}

function UpdateStrip({
  updated,
  onReload,
}: {
  readonly updated: boolean;
  readonly onReload: () => void;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const observer = useRef<ResizeObserver | null>(null);

  const measure = useCallback((node: HTMLDivElement | null) => {
    observer.current?.disconnect();
    const root = document.documentElement;
    if (node === null) {
      root.style.removeProperty(STRIP_HEIGHT_PROPERTY);
      return;
    }
    const apply = (): void => {
      root.style.setProperty(STRIP_HEIGHT_PROPERTY, `${node.offsetHeight}px`);
    };
    apply();
    observer.current = new ResizeObserver(apply);
    observer.current.observe(node);
  }, []);

  return (
    <Box
      ref={measure}
      role="status"
      sx={{ position: 'sticky', insetBlockStart: 0, zIndex: (theme) => theme.zIndex.appBar }}
    >
      {updated ? (
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 3,
            paddingBlock: 2,
            paddingInline: 4,
            backgroundColor: tokens['status.info.tint'],
            color: tokens['status.info.text'],
          }}
        >
          <RefreshCw size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
          <Typography variant="body2" sx={{ flex: 1, minWidth: 0, color: 'inherit' }}>
            {t('admin:update.message')}
          </Typography>
          <Button size="small" variant="outlined" color="secondary" onClick={onReload}>
            {t('admin:update.reload')}
          </Button>
        </Box>
      ) : null}
    </Box>
  );
}
