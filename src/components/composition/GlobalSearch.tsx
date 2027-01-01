'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { searchAll, type SearchResult, type SearchSection } from '@/platform/search';
import { useSourceSearch, type SearchRun } from '@/platform/search/use-source-search';
import { SEARCH_SOURCES } from '@/composition/search/register-all';
import { loadSiteSearchIndex } from '@/features/wormhole-sites/search-index';
import { pushRecent, useSearchRecents } from '@/features/search-recents/storage';
import { useAuth } from '@/platform/auth/components/AuthProvider';
import { cn } from '@/components/ui/cn';
import { TypeIcon } from '@/components/type-icon';
import * as Combobox from '@/components/ui/combobox';
import { pickOrType } from '@/components/ui/combobox-pick';
import { Kbd } from '@/components/ui/kbd';
import { SearchIcon } from '@/components/ui/icons';
import { dataLabel, eyebrow } from '@/components/ui/type-roles';
import { formatCount } from '@/lib/format/number';
import { searchIconClass, searchRowImage, searchRowKey, searchRowsByKey, splitMatchRuns } from './global-search-view';

export type Props = {
  active: boolean;
  onActiveChange: (active: boolean) => void;
};

const DEBOUNCE_MS = 120;

export function GlobalSearch({ active, onActiveChange }: Props) {
  const { session, isAdmin } = useAuth();
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [value, setValue] = useState('');
  const recents = useSearchRecents();
  const search = useCallback<SearchRun<SearchSection[]>>(
    (query, signal, publish) => searchAll(SEARCH_SOURCES, query, { session, isAdmin, recents, signal }, publish),
    [session, isAdmin, recents],
  );
  const sections = useSourceSearch(value, search, DEBOUNCE_MS);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const rows = useMemo(() => searchRowsByKey(sections), [sections]);
  const items = useMemo(() => [...rows.keys()], [rows]);
  const hasResults = sections.length > 0;
  const open = active && hasResults;

  function resetSearch() {
    setValue('');
    onActiveChange(false);
  }

  function dismiss() {
    resetSearch();
    inputRef.current?.blur();
  }

  function fireResult(result: SearchResult) {
    if (result.disabled) return;
    pushRecent(result);
    dismiss();
    if (result.onSelect) {
      result.onSelect(router);
      return;
    }
    router.push(result.href);
  }

  return (
    <div className="nav-host flex items-stretch">
      <Combobox.Root
        items={items}
        value={value}
        onValueChange={(next, details) =>
          pickOrType(next, details, { lookup: (key) => rows.get(key), onType: setValue, onPick: fireResult })
        }
        onItemHighlighted={(key) => {
          const result = key == null ? undefined : rows.get(key);
          if (result && !result.disabled && !result.onSelect) router.prefetch(result.href, { kind: 'full' });
        }}
        filter={null}
        open={open}
        onOpenChange={(nextOpen: boolean) => {
          if (!nextOpen) dismiss();
        }}
      >
        <Combobox.Field
          ref={inputRef}
          data-search-input
          aria-label="Search"
          className="nav-search max-lg:w-full"
          prompt={<SearchIcon size={15} />}
          trailing={<SearchHints active={active} />}
          type="text"
          placeholder="Search tools, sites, resources…"
          // Base UI handles dismissal while the popup is open, including option
          // presses. Between results there is no popup to catch an outside click.
          onBlur={open ? undefined : resetSearch}
          onFocus={() => {
            onActiveChange(true);
            void loadSiteSearchIndex();
          }}
        />

        {open && (
          <Combobox.Panel className="w-[min(640px,92vw)]" sideOffset={8}>
            <Combobox.List>
              {sections.map((section) => (
                <Combobox.Group key={section.name}>
                  <Combobox.GroupLabel>
                    <span>{section.name}</span>
                    {section.name === 'Sites' && section.results.length > 0 && (
                      <span className="font-normal text-muted">
                        {formatCount(section.results.length, 'match', 'matches')}
                      </span>
                    )}
                  </Combobox.GroupLabel>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-1">
                    {section.results.map((row) => (
                      <SearchRow key={row.id} row={row} value={searchRowKey(section, row)} />
                    ))}
                  </div>
                </Combobox.Group>
              ))}
            </Combobox.List>
            <SearchFooter />
          </Combobox.Panel>
        )}
      </Combobox.Root>
    </div>
  );
}

function SearchHints({ active }: { active: boolean }) {
  return <Kbd>{active ? 'esc' : '⌘K'}</Kbd>;
}

function SearchRowIcon({ row }: { row: SearchResult }) {
  const image = searchRowImage(row);
  if (image) {
    return <TypeIcon {...image} size={22} mono={row.iconText ?? row.label} />;
  }
  return (
    <span
      className={cn(
        'flex size-icon-lg shrink-0 items-center justify-center rounded-ctl border font-data text-ui font-bold',
        searchIconClass(row.iconTone),
      )}
    >
      {row.iconText}
    </span>
  );
}

function SearchRow({ row, value }: { row: SearchResult; value: string }) {
  return (
    <Combobox.Item
      value={value}
      disabled={row.disabled}
      className={cn(
        'group flex items-center gap-2.5 border border-border-soft bg-section px-2.5 py-2',
        'data-[highlighted]:border-border-active',
        row.disabled && 'opacity-55',
      )}
    >
      <SearchRowIcon row={row} />
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="truncate font-data text-ui text-name">
          {renderLabel(row.label, row.matchIndices)}
        </span>
        {row.sub && (
          <span className={dataLabel({ className: 'truncate' })}>
            {row.sub}
          </span>
        )}
      </span>
      <span className="shrink-0 text-ui text-isk opacity-0 group-data-[highlighted]:opacity-100">↵</span>
    </Combobox.Item>
  );
}

function renderLabel(label: string, indices?: number[]) {
  return (
    <>
      {splitMatchRuns(label, indices).map((run, i) =>
        run.matched ? (
          <span key={i} className="font-semibold text-isk">
            {run.text}
          </span>
        ) : (
          <Fragment key={i}>{run.text}</Fragment>
        ),
      )}
    </>
  );
}

function SearchFooter() {
  return (
    <div
      className={eyebrow({
        font: 'inherit',
        tone: 'faint',
        weight: 'inherit',
        className: 'mt-1 flex items-center justify-between border-t border-border-soft px-2.5 pb-1 pt-2',
      })}
    >
      <span>
        Scope: <span className="text-isk">all</span> · sites · tools · commands
      </span>
      <span className="flex gap-1">
        <Kbd>↑↓</Kbd>
        <Kbd>↵</Kbd>
        <Kbd>esc</Kbd>
      </span>
    </div>
  );
}
