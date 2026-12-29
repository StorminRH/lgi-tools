import { usePathname } from 'next/navigation';
import { addTransitionType, startTransition, useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useEscapeDismiss } from '@/components/ui/popup-open';
import { useFollowAddress } from '@/lib/use-follow-address';
import { guideAt, type GuideHistoryState } from '../site-guide-url';
import { deriveSiteMeta } from '../site-meta';
import type { SiteDetail } from '../types';

function useGuideFocus(site: SiteDetail | null) {
  const back = useRef<HTMLButtonElement>(null);
  const originRef = useRef<{ site: number; y: number } | null>(null);
  useLayoutEffect(() => {
    if (site) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      back.current?.focus({ preventScroll: true });
    } else if (originRef.current && window.history.state?.lgiSiteList === originRef.current.site) {
      const { site: id, y } = originRef.current;
      originRef.current = null;
      window.scrollTo({ top: y, behavior: 'instant' });
      document.querySelector<HTMLElement>(`[data-guide-link="${id}"]`)?.focus({ preventScroll: true });
    }
  }, [site]);
  return { originRef, back };
}

/** The in-page guide shares the list's document, so it names the tab as its own page would. */
function useGuideTitle(site: SiteDetail | null) {
  useLayoutEffect(() => {
    if (!site) return;
    const listTitle = document.title;
    const title = `${deriveSiteMeta(site).title} | LGI.tools`;
    document.title = title;
    return () => {
      // Another page may have named the tab already.
      if (document.title === title) document.title = listTitle;
    };
  }, [site]);
}

function subscribeHistory(notify: () => void) {
  window.addEventListener('popstate', notify);
  return () => window.removeEventListener('popstate', notify);
}

function historyMark() {
  const state = window.history.state as GuideHistoryState;
  return `${state?.lgiSiteGuide ?? ''}:${state?.lgiOpenEntry ?? ''}`;
}

export function useSiteGuide(sites: SiteDetail[]) {
  const [guide, setGuide] = useState<SiteDetail | null>(null);
  const { originRef, back } = useGuideFocus(guide);
  const pathname = usePathname();
  // A row, its guide and a guide that lost its mark on refresh can all share a path.
  const entry = useSyncExternalStore(subscribeHistory, historyMark, () => ':');
  useGuideTitle(guide);
  const show = useCallback((site: SiteDetail | null) => {
    if (site) originRef.current = { site: site.id, y: window.scrollY };
    startTransition(() => {
      addTransitionType(site ? 'board-open' : 'board-close');
      setGuide(site);
    });
  }, [originRef]);

  // The address decides which guide shows, whether Back, Forward or a link
  // changed it, and again when this page returns after another one was showing.
  useFollowAddress(`${pathname}:${entry}`, () => {
    const next = guideAt(window.location.pathname, window.history.state, guide, sites);
    return next === guide ? null : () => show(next);
  });

  const close = useCallback(() => {
    if (window.history.state?.lgiSiteGuide) {
      window.history.back();
      return;
    }
    // A router refresh dropped the entry's mark, so Back may leave the site.
    window.history.replaceState({ lgiSiteList: originRef.current?.site }, '', '/sites');
  }, [originRef]);
  useEscapeDismiss(close, { enabled: guide !== null, target: 'window' });
  function open(site: SiteDetail) {
    // Mark the list's entry, so only a return to it gives back focus and scroll.
    window.history.replaceState({ ...window.history.state, lgiSiteList: site.id }, '');
    window.history.pushState({ lgiSiteGuide: site.id }, '', '/sites/' + site.id);
    show(site);
  }
  return { guide, open, close, back };
}
