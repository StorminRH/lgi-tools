'use client';

import { useEffect } from 'react';
import { rowReturnHref } from '../site-guide-url';

/** After a full reload the standalone document has no table to follow Back. */
export function SiteRowReturn() {
  useEffect(() => {
    const follow = (event: PopStateEvent) => {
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
