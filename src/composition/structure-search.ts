import { z } from 'zod';
import { EVE_CHARACTER_SEARCH_SCOPE, type EveScope } from '@/config/eve-scopes';
import type { StructureSearchResult } from '@/features/custom-structures/api-contract';
import { getOrInsertComputed } from '@/lib/array';
import { mapConcurrent } from '@/lib/fan-out';
import { esiPassThrough } from '@/data/esi-store';
import { STRUCTURE_LOOKUP_CONCURRENCY, STRUCTURE_LOOKUP_ROUTE } from '@/features/character-sheet/keys';
import type { LinkedCharacter } from '@/platform/auth/linked-characters';
import { EsiBudgetExhaustedError } from '@/platform/esi';
import { esiAuthInit } from '@/platform/esi/request-init';
import {
  firstScopedSearch,
  scopedLinkedCharacters,
  searchAsCharacter,
  type CharacterSearchHit,
} from './esi-character-search';

const MAX_STRUCTURE_RESULTS = 8;
const STRUCTURE_SEARCH_SCOPES = [
  EVE_CHARACTER_SEARCH_SCOPE,
  'esi-universe.read_structures.v1',
] as const satisfies readonly EveScope[];

const esiStructureSchema = z.object({
  name: z.string().min(1),
  solar_system_id: z.number().int().positive(),
  type_id: z.number().int().positive().optional(),
});

/** ESI answers only for structures on the character's access list; anything else is dropped. A user is waiting on the lookup. */
async function readStructure(
  structureId: number,
  accessToken: string,
  signal?: AbortSignal,
): Promise<StructureSearchResult | null> {
  const response = await esiPassThrough(
    STRUCTURE_LOOKUP_ROUTE,
    { structure_id: structureId },
    esiAuthInit(accessToken, { signal }),
    { interactive: true },
  );
  if (!response.ok) return null;
  const parsed = esiStructureSchema.safeParse(await response.json());
  if (!parsed.success) return null;
  return {
    structureId,
    name: parsed.data.name,
    systemId: parsed.data.solar_system_id,
    structureTypeId: parsed.data.type_id ?? null,
  };
}

/** A structure read with each token whose search saw it, until one is let in. */
async function readWithAny(structureId: number, accessTokens: readonly string[], signal?: AbortSignal): Promise<StructureSearchResult | null> {
  for (const accessToken of accessTokens) {
    signal?.throwIfAborted();
    const structure = await readStructure(structureId, accessToken, signal);
    if (structure) return structure;
  }
  return null;
}

// Later pilots can supply another token for a hit, but cannot displace the first eight IDs.
function collectHits(page: Map<number, string[]>, { ids, accessToken }: CharacterSearchHit) {
  for (const id of new Set(ids)) {
    if (page.size < MAX_STRUCTURE_RESULTS || page.has(id)) {
      getOrInsertComputed(page, id, () => []).push(accessToken);
    }
  }
}

async function searchRemaining(
  page: Map<number, string[]>,
  remaining: readonly LinkedCharacter[],
  search: string,
  signal?: AbortSignal,
) {
  const outcomes = await Promise.allSettled(
    remaining.map((character) => searchAsCharacter(character, 'structure', search, signal)),
  );
  signal?.throwIfAborted();
  for (const outcome of outcomes) {
    if (outcome.status === 'fulfilled') {
      if (outcome.value !== null) collectHits(page, outcome.value);
    } else if (outcome.reason instanceof EsiBudgetExhaustedError) {
      throw outcome.reason;
    }
  }
}

/**
 * Upwell structures any linked character can dock at whose name contains
 * `search`.
 * Characters in the same corporation can have different individual ACLs.
 */
export async function searchUpwellStructures(
  userId: string,
  search: string,
  signal?: AbortSignal,
): Promise<StructureSearchResult[]> {
  const scoped = await scopedLinkedCharacters(userId, STRUCTURE_SEARCH_SCOPES);
  if (scoped.length === 0) return [];

  const { first, remaining } = await firstScopedSearch(scoped, 'structure', search, signal);
  const page = new Map<number, string[]>();
  collectHits(page, first);

  // A full, readable page needs no more searches. On a denial keep the
  // successful reads and try only other pilots who also saw the missing ID.
  let firstPage: (StructureSearchResult | null)[] = [];
  if (page.size === MAX_STRUCTURE_RESULTS && remaining.length > 0) {
    firstPage = await mapConcurrent([...page], STRUCTURE_LOOKUP_CONCURRENCY,
      ([id, tokens]) => readWithAny(id, tokens, signal));
    if (firstPage.every((hit) => hit !== null)) return firstPage;
  }

  await searchRemaining(page, remaining, search, signal);
  const read = await mapConcurrent(
    [...page],
    STRUCTURE_LOOKUP_CONCURRENCY,
    async ([id, tokens], index) => firstPage[index] ??
      readWithAny(id, firstPage.length ? tokens.slice(1) : tokens, signal),
  );
  return read.filter((structure) => structure !== null);
}
