import { Box, Drawer, GlobalStyles, IconButton, Typography, useMediaQuery } from '@mui/material';
import { Menu as MenuIcon } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { Outlet, useLocation, useMatch } from 'react-router';
import { useT } from '../app/i18n.js';
import { ROUTES, ticketIdFromPath } from '../app/route-paths.js';
import { useSemanticTokens } from '../app/tokens.js';
import { usePhone } from '../app/use-phone.js';
import { currentBrand, useSession } from '../auth/session.tsx';
import { useGlobalShortcuts } from '../keyboard/global-shortcuts.js';
import { KeyboardProvider, useShortcutHandlers } from '../keyboard/keyboard-provider.tsx';
import type { ShortcutId } from '../keyboard/registry.js';
import { useNotificationSounds } from '../notifications/sounds/use-notification-sounds.js';
import { PaletteProvider } from '../palette/palette-provider.tsx';
import { BulkUndoProvider } from '../tickets/bulk-undo.tsx';
import { BrandMark } from '../ui/brand-mark.tsx';
import { useLeaveLayers } from '../ui/use-history-layer.js';
import { BOTTOM_NAV_HEIGHT, BottomNav } from './bottom-nav.tsx';
import { IdleReturnNotice } from './idle-return-notice.tsx';
import { readOpenAnyway, storeOpenAnyway } from './large-screen-choice.js';
import { LargeScreenOnly } from './large-screen-only.tsx';
import { largeScreenAreaAt, shellHeaderAt } from './phone-areas.js';
import { PHONE_ICON_BUTTON, PhoneHeader, ShellTitleContext } from './phone-header.tsx';
import { useRouteScroll } from './route-scroll.js';
import { SIDEBAR_WIDTH, Sidebar } from './sidebar.tsx';
import { useSidebarCollapse } from './sidebar-collapse.js';

/** DESIGN §6.5: below 1024 px the list and the sidebar become drawers. */
const SIDEBAR_BREAKPOINT = '(min-width:1024px)';

const TOP_BAR_HEIGHT = 56;

/** The viewport less the UpdateStrip, which is only there after a server update. */
const FULL_HEIGHT = 'calc(100dvh - var(--hd-strip, 0px))';

/** The phone layout's destinations, which draw their own header and padding. */
const EDGE_TO_EDGE: readonly string[] = [ROUTES.search, ROUTES.notifications, ROUTES.you];

/** The shortcuts the shell itself answers; the rest of the global ones are `useGlobalShortcuts`'s. */
export const SHELL_SHORTCUTS = ['general.sidebar'] as const satisfies readonly ShortcutId[];

/**
 * The admin chrome: sidebar plus content area, both on `bg.canvas`. Everything
 * below it is a page rendered into the `Outlet`.
 *
 * `flush` is for the ticket workspace and nothing else. Every other page is a
 * document in a padded column that grows as long as it needs to; the workspace
 * is three columns that each scroll on their own inside one viewport-high
 * frame (DESIGN §6.5), and 32 px of page padding around that would be a gutter
 * down the middle of a list.
 */
export function AppShell({ flush = false }: { readonly flush?: boolean } = {}): ReactNode {
  // M14-01: every keyboard shortcut of the signed-in admin goes through it.
  return (
    <KeyboardProvider>
      <BulkUndoProvider>
        <PaletteProvider>
          <ShellLayout flush={flush} />
        </PaletteProvider>
      </BulkUndoProvider>
    </KeyboardProvider>
  );
}

