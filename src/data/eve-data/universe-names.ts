import { esiPassThrough } from '@/data/esi-store';
import type { EsiFetchOptions } from '@/platform/esi';
import { esiJsonPostInit } from '@/platform/esi/request-init';

/**
 * One unresolvable id makes ESI answer 404 for its whole batch, and every 4xx
 * spends the shared error budget. A 404 batch is split in halves until its
 * unresolvable ids are found (one bad id among 200 costs about 8 more 404s),
 * and a single resolution may spend at most this many POSTs doing so.
 */
export const SPLIT_POST_LIMIT = 25;

export type UniverseNameRow = {
  readonly id: number;
  readonly name: string;
  readonly category: string | null;
};

/** One /universe/names/ POST; `opts` marks a lookup a user is waiting on, and `signal` cancels the call and its answer. */
export async function postUniverseNames(
  ids: readonly number[],
  opts?: EsiFetchOptions,
  signal?: AbortSignal,
): Promise<
  { readonly ok: true; readonly data: UniverseNameRow[] } | { readonly ok: false; readonly status: number }
> {
  const init = esiJsonPostInit(ids);
  if (signal) init.signal = signal;
  const res = await esiPassThrough('/universe/names/', undefined, init, opts);
  if (!res.ok) return { ok: false, status: res.status };
  const data: unknown = await res.json();
  if (!Array.isArray(data)) throw new Error('ESI /universe/names/ response was malformed');
  return { ok: true, data: parseUniverseNameRows(data) };
}

function parseUniverseNameRows(data: readonly unknown[]): UniverseNameRow[] {
  const rows: UniverseNameRow[] = [];
  for (const candidate of data) {
    if (
      typeof candidate !== 'object' ||
      candidate === null ||
      !('id' in candidate) ||
      typeof candidate.id !== 'number' ||
      !('name' in candidate) ||
      typeof candidate.name !== 'string'
    ) {
      continue;
    }
    rows.push({
      id: candidate.id,
      name: candidate.name,
      category:
        'category' in candidate && typeof candidate.category === 'string'
          ? candidate.category
          : null,
    });
  }
  return rows;
}
