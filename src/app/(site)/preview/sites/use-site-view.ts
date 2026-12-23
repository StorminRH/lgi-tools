'use client';

import { useSearchParams } from 'next/navigation';
import { addTransitionType, startTransition, useCallback, useEffect, useState } from 'react';
import { useEscapeDismiss } from '@/components/ui/popup-open';

const SITE_PARAM = 'site';

function siteHref(id: number | null): string {
  const url = new URL(window.location.href);
  if (id === null) url.searchParams.delete(SITE_PARAM);
  else url.searchParams.set(SITE_PARAM, String(id));
  return url.pathname + url.search;
}

/**
 * The site on screen, kept in `?site=` so it can be linked and Back closes it.
 * `types` name the transitions the home board already animates, so opening a
 * site moves the way opening a pilot does.
 */
export function useSiteView() {
  const param = useSearchParams().get(SITE_PARAM);
  const [shown, setShown] = useState(param);

  const show = useCallback((next: string | null) => {
    startTransition(() => {
      addTransitionType(next === null ? 'board-close' : 'board-open');
      setShown(next);
    });
  }, []);

  useEffect(() => {
    if (param !== shown) show(param);
  }, [param, shown, show]);

  const open = useCallback(
    (id: number) => {
      window.history.pushState(null, '', siteHref(id));
      show(String(id));
    },
    [show],
  );

  const close = useCallback(() => {
    if (new URLSearchParams(window.location.search).get(SITE_PARAM) === null) return;
    window.history.pushState(null, '', siteHref(null));
    show(null);
  }, [show]);

  useEscapeDismiss(close, { target: 'window' });

  return { shownId: shown === null ? null : Number(shown), open, close };
}