function ShellLayout({ flush }: { readonly flush: boolean }): ReactNode {
  // Settings pads itself: the SettingsShell frame carries its own padding and its 1040 px cap.
  const bleed = useMatch({ path: ROUTES.settings, end: false }) !== null;
  const t = useT();
  const tokens = useSemanticTokens();
  const session = useSession();
  const wide = useMediaQuery(SIDEBAR_BREAKPOINT, { noSsr: true });
  const { collapsed, toggle } = useSidebarCollapse();
  useGlobalShortcuts();
  useRouteScroll(flush);
  // M14-25: the live sounds, off for everybody until they switch one on.
  useNotificationSounds();
  // Only where the sidebar is a column: a toggle nobody can see would
  // silently change the remembered choice.
  useShortcutHandlers<(typeof SHELL_SHORTCUTS)[number]>({
    'general.sidebar': wide ? toggle : null,
  });
  const brand = currentBrand(session);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // M17-07: the phone layout. It shares the narrow tree below, position for
  // position, so crossing 600 px does not remount the page and lose its state.
  const phone = usePhone();
  useLeaveLayers(!phone);
  const { pathname } = useLocation();
  const [openAnyway, setOpenAnyway] = useState(readOpenAnyway);
  const mainRef = useRef<HTMLElement>(null);
  // A page already on screen at a wider width is not taken away when the window
  // narrows (a rotation, a zoom): what was typed in it would go with it.
  const seenWider = useRef<string | null>(null);
  if (!phone) {
    seenWider.current = pathname;
  } else if (seenWider.current !== pathname) {
    // Gone elsewhere: coming back is a new visit, which asks again.
    seenWider.current = null;
  }
  const area = phone ? largeScreenAreaAt(pathname) : null;
  const gated = area !== null && !openAnyway && seenWider.current !== pathname;
  const header = phone ? shellHeaderAt(pathname) : null;
  const title = header === null ? null : String(t(header.titleKey as never));
  const bottomNav = phone && ticketIdFromPath(pathname) === null;
  const edgeToEdge = phone && (gated || EDGE_TO_EDGE.includes(pathname));

  const openDrawerButton = (label: string, sx?: object): ReactNode => (
    <IconButton
      aria-label={label}
      aria-expanded={drawerOpen}
      onClick={() => {
        setDrawerOpen(true);
      }}
      sx={sx}
    >
      <MenuIcon size={16} aria-hidden="true" />
    </IconButton>
  );

  const content = (
    <Box
      component="main"
      ref={mainRef}
      // Focus is moved here once the larger-screen page has gone.
      tabIndex={phone ? -1 : undefined}
      sx={{
        flex: 1,
        minWidth: 0,
        backgroundColor: tokens[edgeToEdge && !gated ? 'bg.surface' : 'bg.canvas'],
        '&:focus': { outline: 'none' },
        ...(flush
          ? { display: 'flex', minHeight: 0, overflow: 'hidden' }
          : gated
            ? { display: 'flex', flexDirection: 'column' }
            : bleed || edgeToEdge
              ? {}
              : { padding: 8 }),
      }}
    >
      {area !== null && gated ? (
        <LargeScreenOnly
          area={area}
          onOpenAnyway={() => {
            storeOpenAnyway();
            setOpenAnyway(true);
            // The button that was pressed is about to go.
            mainRef.current?.focus();
          }}
        />
      ) : (
        <ShellTitleContext.Provider value={title}>
          <Outlet />
        </ShellTitleContext.Provider>
      )}
    </Box>
  );

  if (wide) {
    return (
      <Box
        sx={{
          display: 'flex',
          backgroundColor: tokens['bg.canvas'],
          ...(flush ? { height: FULL_HEIGHT, overflow: 'hidden' } : { minHeight: FULL_HEIGHT }),
        }}
      >
        <Box
          sx={{ position: 'sticky', insetBlockStart: 'var(--hd-strip, 0px)', height: FULL_HEIGHT }}
        >
          <Sidebar collapse={{ collapsed, onToggle: toggle }} />
        </Box>
        {content}
        <IdleReturnNotice />
      </Box>
    );
  }

  return (
    <Box
      sx={{
        backgroundColor: tokens['bg.canvas'],
        ...(flush
          ? { height: FULL_HEIGHT, display: 'flex', flexDirection: 'column', overflow: 'hidden' }
          : {
              minHeight: FULL_HEIGHT,
              ...(phone ? { display: 'flex', flexDirection: 'column' } : {}),
            }),
      }}
    >
      <GlobalStyles
        styles={{
          // `viewport-fit=cover` (index.html) is for the phone layout; wider, a
          // notch beside the screen still must not cover the page.
          '@media (min-width: 600px)': {
            body: { paddingInline: 'max(env(safe-area-inset-left), env(safe-area-inset-right))' },
          },
          // The bottom bar must not cover what focus or a link scrolls to.
          ...(bottomNav
            ? {
                html: {
                  scrollPaddingBlockEnd: `calc(${BOTTOM_NAV_HEIGHT}px + env(safe-area-inset-bottom, 0px))`,
                },
              }
            : {}),
        }}
      />
      {phone ? (
        header === null ? null : (
          <PhoneHeader
            title={title ?? ''}
            titleAs={gated ? 'h1' : 'span'}
            backTo={header.backTo}
            // Opened anyway, the sidebar tree is how these pages lead to each other.
            actions={
              area === null || gated
                ? undefined
                : openDrawerButton(t('admin:phone.header.menu'), PHONE_ICON_BUTTON)
            }
          />
        )
      ) : (
        <Box
          component="header"
          sx={{
            height: TOP_BAR_HEIGHT,
            display: 'flex',
            alignItems: 'center',
            gap: 3,
            paddingInline: 3,
            borderBlockEnd: `1px solid ${tokens['border.default']}`,
          }}
        >
          {openDrawerButton(t('admin:nav.open'))}
          <BrandMark initial={brand.name.slice(0, 1)} size={24} />
          <Typography variant="bodyStrong" component="span" noWrap>
            {brand.name}
          </Typography>
        </Box>
      )}

      <Drawer
        open={drawerOpen}
        onClose={() => {
          setDrawerOpen(false);
        }}
        slotProps={{ paper: { sx: { width: SIDEBAR_WIDTH } } }}
      >
        {/* Leaving the drawer open would hide the page it just navigated to. */}
        <Sidebar
          onNavigate={() => {
            setDrawerOpen(false);
          }}
        />
      </Drawer>

      {content}
      <IdleReturnNotice />
      {bottomNav ? <BottomNav /> : null}
    </Box>
  );
}
