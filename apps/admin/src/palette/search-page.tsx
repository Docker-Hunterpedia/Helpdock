import { Box, IconButton, Typography } from '@mui/material';
import { Clock, Compass, FileText, Search, X } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation, useNavigationType, useSearchParams } from 'react-router';
import { useT } from '../app/i18n.js';
import { ROUTES } from '../app/route-paths.js';
import { useSemanticTokens } from '../app/tokens.js';
import { currentBrand, useSession } from '../auth/session.tsx';
import { usePageTitle } from '../shell/page-title.js';
import { HiddenHeading, PHONE_ICON_BUTTON } from '../shell/phone-header.tsx';
import { PhoneRow, PhoneSectionHeading } from '../shell/phone-row.tsx';
import { useDebounced } from '../ui/use-debounced.js';
import { visuallyHidden } from '../ui/visually-hidden.js';
import { remember } from './recents.js';
import type { PaletteAction } from './use-palette-actions.js';
import { type PaletteOption, usePaletteOptions } from './use-palette-options.js';

const SEARCH_DEBOUNCE_MS = 150;
const NO_ACTIONS: readonly PaletteAction[] = [];
const SECTIONS = ['recent', 'tickets', 'contacts', 'articles'] as const;

const initials = (name: string): string =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.slice(0, 1))
    .join('')
    .toUpperCase();

/**
 * The Search destination of the phone layout (`Admin/Mobile-Tabs`, M17-07):
 * the command palette's search as a page of links. The query lives in the URL,
 * so Back from a result returns to it. Pages and actions stay in the palette.
 */
