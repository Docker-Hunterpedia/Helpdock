import { Box, IconButton, Typography } from '@mui/material';
import { ChevronLeft } from 'lucide-react';
import { createContext, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useT } from '../app/i18n.js';
import { useSemanticTokens } from '../app/tokens.js';
import { visuallyHidden } from '../ui/visually-hidden.js';

/**
 * The title the shell's own phone header shows above a page that stays as it is
 * below 600 px. `PageHeader` hides its h1 from sight when it says the same, so
 * the title is not printed twice.
 */
export const ShellTitleContext = createContext<string | null>(null);

/** A 44 px icon control of a phone header. */
export const PHONE_ICON_BUTTON = { width: 44, height: 44, borderRadius: '6px', flexShrink: 0 };

/** Back by history, or to `fallback` when this is the first page of the visit. */
export function useBack(fallback: string): () => void {
  const navigate = useNavigate();
  const { key } = useLocation();

  return () => {
    if (key === 'default') {
      void navigate(fallback, { replace: true });
    } else {
      void navigate(-1);
    }
  };
}

function BackButton({ fallback }: { readonly fallback: string }): ReactNode {
  const t = useT();
  const back = useBack(fallback);

  return (
    <IconButton aria-label={t('admin:phone.header.back')} onClick={back} sx={PHONE_ICON_BUTTON}>
      <ChevronLeft size={20} aria-hidden="true" className="mirror-in-rtl" />
    </IconButton>
  );
}

/** The 52 px header of a page below 600 px (DESIGN §6.5, `Admin/Mobile-*`). */
export function PhoneHeader({
  title,
  titleAs = 'h1',
  backTo,
  actions,
}: {
  readonly title: string;
  /** `span` where the page below draws its own h1. */
  readonly titleAs?: 'h1' | 'span';
  /** Where Back goes when there is no history; absent on a bottom bar destination. */
  readonly backTo?: string | undefined;
  readonly actions?: ReactNode | undefined;
}): ReactNode {
  const tokens = useSemanticTokens();

  return (
    <Box
      component="header"
      sx={{
        flexShrink: 0,
        minHeight: 52,
        boxSizing: 'content-box',
        paddingBlockStart: 'env(safe-area-inset-top, 0px)',
        paddingInlineStart: backTo === undefined ? 4 : 1,
        paddingInlineEnd: 1,
        display: 'flex',
        alignItems: 'center',
        gap: 1,
        borderBlockEnd: `1px solid ${tokens['border.default']}`,
        backgroundColor: tokens['bg.surface'],
      }}
    >
      {backTo === undefined ? null : <BackButton fallback={backTo} />}
      <Typography
        component={titleAs}
        noWrap
        sx={{ flex: 1, minWidth: 0, margin: 0, fontSize: 16, lineHeight: '24px', fontWeight: 600 }}
      >
        {title}
      </Typography>
      {actions}
    </Box>
  );
}

/** A page's h1 for assistive technology only, where the screen has no room for it. */
export function HiddenHeading({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <Box component="h1" sx={visuallyHidden}>
      {children}
    </Box>
  );
}
