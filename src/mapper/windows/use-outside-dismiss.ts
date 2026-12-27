'use client';

import { useEffect, type RefObject } from 'react';
import { isPopupOpen, onMenuOpen } from '@/components/ui/popup-open';
import { isOutsideClickGesture, outsideDismissAction } from './window-model';

/**
 * Closes a card when the pointer clicks anywhere else, or a menu opens outside
 * it by any means. A drag leaves it open, even one that ends where it began, so
 * the map can be panned under it, and so does a click inside an open popup.
 * `ignore` is a selector for elements that handle the click themselves.
 */
export function useOutsideDismiss(
  cardRef: RefObject<HTMLElement | null>,
  onDismiss: () => void,
  { enabled = true, ignore = null }: {
    readonly enabled?: boolean;
    readonly ignore?: string | null;
  } = {},
): void {
  useEffect(() => {
    if (!enabled) return;
    let down: {
      readonly x: number;
      readonly y: number;
      readonly pointerId: number;
    } | null = null;

    const clearDown = () => {
      down = null;
    };

    const dismisses = (target: EventTarget | null, isClick: boolean, popupOpen: boolean) => {
      const element = target instanceof Element ? target : null;
      if (ignore !== null && element?.closest(ignore)) return false;
      return outsideDismissAction({
        insideCard: element !== null && cardRef.current?.contains(element) === true,
        insideOpenPopup: element !== null && element.closest('[data-open]') !== null,
        popupOpen,
        isClick,
      }) === 'dismiss-card';
    };

    const handlePointerDown = (event: PointerEvent) => {
      down = dismisses(event.target, true, isPopupOpen())
        ? { x: event.clientX, y: event.clientY, pointerId: event.pointerId }
        : null;
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (down === null || event.pointerId !== down.pointerId) return;
      if (!isOutsideClickGesture(down, { x: event.clientX, y: event.clientY })) clearDown();
    };

    const handlePointerUp = (event: PointerEvent) => {
      if (down === null || event.pointerId !== down.pointerId) return;
      const start = down;
      clearDown();
      const isClick = isOutsideClickGesture(start, { x: event.clientX, y: event.clientY });
      // Only a popup open before the press owns the click: a menu's own button opens it mid-press.
      if (dismisses(event.target, isClick, false)) onDismiss();
    };

    const stopHearingMenus = onMenuOpen((trigger) => {
      if (trigger === undefined || !cardRef.current?.contains(trigger)) onDismiss();
    });
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('pointermove', handlePointerMove);
    document.addEventListener('pointerup', handlePointerUp);
    document.addEventListener('pointercancel', clearDown);
    return () => {
      stopHearingMenus();
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('pointerup', handlePointerUp);
      document.removeEventListener('pointercancel', clearDown);
    };
  }, [cardRef, onDismiss, enabled, ignore]);
}
