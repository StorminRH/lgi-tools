'use client';

import { flushSync } from 'react-dom';
import { useEffect, useRef, useState } from 'react';
import type { TextMatch } from '../site-search';
import type { SiteDetail } from '../types';
import { recordSiteExpanded } from './site-expanded';
import { SiteDetailsBody } from './SiteDetailsBody';

export function LazySiteDetails({
  site,
  matches,
  table = false,
  expanded = table,
}: {
  site: SiteDetail;
  matches?: TextMatch;
  table?: boolean;
  expanded?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (open) return;
    const details = ref.current?.closest('details');
    if (!details) return;
    // Opened before hydration: no card renders open, so the visitor did it.
    if (details.open) {
      setOpen(true);
      recordSiteExpanded(details);
      return;
    }
    const onToggle = () => {
      if (!details.open) return;
      flushSync(() => setOpen(true));
      recordSiteExpanded(details);
    };
    details.addEventListener('toggle', onToggle);
    return () => details.removeEventListener('toggle', onToggle);
  }, [open]);

  return (
    <div ref={ref} data-lazy-details className="contents">
      {open ? <SiteDetailsBody site={site} matches={matches} table={table} expanded={expanded} /> : null}
    </div>
  );
}
