'use client';

import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

/** The history state an open entry's address carries, so Back and Forward can tell it from a page at the same path. */
export type OpenEntryState = { lgiOpenEntry?: number | string };

/**
 * Mirrors a disclosure's open state into the address: `basePath/entityId`
 * while it is open, `basePath` once it closes.
 */
export function UrlSync({
  basePath,
  entityId,
  className,
  hidden,
  children,
}: {
  basePath: string;
  entityId: number | string;
  className?: string;
  hidden?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const details = root.querySelector<HTMLDetailsElement>('details');
    if (!details) return;

    const onToggle = () => {
      const { origin, search, pathname, hash } = window.location;
      const own = new URL(basePath, origin);
      if (basePath.includes('#')) own.hash += `/${entityId}`;
      else own.pathname += `/${entityId}`;
      // Another entry may hold the address by now; closing this one leaves it alone.
      const current = window.history.state as OpenEntryState | null;
      if (!details.open && (own.pathname !== pathname || own.hash !== hash || current?.lgiOpenEntry !== entityId)) return;
      const url = details.open ? own : new URL(basePath, origin);
      url.search = search;
      const state: OpenEntryState | null = details.open ? { lgiOpenEntry: entityId } : null;
      window.history.replaceState(state, '', url);
    };

    details.addEventListener('toggle', onToggle);
    return () => details.removeEventListener('toggle', onToggle);
  }, [basePath, entityId]);

  return <div ref={ref} className={className} hidden={hidden}>{children}</div>;
}
