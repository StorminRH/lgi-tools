'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { rowReturnHref, type GuideHistoryState } from '../site-guide-url';

/** Diagnostic only: runs the pushed code or the candidate fix, by a stored switch. */
export function SiteRowReturn() {
  const router = useRouter();
  useEffect(() => {
    const old = localStorage.getItem('diag:old') === '1';
    const say = (what: string) => console.log(`P ${Math.round(performance.now())} ${what} ${location.pathname}${location.search}${location.hash} open=${window.history.state?.lgiOpenEntry} finder=${document.querySelectorAll('[data-site-finder]').length}`);
    say('row-return effect');
    const recover = (state: GuideHistoryState, mount: boolean) => {
      const href = rowReturnHref(window.location, state);
      if (!href) return false;
      if (old && mount) {
        say('MOUNT document replace');
        window.location.replace(href);
        return true;
      }
      if (document.querySelector(`[data-sites-row="${state?.lgiOpenEntry}"]`)?.hasAttribute('open')) return false;
      const kept = document.querySelector('[data-site-finder]');
      say(`${mount ? 'MOUNT' : 'POPSTATE'} ${kept ? 'router' : 'document'} replace`);
      if (kept) router.replace(href, { scroll: false });
      else window.location.replace(href);
      return true;
    };
    recover(window.history.state, true);
    const follow = (event: PopStateEvent) => {
      if (recover(event.state, false)) event.stopImmediatePropagation();
    };
    window.addEventListener('popstate', follow, true);
    return () => { say('row-return cleanup'); window.removeEventListener('popstate', follow, true); };
  }, [router]);
  return null;
}
