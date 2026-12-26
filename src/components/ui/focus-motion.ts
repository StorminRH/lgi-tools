/** Shared overview, identity and panel timing from HomeBoardView.css. */
export const OVERVIEW_MOTION = {
  enter: { 'board-close': 'board-overview-in', default: 'none' },
  exit: { 'board-open': 'board-overview-out', default: 'none' },
};
export const SHEET_MOTION = {
  enter: { 'board-open': 'board-sheet-in', default: 'none' },
  exit: { 'board-close': 'board-sheet-out', default: 'none' },
};
export const PANELS_MOTION = {
  enter: { 'board-open': 'board-panels-in', default: 'none' },
  exit: { 'board-close': 'board-sheet-out', default: 'none' },
};
