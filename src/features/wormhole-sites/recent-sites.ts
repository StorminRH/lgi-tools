const RECENT_LIMIT = 5;

/** The recent site ids after a visit: newest first, each once, five at most. */
export function withVisit(recent: readonly number[], id: number): number[] {
  return [id, ...recent.filter(other => other !== id)].slice(0, RECENT_LIMIT);
}
