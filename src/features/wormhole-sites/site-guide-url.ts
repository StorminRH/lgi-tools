import type { SiteDetail } from './types';

/** The history state an in-page guide's own entry carries. */
export type GuideHistoryState = { lgiSiteGuide?: number } | null;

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
  if (id === null) return null;
  if (current?.id === id) return current;
  return state?.lgiSiteGuide === id ? sites.find(site => site.id === id) ?? null : null;
}

/** The address an open table row holds, keeping the table's sort. */
export function rowHref(id: number, search: string): string {
  return `/sites/${id}${search}`;
}

/** Where to send the address when it names a site the list no longer shows, or null to leave it alone. */
export function filteredRowHref(
  { pathname, search }: Pick<Location, 'pathname' | 'search'>, state: GuideHistoryState, shown: number[],
): string | null {
  const id = sitePathId(pathname);
  if (id === null || state?.lgiSiteGuide || shown.includes(id)) return null;
  return '/sites' + search;
}

/** A sort pushes a new entry. Back can name a row closed since then. */
export function syncSiteRow(shown: number[]) {
  const { state } = window.history;
  const href = filteredRowHref(window.location, state, shown);
  if (href) {
    window.history.replaceState(null, '', href);
    return;
  }
  const id = sitePathId(window.location.pathname);
  if (id === null || state?.lgiSiteGuide) return;
  const row = document.querySelector<HTMLDetailsElement>(`[data-sites-row="${id}"]`);
  if (row && !row.open) row.open = true;
}
