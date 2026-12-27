'use client';

import { useEffectEvent, useLayoutEffect, type RefObject } from 'react';

/**
 * Takes focus out of a card the moment it starts closing. The card stays on
 * screen for its closing animation, and `inert` alone lets the browser keep
 * focus inside until it next draws, so an Enter right after Escape would still
 * press the focused button. `returnTo` finds what opened the card, if it is
 * still there. Focus the visitor has already moved elsewhere is left alone.
 */
export function useClosingFocus(
  cardRef: RefObject<HTMLElement | null>,
  closing: boolean,
  returnTo: () => HTMLElement | null = () => null,
): void {
  const findOpener = useEffectEvent(returnTo);
  useLayoutEffect(() => {
    if (!closing) return;
    const focused = document.activeElement as HTMLElement | null;
    if (focused === null || !cardRef.current?.contains(focused)) return;
    focused.blur();
    findOpener()?.focus({ preventScroll: true });
  }, [cardRef, closing]);
}
