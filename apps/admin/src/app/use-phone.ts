import { useMediaQuery } from '@mui/material';

/**
 * Below 600 px the staff app uses its phone layouts (M17-07, DESIGN §6.5). A
 * computer zoomed to 250 % or more reports the same width, so nothing may
 * exist only in the wider layout.
 */
export const PHONE_QUERY = '(max-width:599.95px)';

export function usePhone(): boolean {
  return useMediaQuery(PHONE_QUERY, { noSsr: true });
}
