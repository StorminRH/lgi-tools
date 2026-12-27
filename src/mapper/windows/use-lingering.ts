'use client';

import { useEffect, useState } from 'react';

/** Matches the closing sequence in motion-contract.css (card, then leader). */
export const CARD_EXIT_MS = 260;

/**
 * Keeps the last card on screen for its closing animation after `live` clears.
 * A new card replaces it at once.
 */
export function useLingering<T>(live: T | null): {
  readonly shown: T | null;
  readonly closing: boolean;
} {
  const [held, setHeld] = useState<T | null>(live);
  if (live !== null && live !== held) setHeld(live);
  const closing = live === null && held !== null;
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => setHeld(null), CARD_EXIT_MS);
    return () => clearTimeout(timer);
  }, [closing]);
  return { shown: live ?? held, closing };
}
