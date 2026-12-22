const MAX_SEARCH_NODES = 16;

/** Visit both Drizzle and Neon causes breadth-first, with a bound for cyclic chains. */
export function errorChainSome(err: unknown, matches: (node: unknown) => boolean): boolean {
  const pending: unknown[] = [err];
  for (let visited = 0; visited < MAX_SEARCH_NODES && visited < pending.length; visited++) {
    const node = pending[visited];
    if (node == null) continue;
    if (matches(node)) return true;
    const { cause, sourceError } = node as { cause?: unknown; sourceError?: unknown };
    if (cause != null) pending.push(cause);
    if (sourceError != null) pending.push(sourceError);
  }
  return false;
}

export function isTimeoutError(err: unknown): boolean {
  return errorChainSome(err, (node) => (node as { name?: unknown }).name === 'TimeoutError');
}

/** The request got no answer: it timed out, or `fetch` rejected with the TypeError it throws when the host cannot be reached or the connection drops. */
export function isNoAnswerError(err: unknown): boolean {
  return err instanceof TypeError || isTimeoutError(err);
}