export function SearchPage(): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const session = useSession();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const [typed, setTyped] = useState(() => params.get('q') ?? '');
  const query = typed.trim();
  const debounced = useDebounced(query, SEARCH_DEBOUNCE_MS);
  const state = usePaletteOptions(typed, debounced, NO_ACTIONS);
  const inputRef = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const title = t('admin:phone.search.title');
  usePageTitle(title);

  // The field takes focus when there is nothing to read yet, and when `/` asks
  // for it; coming back to results leaves the keyboard down.
  const asked = (location.state as { focus?: number } | null)?.focus;
  // biome-ignore lint/correctness/useExhaustiveDependencies: on arrival and on each ask only.
  useEffect(() => {
    if (query === '' || asked !== undefined) {
      inputRef.current?.focus();
    }
  }, [asked]);

  // A new visit to the page (the tab, `/`, Back) shows what its address says.
  // Typing replaces the entry, and is left alone so the caret is not moved.
  const navigationType = useNavigationType();
  const [seenEntry, setSeenEntry] = useState(location.key);
  if (location.key !== seenEntry) {
    setSeenEntry(location.key);
    if (navigationType !== 'REPLACE') {
      setTyped(params.get('q') ?? '');
    }
  }

  const type = (next: string): void => {
    setTyped(next);
    setParams(next.trim() === '' ? {} : { q: next }, { replace: true });
  };

  const returnTo = query === '' ? ROUTES.search : `${ROUTES.search}?q=${encodeURIComponent(query)}`;
  const seeAll = state.options.find((option) => option.group === 'search');
  const listed = state.options.filter((option) =>
    SECTIONS.some((section) => section === option.group),
  );

  // The palette's own `empty` counts pages and actions, which this page does not list.
  const nothing =
    query !== '' &&
    !state.busy &&
    !state.searchFailed &&
    state.failedSections.length === 0 &&
    listed.length === 0;

  const row = (option: PaletteOption): ReactNode => {
    const { effect } = option;
    if (effect.kind !== 'go') {
      return null;
    }
    const ticket = option.reference !== undefined;
    const contact = effect.to.startsWith(`${ROUTES.contacts}/`);
    const article = option.group === 'articles';
    const recent = option.group === 'recent';

    return (
      <Box component="li" key={option.key}>
        <PhoneRow
          to={effect.to}
          state={ticket ? { returnTo } : undefined}
          onClick={() => {
            if (effect.remember !== undefined) {
              remember(session.user.id, currentBrand(session).id, effect.remember);
            }
          }}
          chevron={false}
          icon={recent ? Clock : article ? FileText : contact || ticket ? undefined : Compass}
          leading={
            contact && !recent ? (
              <Box
                component="span"
                aria-hidden="true"
                sx={{
                  width: 28,
                  height: 28,
                  flexShrink: 0,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: '999px',
                  backgroundColor: tokens['bg.muted'],
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                {initials(option.primary)}
              </Box>
            ) : undefined
          }
          label={<bdi>{ticket ? option.secondary : option.primary}</bdi>}
          hint={
            ticket ? (
              <bdi dir="ltr">{option.reference}</bdi>
            ) : article ? (
              t('admin:phone.search.article', {
                status: option.secondary ?? t('admin:phone.search.published'),
              })
            ) : contact && recent ? (
              t('admin:phone.search.contact')
            ) : option.secondary === undefined ? undefined : (
              <bdi dir="ltr">{option.secondary}</bdi>
            )
          }
        />
      </Box>
    );
  };

  const notice = (message: string, key: string): ReactNode => (
    <Box key={key} role="status" sx={{ display: 'flex', alignItems: 'center', gap: 3, padding: 4 }}>
      <Typography variant="body2" sx={{ flex: 1, color: 'text.secondary' }}>
        {message}
      </Typography>
      <TextButton onClick={state.retry}>{t('admin:palette.retry')}</TextButton>
    </Box>
  );

  return (
    <Box sx={{ maxInlineSize: 640, marginInline: 'auto', backgroundColor: tokens['bg.surface'] }}>
      <HiddenHeading>{title}</HiddenHeading>
      <Box
        role="search"
        sx={{
          paddingBlock: 2,
          paddingInline: 4,
          paddingBlockStart: 'calc(8px + env(safe-area-inset-top, 0px))',
          borderBlockEnd: `1px solid ${tokens['border.default']}`,
        }}
      >
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 2,
            height: 44,
            paddingInlineStart: 3,
            border: `1px solid ${tokens['border.strong']}`,
            borderRadius: '6px',
            '&:focus-within': {
              borderColor: tokens['border.focus'],
              outline: `2px solid ${tokens['border.focus']}`,
              outlineOffset: 2,
            },
          }}
        >
          <Search size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
          <Box
            component="input"
            ref={inputRef}
            type="search"
            enterKeyHint="search"
            aria-label={t('admin:phone.search.placeholder')}
            placeholder={t('admin:phone.search.placeholder')}
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
              type(event.target.value);
            }}
            sx={{
              flex: 1,
              minWidth: 0,
              height: '100%',
              border: 0,
              outline: 0,
              padding: 0,
              font: 'inherit',
              fontSize: 16,
              color: tokens['text.primary'],
              backgroundColor: 'transparent',
              '&::-webkit-search-cancel-button': { display: 'none' },
            }}
          />
          {typed === '' ? null : (
            <IconButton
              aria-label={t('admin:phone.search.clear')}
              onClick={() => {
                type('');
                inputRef.current?.focus();
              }}
              sx={PHONE_ICON_BUTTON}
            >
              <X size={16} aria-hidden="true" />
            </IconButton>
          )}
        </Box>
      </Box>

      <Box component="span" role="status" sx={visuallyHidden}>
        {query === '' || state.busy
          ? ''
          : t('admin:palette.count', {
              count: listed.length,
            })}
      </Box>

      {SECTIONS.map((section) => {
        const options = listed.filter((option) => option.group === section);
        if (options.length === 0) {
          return null;
        }
        const id = `${headingId}-${section}`;
        return (
          <Box key={section} component="section" aria-labelledby={id}>
            <PhoneSectionHeading id={id}>
              {t(`admin:palette.groups.${section}`)}
            </PhoneSectionHeading>
            <Box component="ul" sx={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {options.map(row)}
            </Box>
            {section === 'tickets' && seeAll?.effect.kind === 'go' ? (
              <SeeAll to={seeAll.effect.to} label={seeAll.primary} />
            ) : null}
          </Box>
        );
      })}

      {/* With no ticket matched, the way to the list's full search still shows. */}
      {!listed.some((option) => option.group === 'tickets') &&
      !nothing &&
      seeAll?.effect.kind === 'go' ? (
        <SeeAll to={seeAll.effect.to} label={seeAll.primary} />
      ) : null}

      {query === '' && listed.length === 0 ? (
        <Typography variant="body2" sx={{ padding: 4, color: 'text.secondary' }}>
          {t('admin:phone.search.empty')}
        </Typography>
      ) : null}

      {nothing ? (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, padding: 4 }}>
          <Typography variant="bodyStrong" component="p" sx={{ margin: 0 }}>
            {t('admin:palette.noResults.title', { query })}
          </Typography>
          <Typography variant="body2" component="p" sx={{ margin: 0, color: 'text.secondary' }}>
            {t('admin:palette.noResults.hint')}
          </Typography>
          {seeAll?.effect.kind === 'go' ? (
            <SeeAll to={seeAll.effect.to} label={t('admin:palette.noResults.action')} />
          ) : null}
        </Box>
      ) : null}

      {state.searchFailed
        ? notice(t('admin:palette.searchFailed'), 'search')
        : state.failedSections.map((section) =>
            notice(
              t('admin:palette.failed', { section: t(`admin:palette.groups.${section}`) }),
              section,
            ),
          )}
    </Box>
  );
}

const linkStyle = (color: string, focus: string) => ({
  display: 'flex',
  alignItems: 'center',
  minHeight: 48,
  paddingInline: 4,
  border: 0,
  background: 'none',
  font: 'inherit',
  fontSize: 14,
  fontWeight: 500,
  color,
  cursor: 'pointer',
  textDecoration: 'none',
  '&:focus-visible': { outline: `2px solid ${focus}`, outlineOffset: -2 },
});

function SeeAll({ to, label }: { readonly to: string; readonly label: string }): ReactNode {
  const tokens = useSemanticTokens();

  return (
    <Box
      component={Link}
      to={to}
      sx={{
        ...linkStyle(tokens['text.link'], tokens['border.focus']),
        borderBlockStart: `1px solid ${tokens['bg.muted']}`,
      }}
    >
      {label}
    </Box>
  );
}

function TextButton({
  onClick,
  children,
}: {
  readonly onClick: () => void;
  readonly children: ReactNode;
}): ReactNode {
  const tokens = useSemanticTokens();

  return (
    <Box
      component="button"
      type="button"
      onClick={onClick}
      sx={linkStyle(tokens['text.link'], tokens['border.focus'])}
    >
      {children}
    </Box>
  );
}
