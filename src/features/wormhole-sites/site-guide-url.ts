import type { OpenEntryState } from '@/components/ui/url-sync';
import type { SiteDetail } from './types';

/** The history state an in-page guide's own entry carries. */
export type GuideHistoryState = (OpenEntryState & { lgiSiteGuide?: number }) | null;

/** The site id in a `/sites/ID` path, or null for any other path. */
function sitePathId(path: string): number | null {
  const id = /^\/sites\/(\d+)$/.exec(path)?.[1];
  return id === undefined ? null : Number(id);
}

/**
 * The guide the address calls for. A table row writes the same `/sites/ID`
 * path, so only a marked entry opens a guide. An open guide stays while the
 * path is still its own, since a router refresh drops the mark.
 */
export function guideAt(
  path: string, state: GuideHistoryState, current: SiteDetail | null, sites: SiteDetail[],
): SiteDetail | null {
  const id = sitePathId(path);
  if (id === null || state?.lgiOpenEntry === id) return null;
  if (current?.id === id) return current;
  return state?.lgiSiteGuide === id ? sites.find(site => site.id === id) ?? null : null;
}

/** The address an open table row holds, keeping the table's sort. */
export function rowHref(id: number, search: string): string {
  return `/sites/${id}${search}`;
}

/** A temporary fragment carries the row through a return to the catalogue. */
export function rowReturnHref(location: Pick<Location, 'pathname' | 'search' | 'hash'>, state: GuideHistoryState) {
  const id = sitePathId(location.pathname);
  if (!id || state?.lgiOpenEntry !== id || state.lgiSiteGuide || location.hash) return null;
  return `/sites${location.search}#lgi-sites-row-${id}`;
}

export function restoreReturnedRow(visibleIds: ReadonlySet<number>) {
  const match = /^#lgi-sites-row-(\d+)$/.exec(window.location.hash);
  if (!match || window.location.pathname !== '/sites') return;
  const id = Number(match[1]);
  if (!visibleIds.has(id)) {
    window.history.replaceState(window.history.state, '', '/sites' + window.location.search);
    return;
  }
  nameSiteRow(id);
  syncSiteRow([...visibleIds]);
}

/** Where to send the address when it names a site the list no longer shows, or null to leave it alone. */
export function filteredRowHref(
  { pathname, search }: Pick<Location, 'pathname' | 'search'>, state: GuideHistoryState, shown: number[],
): string | null {
  const id = sitePathId(pathname);
  if (id === null || state?.lgiSiteGuide || shown.includes(id)) return null;
  return '/sites' + search;
}

const rowFor = (id: number) => document.querySelector<HTMLDetailsElement>(`[data-sites-row="${id}"]`);
const restoredRows = () => document.querySelectorAll<HTMLDetailsElement>('[data-sites-row][data-restored]');

/**
 * Next can mount the table while the browser is still handling Back. The
 * browser puts the entry's old scroll back after that, so this one waits.
 */
function revealRow(row: HTMLDetailsElement) {
  row.querySelector('summary')?.focus({ preventScroll: true });
  const scroll = () => row.scrollIntoView({ block: 'start', behavior: 'instant' });
  if (window.event?.type === 'popstate') setTimeout(scroll);
  else scroll();
}

/** Opens the row the address names, or gives up the address of a row the list no longer shows. */
export function syncSiteRow(shown: number[], reveal = true) {
  const { state } = window.history;
  const href = filteredRowHref(window.location, state, shown);
  if (href) {
    window.history.replaceState(null, '', href);
    return;
  }
  const id = sitePathId(window.location.pathname);
  if (id === null || state?.lgiSiteGuide) return;
  const row = rowFor(id);
  if (!row || row.open) return;
  row.open = true;
  row.dataset.restored = '';
  // Next can mount a fresh table from prefetched data without the fragment.
  // Already-open rows keep the browser's scroll position on return.
  if (reveal && state?.lgiOpenEntry === id) revealRow(row);
}

/**
 * Follows Back and Forward. A row that history opened closes again on an entry
 * that does not name it; rows the reader opened stay as they are. Only a marked
 * entry is a row's: the guide's own page has the same path, and its entry can
 * be current here before that page shows.
 */
export function followSiteRow(shown: number[]) {
  if (closeRestoredRows()) syncSiteRow(shown, false);
}

/** Closes the rows history opened, except one the current entry names. Says whether it names one. */
export function closeRestoredRows() {
  const id = sitePathId(window.location.pathname);
  const named = id !== null && window.history.state?.lgiOpenEntry === id;
  for (const row of restoredRows()) {
    if (named && row === rowFor(id)) continue;
    delete row.dataset.restored;
    row.open = false;
  }
  return named;
}

/** Hands a row its address while it is already open. */
export function nameSiteRow(id: number) {
  window.history.replaceState({ lgiOpenEntry: id } satisfies OpenEntryState, '', rowHref(id, window.location.search));
}

/** Sorts in a new entry. Only the query changes, so an expanded row keeps its address and stays open from here on. */
export function pushSiteSort(href: string) {
  for (const row of restoredRows()) delete row.dataset.restored;
  const id = sitePathId(window.location.pathname);
  const state: OpenEntryState | null = id === null ? null : { lgiOpenEntry: id };
  window.history.pushState(state, '', new URL(href, window.location.origin).search);
}
