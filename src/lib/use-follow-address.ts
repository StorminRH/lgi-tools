import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react';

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
 *
 * `follow` learns whether Back or Forward made the change. React puts one off
 * while it is still preparing an earlier animation, as when a view is closed
 * the moment it opens, and by then the browser is done and there is no event
 * left to see. So the address Back or Forward went to is kept until the next
 * change.
 */
export function useFollowAddress(address: string | null, follow: (fromHistory: boolean) => (() => void) | null): void {
  const changeFor = useEffectEvent(follow);
  const wentTo = useRef<string | null>(null);
  useEffect(() => {
    const note = () => { wentTo.current = window.location.href; };
    // Capturing, because React can make the change before a later listener hears of it.
    window.addEventListener('popstate', note, { capture: true });
    return () => window.removeEventListener('popstate', note, { capture: true });
  }, []);
  useLayoutEffect(() => {
    const event = window.event;
    const duringPop = event?.type === 'popstate';
    const change = changeFor(duringPop || wentTo.current === window.location.href);
    wentTo.current = null;
    if (change === null) return;
    if (!duringPop || (event as PopStateEvent).hasUAVisualTransition) {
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
