import { addTransitionType, startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useEscapeDismiss } from '@/components/ui/popup-open';
import type { SiteDetail } from '../types';

function useGuideFocus(site: SiteDetail | null) {
  const back = useRef<HTMLButtonElement>(null);
  const originRef = useRef<{ site: number; y: number } | null>(null);
  useLayoutEffect(() => {
    if (site) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      back.current?.focus({ preventScroll: true });
    } else if (originRef.current) {
      const { site: id, y } = originRef.current;
      window.scrollTo({ top: y, behavior: 'instant' });
      document.querySelector<HTMLElement>(`[data-guide-link="${id}"]`)?.focus({ preventScroll: true });
    }
  }, [site]);
  return { originRef, back };
}

export function useSiteGuide(sites: SiteDetail[]) {
  const [guide, setGuide] = useState<SiteDetail | null>(null);
  const { originRef, back } = useGuideFocus(guide);
  const show = useCallback((site: SiteDetail | null) => {
    if (site) originRef.current = { site: site.id, y: window.scrollY };
    startTransition(() => {
      addTransitionType(site ? 'board-open' : 'board-close');
      setGuide(site);
    });
  }, [originRef]);

  useEffect(() => {
    const restore = (event: PopStateEvent) => {
      const id = event.state?.lgiSiteGuide;
      show(sites.find(s => s.id === id) ?? null);
    };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [show, sites]);

  const close = useCallback(() => {
    if (window.history.state?.lgiSiteGuide) window.history.back();
  }, []);
  useEscapeDismiss(close, { enabled: guide !== null, target: 'window' });
  function open(site: SiteDetail) {
    window.history.pushState({ lgiSiteGuide: site.id }, '', '/sites/' + site.id);
    show(site);
  }
  return { guide, open, close, back };
}
