'use client';

import { useRouter } from 'next/navigation';
import { useLayoutEffect } from 'react';
import { rowReturnHref } from '../site-guide-url';

/** After a full reload the standalone document has no table to follow Back. */
export function SiteRowReturn() {
  const router = useRouter();
  useLayoutEffect(() => {
    // Install before the router replays missed history events in its passive effect.
    // An uncached return may start a new document already on the row entry,
    // before this component can hear popstate.
    const initial = rowReturnHref(window.location, window.history.state);
    if (initial) {
      window.location.replace(initial);
      return;
    }
    const follow = (event: PopStateEvent) => {
      const href = rowReturnHref(window.location, event.state);
      if (!href) return;
      // Let Next restore an existing open row with its original scroll.
      const row = document.querySelector(`[data-sites-row="${event.state.lgiOpenEntry}"]`);
      if (row?.hasAttribute('open')) return;
      // A newer catalogue may still hold filters, but not the row or sort.
      // Route through the catalogue so Next cannot fetch the standalone guide.
      event.stopImmediatePropagation();
      if (document.querySelector('[data-site-finder]')) router.replace(href, { scroll: false });
      else window.location.replace(href);
    };
    window.addEventListener('popstate', follow, true);
    return () => window.removeEventListener('popstate', follow, true);
  }, [router]);
  return null;
}
