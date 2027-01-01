/**
 * 44 px targets (M17-07) for the cards and controls reused from the wider
 * layout, which draws them smaller.
 */
export const TOUCH_TARGETS = {
  '& .MuiButton-root, & .MuiToggleButton-root': { minHeight: 44 },
  '& .MuiIconButton-root': { minWidth: 44, minHeight: 44 },
  '& .MuiInputBase-root': { minHeight: 44 },
  '& .MuiChip-clickable, & .MuiChip-deletable': { minHeight: 44 },
} as const;
