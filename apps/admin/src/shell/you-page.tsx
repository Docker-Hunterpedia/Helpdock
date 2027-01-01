import { Avatar, Box, Typography } from '@mui/material';
import {
  Bell,
  BookOpen,
  Building2,
  ChartColumn,
  Check,
  IdCard,
  Keyboard,
  Languages,
  LogOut,
  Monitor,
  Moon,
  PenLine,
  Settings,
  Shield,
  Sun,
  Users,
} from 'lucide-react';
import { type ReactNode, useId } from 'react';
import { otherLocale, useT } from '../app/i18n.js';
import { usePreferences } from '../app/providers.tsx';
import { ROUTES } from '../app/route-paths.js';
import { useSemanticTokens } from '../app/tokens.js';
import { currentBrand, useSession, useSwitchBrand } from '../auth/session.tsx';
import { useKeyboard } from '../keyboard/keyboard-provider.tsx';
import { useRealtime } from '../realtime/realtime-provider.tsx';
import { BottomSheet } from '../ui/bottom-sheet.tsx';
import { BrandMark } from '../ui/brand-mark.tsx';
import { PresenceDot } from '../ui/presence-dot.tsx';
import { useHistoryLayer } from '../ui/use-history-layer.js';
import { usePageTitle } from './page-title.js';
import { PhoneHeader } from './phone-header.tsx';
import { PhoneRow, PhoneSectionHeading } from './phone-row.tsx';
import { settingsFor } from './settings-nav.js';
import { SetupChecklistEntry } from './setup-checklist.tsx';
import { sectionsFor } from './sidebar-sections.js';
import { useSignOut } from './use-sign-out.js';
import { initials } from './user-menu.tsx';

const THEME_OPTIONS = [
  { preference: 'light', labelKey: 'admin:theme.light', icon: Sun },
  { preference: 'dark', labelKey: 'admin:theme.dark', icon: Moon },
  { preference: 'auto', labelKey: 'admin:theme.auto', icon: Monitor },
] as const;

/**
 * The You destination of the phone layout (`Admin/Mobile-Tabs`, M17-07): what
 * the sidebar and the account menu hold, by role.
 */
export function YouPage(): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const session = useSession();
  const brand = currentBrand(session);
  const signOut = useSignOut();
  const title = t('admin:phone.you.title');
  usePageTitle(title);

  const role = session.user.installAdmin
    ? t('admin:currentUser.installAdmin')
    : t(`staff:roles.${session.user.role}`);

  return (
    <Box
      sx={{
        maxInlineSize: 640,
        marginInline: 'auto',
        paddingBlockEnd: 2,
        backgroundColor: tokens['bg.surface'],
      }}
    >
      <PhoneHeader title={title} />
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 3, padding: 4 }}>
        <Avatar
          aria-hidden="true"
          sx={{
            width: 44,
            height: 44,
            fontSize: 12,
            fontWeight: 600,
            backgroundColor: tokens['action.primary'],
            color: tokens['action.primary.text'],
          }}
        >
          {initials(session.user.name)}
        </Avatar>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="p" sx={{ margin: 0, fontSize: 16, fontWeight: 600 }}>
            <bdi>{session.user.name}</bdi>
          </Typography>
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            {role} · <bdi>{brand.name}</bdi>
          </Typography>
        </Box>
      </Box>
      <PresenceRow />
      <BrandRow />
      <Box sx={{ paddingInline: 4, paddingBlockStart: 3, '&:empty': { display: 'none' } }}>
        <SetupChecklistEntry />
      </Box>

      <PhoneSectionHeading>{t('admin:phone.you.account')}</PhoneSectionHeading>
      <PhoneRow icon={IdCard} label={t('me:account.tabs.profile')} to={ROUTES.meProfile} />
      <PhoneRow
        icon={Bell}
        label={t('admin:phone.you.notificationsAndApp')}
        to={ROUTES.meNotifications}
      />
      <PhoneRow icon={Shield} label={t('me:account.tabs.security')} to={ROUTES.security} />
      <PhoneRow icon={PenLine} label={t('me:account.tabs.signature')} to={ROUTES.signature} />
      <LanguageRow />
      <ThemeRow />
      <ShortcutsRow />

      <PhoneSectionHeading>{t('admin:phone.you.more')}</PhoneSectionHeading>
      <AreaRows />
      <PhoneRow
        icon={LogOut}
        label={t('admin:currentUser.signOut')}
        danger
        chevron={false}
        onClick={signOut}
      />
    </Box>
  );
}

