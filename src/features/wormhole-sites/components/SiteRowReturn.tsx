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
    const guidePath = window.location.pathname;
    const follow = (event: PopStateEvent) => {
      // Back from a different guide lets Next restore the existing catalogue,
      // including its search, filters and other open rows.
      if (window.location.pathname !== guidePath) return;
      const href = rowReturnHref(window.location, event.state);
      if (!href) return;
      // Only the catalogue can restore a row. Letting Next replay the same
      // /sites/ID as a standalone page would cancel this navigation in WebKit.
      event.stopImmediatePropagation();
      window.location.replace(href);
    };
    window.addEventListener('popstate', follow, true);
    return () => window.removeEventListener('popstate', follow, true);
  }, []);
  return null;
}
