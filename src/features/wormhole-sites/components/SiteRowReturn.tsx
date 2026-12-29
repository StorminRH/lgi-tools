'use client';

import { useEffect } from 'react';
import { rowReturnHref } from '../site-guide-url';

/** After a full reload the standalone document has no table to follow Back. */
export function SiteRowReturn() {
  useEffect(() => {
    // An uncached return may start a new document already on the row entry,
    // before this component can hear popstate.
    const initial = rowReturnHref(window.location, window.history.state);
    if (initial) {
      window.location.replace(initial);
      return;
    }
    const follow = (event: PopStateEvent) => {
      const href = rowReturnHref(window.location, event.state);
      // Next keeps the catalogue (including its filters) hidden in the DOM.
      // After reload or eviction even a different guide needs the fallback.
      if (!href || document.querySelector('[data-site-finder]')) return;
      // Letting Next replay /sites/ID as a standalone page would cancel
      // this navigation in WebKit.
      event.stopImmediatePropagation();
      window.location.replace(href);
    };
    window.addEventListener('popstate', follow, true);
    return () => window.removeEventListener('popstate', follow, true);
  }, []);
  return null;
}