/** Online or away; offline is what closing the app does, so it cannot be chosen. */
function PresenceRow(): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const { status, setStatus } = useRealtime();
  const hintId = useId();
  const online = status === 'online';
  const name = t('admin:phone.you.online');

  return (
    <PhoneRow
      role="switch"
      aria-checked={online}
      aria-label={name}
      aria-describedby={hintId}
      disabled={status === 'offline'}
      chevron={false}
      onClick={() => {
        setStatus(online ? 'away' : 'online');
      }}
      leading={
        <Box
          component="span"
          sx={{ width: 16, flexShrink: 0, display: 'inline-flex', justifyContent: 'center' }}
        >
          <PresenceDot status={status} />
        </Box>
      }
      label={name}
      hint={<span id={hintId}>{t(`admin:phone.you.${status}Hint`)}</span>}
      end={
        <Box
          component="span"
          aria-hidden="true"
          sx={{
            width: 36,
            height: 20,
            flexShrink: 0,
            boxSizing: 'border-box',
            padding: '2px',
            display: 'inline-flex',
            justifyContent: online ? 'flex-end' : 'flex-start',
            borderRadius: '999px',
            backgroundColor: online ? tokens['action.primary'] : tokens['border.strong'],
            // Forced colours drop both fills; system colours keep the switch.
            '@media (forced-colors: active)': {
              forcedColorAdjust: 'none',
              backgroundColor: online ? 'Highlight' : 'Canvas',
              border: '1px solid CanvasText',
              padding: '1px',
            },
          }}
        >
          <Box
            component="span"
            sx={{
              width: 16,
              height: 16,
              borderRadius: '999px',
              backgroundColor: tokens['bg.surface'],
              '@media (forced-colors: active)': {
                backgroundColor: online ? 'HighlightText' : 'CanvasText',
              },
            }}
          />
        </Box>
      }
    />
  );
}

/** A row of a sheet's choices; the chosen one is tinted and ticked. */
function Choice({
  chosen,
  onChoose,
  children,
}: {
  readonly chosen: boolean;
  readonly onChoose: () => void;
  readonly children: ReactNode;
}): ReactNode {
  const tokens = useSemanticTokens();

  return (
    <Box
      component="button"
      type="button"
      aria-pressed={chosen}
      onClick={onChoose}
      sx={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 3,
        width: '100%',
        minHeight: 48,
        paddingInline: 4,
        border: 0,
        borderBlockStart: `1px solid ${tokens['border.default']}`,
        backgroundColor: chosen ? tokens['action.primary.tint'] : 'transparent',
        color: tokens['text.primary'],
        font: 'inherit',
        fontSize: 14,
        textAlign: 'start',
        cursor: 'pointer',
        '&:focus-visible': { outline: `2px solid ${tokens['border.focus']}`, outlineOffset: -2 },
      }}
    >
      {children}
      {chosen ? <Check size={16} aria-hidden="true" style={{ flexShrink: 0 }} /> : null}
    </Box>
  );
}

function BrandRow(): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const session = useSession();
  const switchBrand = useSwitchBrand();
  const sheet = useHistoryLayer('you-brand');
  const brand = currentBrand(session);
  const several = session.brands.length > 1;
  const content = {
    leading: <BrandMark initial={brand.name.slice(0, 1)} size={28} />,
    label: <bdi>{brand.name}</bdi>,
    hint: t('admin:phone.you.brands', { count: session.brands.length }),
    chevron: false,
  };

  if (!several) {
    return <PhoneRow {...content} disabled />;
  }

  return (
    <>
      <PhoneRow
        {...content}
        aria-haspopup="dialog"
        onClick={sheet.show}
        end={
          <Typography
            component="span"
            sx={{ fontSize: 13, fontWeight: 500, color: tokens['text.link'] }}
          >
            {t('admin:phone.you.switchBrand')}
          </Typography>
        }
      />
      <BottomSheet open={sheet.open} onClose={sheet.hide} title={t('admin:phone.you.switchBrand')}>
        {session.brands.map((candidate) => (
          <Choice
            key={candidate.id}
            chosen={candidate.id === brand.id}
            onChoose={() => {
              switchBrand(candidate.id);
              sheet.hide();
            }}
          >
            <bdi>{candidate.name}</bdi>
          </Choice>
        ))}
      </BottomSheet>
    </>
  );
}

