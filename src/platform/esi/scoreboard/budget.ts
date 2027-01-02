import { ESI_ERROR_CEILING } from './types';

export function effectiveRemaining(echo: number | null, selfCount: number): number {
  return Math.min(echo ?? ESI_ERROR_CEILING, ESI_ERROR_CEILING - selfCount);
}

/** Wait until both the path and its group are unblocked. */
export function longestBlock(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}
