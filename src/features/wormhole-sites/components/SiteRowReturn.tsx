'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { rowReturnHref, type GuideHistoryState } from '../site-guide-url';

/** After a full reload the standalone document has no table to follow Back. */
export function SiteRowReturn() {
  const router = useRouter();
  useEffect(() => {
    /** Heads for the row a history entry names, unless the list on hand already shows it open. */
    const recover = (state: GuideHistoryState) => {
      const href = rowReturnHref(window.location, state);
      if (!href) return false;
      // Let Next restore an existing open row with its original scroll.
      if (document.querySelector(`[data-sites-row="${state?.lgiOpenEntry}"]`)?.hasAttribute('open')) return false;
      // A newer catalogue may still hold filters, but not the row or sort.
      // Route through the catalogue so Next cannot fetch the standalone guide.
      if (document.querySelector('[data-site-finder]')) router.replace(href, { scroll: false });
      else window.location.replace(href);
      return true;
    };
    // Back can reach the row entry before this component hears popstate: in a
    // new document, or when Next has only just shown this page again.
    recover(window.history.state);
    const follow = (event: PopStateEvent) => {
      if (recover(event.state)) event.stopImmediatePropagation();
    };
    window.addEventListener('popstate', follow, true);
    return () => window.removeEventListener('popstate', follow, true);
  }, [router]);
  return null;
}