function LanguageRow(): ReactNode {
  const t = useT();
  const { locale, setLocale } = usePreferences();
  const other = otherLocale(locale);
  const language = t(`common:language.${other}`);

  return (
    <PhoneRow
      icon={Languages}
      aria-label={t('common:language.switchTo', { language })}
      chevron={false}
      onClick={() => {
        setLocale(other);
      }}
      label={<span lang={other}>{language}</span>}
    />
  );
}

function ThemeRow(): ReactNode {
  const t = useT();
  const { themePreference, setThemePreference } = usePreferences();
  const sheet = useHistoryLayer('you-theme');
  const current = THEME_OPTIONS.find((option) => option.preference === themePreference);

  return (
    <>
      <PhoneRow
        icon={Moon}
        label={t('admin:theme.label')}
        aria-haspopup="dialog"
        onClick={sheet.show}
        end={
          <Typography component="span" variant="body2" sx={{ color: 'text.secondary' }}>
            {current === undefined ? null : t(current.labelKey)}
          </Typography>
        }
      />
      <BottomSheet open={sheet.open} onClose={sheet.hide} title={t('admin:theme.label')}>
        {THEME_OPTIONS.map(({ preference, labelKey }) => (
          <Choice
            key={preference}
            chosen={preference === themePreference}
            onChoose={() => {
              setThemePreference(preference);
              sheet.hide();
            }}
          >
            {t(labelKey)}
          </Choice>
        ))}
      </BottomSheet>
    </>
  );
}

function ShortcutsRow(): ReactNode {
  const t = useT();
  const { openSheet } = useKeyboard();

  return (
    <PhoneRow
      icon={Keyboard}
      label={t('tickets:keyboard.label')}
      aria-haspopup="dialog"
      onClick={() => {
        openSheet();
      }}
    />
  );
}

/** The other areas this person is offered, as the sidebar's sections say. */
function AreaRows(): ReactNode {
  const t = useT();
  const session = useSession();
  const sections = sectionsFor(session.user);
  const pathOf = (key: string): string | undefined =>
    sections.find((section) => section.key === key)?.path;
  // Your own account has its rows above; this one is for the rest of Settings.
  const settings = settingsFor(session.user).find(({ group }) => group !== 'account')?.entries[0];
  const helpCenter = pathOf('helpCenter');
  const reports = pathOf('reports');

  const larger = (
    <Typography
      component="span"
      variant="caption"
      sx={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: 'text.secondary' }}
    >
      <Monitor size={14} aria-hidden="true" />
      {t('admin:phone.you.largerScreen')}
    </Typography>
  );

  return (
    <>
      {pathOf('contacts') === undefined ? null : (
        <>
          <PhoneRow icon={Users} label={t('admin:nav.contacts')} to={ROUTES.contacts} />
          <PhoneRow
            icon={Building2}
            label={t('contacts:segment.accounts')}
            to={ROUTES.contactsAccounts}
          />
        </>
      )}
      {helpCenter === undefined ? null : (
        <PhoneRow icon={BookOpen} label={t('admin:nav.helpCenter')} to={helpCenter} end={larger} />
      )}
      {reports === undefined ? null : (
        <PhoneRow icon={ChartColumn} label={t('admin:nav.reports')} to={reports} end={larger} />
      )}
      {settings === undefined ? null : (
        <PhoneRow icon={Settings} label={t('admin:nav.settings')} to={settings.path} end={larger} />
      )}
    </>
  );
}
