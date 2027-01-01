'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useRef, useState } from 'react';
import * as Combobox from '@/components/ui/combobox';
import { pickOrType } from '@/components/ui/combobox-pick';
import { SearchIcon } from '@/components/ui/icons';
import { TypeIcon } from '@/components/type-icon';
import { searchOneSource, type SearchResult } from '@/platform/search';
import { useSourceSearch } from '@/platform/search/use-source-search';
import { blueprintsSearchSource } from '../search';

const SEARCH_DEBOUNCE_MS = 150;

const searchBlueprints = (query: string, signal: AbortSignal) => searchOneSource(query, blueprintsSearchSource, signal);

/** Finds a blueprint and opens it in the planner. */
export function BlueprintSearch() {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [showResults, setShowResults] = useState(false);
  const attached = useRef(false);
  // The server field accepts input before the combobox's change handler
  // attaches. Capture it before the first controlled update can erase it.
  const adoptQuery = useCallback((field: HTMLInputElement | null) => {
    if (!field || attached.current) return;
    attached.current = true;
    if (field.value) {
      setQuery(field.value);
      setShowResults(field === document.activeElement);
    }
  }, []);
  const found = useSourceSearch(query.trim(), searchBlueprints, SEARCH_DEBOUNCE_MS);
  const hits = query.trim() === '' ? [] : found;
  const open = (hit: SearchResult) => router.push(hit.href, { transitionTypes: ['industry-tab'] });
  return (
    <Combobox.Root
      items={hits.map((hit) => hit.id)}
      value={query}
      open={showResults}
      onOpenChange={setShowResults}
      onValueChange={(next, details) =>
        pickOrType(next, details, { lookup: (id) => hits.find((hit) => hit.id === id), onType: setQuery, onPick: open })
      }
      // The highlighted result is the likely pick: fetch its route ahead of the press.
      onItemHighlighted={(id) => {
        const hit = hits.find((candidate) => candidate.id === id);
        if (hit) router.prefetch(hit.href, { kind: 'full' });
      }}
      filter={null}
    >
      <Combobox.Field
        ref={adoptQuery}
        aria-label="Search for a blueprint"
        placeholder="Search for a blueprint"
        type="text"
        prompt={<SearchIcon size={18} />}
        className="w-full py-3"
      />
      {hits.length > 0 ? (
        <Combobox.Panel className="w-[var(--anchor-width)] p-1" sideOffset={8}>
          <Combobox.List>
            {hits.map((hit) => (
              <Combobox.Item key={hit.id} value={hit.id} className="flex w-full items-center gap-3 px-2.5 py-2">
                {hit.icon ? <TypeIcon {...hit.icon} size={32} mono={hit.label} /> : null}
                <span className="min-w-0 flex-1 truncate font-ui text-nav text-name">{hit.label}</span>
              </Combobox.Item>
            ))}
          </Combobox.List>
        </Combobox.Panel>
      ) : null}
    </Combobox.Root>
  );
}
