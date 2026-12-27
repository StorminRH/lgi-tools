import { useEffectEvent, useLayoutEffect } from 'react';

/**
 * Asks `follow` what to do when `address` changes, for a view kept in state
 * that the address also names, so that Back and Forward animate as a click
 * does. `follow` hands back the change to make, or null when the view already
 * fits, as when Back returns from another page. Then the browser's own scroll
 * stands.
 *
 * React never animates a change made while the browser is still handling Back
 * or Forward, so that change waits until it is done. The browser restores the
 * entry's scroll in between, under the view that is still closing. That view
 * keeps its own scroll here, and the one that opens has to set its own. After
 * a swipe the browser has already animated the change, so nothing waits.
 * `follow` learns whether Back or Forward made the change.
 */
export function useFollowAddress(address: string | null, follow: (fromHistory: boolean) => (() => void) | null): void {
  const changeFor = useEffectEvent(follow);
  useLayoutEffect(() => {
    const event = window.event;
    const fromHistory = event?.type === 'popstate';
    const change = changeFor(fromHistory);
    if (change === null) return;
    if (!fromHistory || (event as PopStateEvent).hasUAVisualTransition) {
      change();
      return;
    }
    const top = window.scrollY;
    const timer = setTimeout(() => {
      window.scrollTo({ top, behavior: 'instant' });
      change();
    });
    return () => clearTimeout(timer);
  }, [address]);
}
