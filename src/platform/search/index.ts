export type AppRouterInstance = {
  push: (href: string) => void;
};

export type SearchImageDescriptor = {
  typeId: number;
  variant: 'icon' | 'render' | 'bp' | 'bpc';
};

export type SearchSession = {
  characterId: number;
};

export type SearchResult = {
  kind: string;
  id: string;
  label: string;
  sub?: string;
  href: string;
  iconText?: string;
  iconTone?: string;
  icon?: SearchImageDescriptor;
  typeId?: number;
  originKind?: string;
  matchIndices?: number[];
  onSelect?: (router: AppRouterInstance) => void;
  disabled?: boolean;
};

export type SearchContext = {
  session: SearchSession | null;
  isAdmin: boolean;
  recents: SearchResult[];
  signal?: AbortSignal;
};

export type SearchSource = {
  id: string;
  name: string;
  search: (query: string, ctx: SearchContext) => Promise<SearchResult[]>;
  limit?: number;
  showOnEmpty?: boolean;
};

/**
 * A source whose search function loads on its first search. `load` brings
 * only the search function; the metadata stays with the caller, so listing
 * the source loads nothing. One load serves every search, a rejected load is
 * tried again by the next search, and a search aborted while it loads rejects
 * with AbortError instead of searching.
 */
export function lazySearchSource(
  meta: Omit<SearchSource, 'search'> & { load: () => Promise<SearchSource['search']> },
): SearchSource {
  let loadPromise: Promise<SearchSource['search']> | null = null;

  return {
    id: meta.id,
    name: meta.name,
    limit: meta.limit,
    showOnEmpty: meta.showOnEmpty,
    async search(query, ctx) {
      if (!loadPromise) {
        loadPromise = meta.load().catch((err) => {
          loadPromise = null;
          throw err;
        });
      }
      const search = await loadPromise;
      if (ctx.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      return search(query, ctx);
    },
  };
}

export type SearchSection = {
  name: string;
  results: SearchResult[];
};

async function searchSection(source: SearchSource, query: string, ctx: SearchContext): Promise<SearchSection | null> {
  try {
    const raw = await source.search(query, ctx);
    const results = raw.slice(0, source.limit ?? 5);
    return results.length ? { name: source.name, results } : null;
  } catch (error) {
    const cancelled = error instanceof DOMException && error.name === 'AbortError';
    if (!cancelled && !ctx.signal?.aborted) console.warn(`searchAll: source "${source.name}" failed`, error);
    return null;
  }
}

/**
 * Search in parallel. A field can display matching sections as they arrive,
 * always in source order. The returned promise still supplies the final list.
 * Empty queries ask only showOnEmpty sources. A failed source is left out.
 */
export async function searchAll(
  sources: readonly SearchSource[],
  query: string,
  ctx: SearchContext,
  publish?: (sections: SearchSection[]) => void,
): Promise<SearchSection[]> {
  const trimmed = query.trim();
  const active = trimmed ? sources : sources.filter(source => source.showOnEmpty);
  const sections: SearchSection[] = [];
  let pending = active.length;
  await Promise.all(active.map(async (source, index) => {
    const section = await searchSection(source, trimmed, ctx);
    if (ctx.signal?.aborted) return;
    if (section) sections[index] = section;
    pending--;
    // The first answer also clears stale rows when local sources have no hits.
    if (pending > 0 && (section || pending === active.length - 1)) publish?.(sections.filter(Boolean));
  }));
  if (ctx.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  return sections.filter(Boolean);
}

/** One source's results for a form field: no session, no recents. Rejects with AbortError when `signal` has aborted. */
export async function searchOneSource(
  query: string,
  source: SearchSource,
  signal: AbortSignal,
): Promise<SearchResult[]> {
  const sections = await searchAll([source], query, { session: null, isAdmin: false, recents: [], signal });
  return sections[0]?.results ?? [];
}
