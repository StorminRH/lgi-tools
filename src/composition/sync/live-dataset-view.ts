import { after } from 'next/server';
import { type EsiStoreKey, isDueFor } from '@/data/esi-store';
import { getTypeNameRecord } from '@/data/eve-data/queries';
import type { EnumeratedOwner } from '@/platform/owner-sync';
import { listCharactersWithHealth } from './owner-sync-port';
import { refreshStateOf } from './refresh-state';
import type { RefreshState } from '@/lib/live-dataset';

export interface OwnerRow {
  id: number;
  lastRefreshedAt: Date | null;
  syncError?: string | null;
}

export interface LiveDatasetView<TData, TRow> {
  /** `characters` is the one listing the whole view shares; a view not keyed on characters need not wait for it. */
  read(
    userId: string,
    characters: Promise<readonly EnumeratedOwner[]>,
  ): Promise<{ owners: OwnerRow[]; data: Map<number, TData> }>;
  refresh(userId: string): void | Promise<unknown>;
  /** The stored answers `refresh` would check for these characters: expired ones make the response say `refreshing`. */
  dueKeys(userId: string, owners: readonly EnumeratedOwner[]): EsiStoreKey[];
  makeRow(owner: OwnerRow, data: TData | null): TRow;
  nameIds(rows: TRow[]): Iterable<number>;
}

export async function readCharacterOwners<TData>(
  characters: Promise<readonly EnumeratedOwner[]>,
  readData: (characterIds: number[]) => Promise<Map<number, TData>>,
  readStates: (characterIds: number[]) => Promise<ReadonlyMap<number, { lastRefreshedAt: Date | null }>>,
): Promise<{ owners: OwnerRow[]; data: Map<number, TData> }> {
  const ids = (await characters).map((character) => character.characterId);
  const [data, states] = await Promise.all([readData(ids), readStates(ids)]);
  const owners: OwnerRow[] = ids.map((id) => ({ id, lastRefreshedAt: states.get(id)?.lastRefreshedAt ?? null }));
  return { owners, data };
}

export function characterRow<TData>(
  owner: OwnerRow,
  data: TData | null,
): { characterId: number; data: TData | null; lastRefreshedAt: number | null } {
  return { characterId: owner.id, data, lastRefreshedAt: owner.lastRefreshedAt?.getTime() ?? null };
}

/**
 * Whether the after() refresh will reach ESI: some owner the sync would act
 * for has a stored answer CCP's Expires no longer covers, and that this user
 * has not been refused (a corporation answer's refusal is the user's own). The response says
 * `refreshing` from it, so the page checks back for the newer data instead
 * of keeping the stored copy it was handed. While ESI is paused it says
 * `paused`, and the view must not start the refresh.
 */
export async function refreshDue(
  userId: string,
  dueKeys: readonly EsiStoreKey[],
): Promise<RefreshState> {
  return refreshStateOf(await isDueFor(userId, dueKeys));
}

export async function getLiveDatasetOnView<TData, TRow>(
  userId: string,
  view: LiveDatasetView<TData, TRow>,
  characters: Promise<readonly EnumeratedOwner[]> = listCharactersWithHealth(userId),
): Promise<{ rows: TRow[]; names: Record<string, string>; refreshing: RefreshState }> {
  const [{ owners, data }, refreshing] = await Promise.all([
    view.read(userId, characters),
    characters.then((linked) => refreshDue(userId, view.dueKeys(userId, linked))),
  ]);
  if (refreshing === true) after(() => view.refresh(userId));

  const rows = owners.map((owner) => view.makeRow(owner, data.get(owner.id) ?? null));

  return { rows, names: await getTypeNameRecord(view.nameIds(rows)), refreshing };
}
