import { z } from 'zod';
import { EVE_CHARACTER_SEARCH_SCOPE } from '@/config/eve-scopes';
import type { SearchCharactersResponse } from '@/data/maps/api-contract';
import { esiPassThrough } from '@/data/esi-store';
import { resolveEntityNamesStrict } from '@/data/eve-data/entity-names';
import { characterPortraitUrl } from '@/lib/eve-image';
import { positiveIdSchema } from '@/lib/id-schemas';
import { esiJsonPostInit } from '@/platform/esi/request-init';
import { firstScopedSearch, scopedLinkedCharacters } from './esi-character-search';

const MAX_TYPEAHEAD_RESULTS = 20;

const universeIdsSchema = z.object({
  characters: z
    .array(
      z.object({
        id: positiveIdSchema,
        name: z.string().min(1),
      }),
    )
    .optional(),
});

function uniqueIds(ids: readonly number[]): number[] {
  return [...new Set(ids)].slice(0, MAX_TYPEAHEAD_RESULTS);
}

/** The typeahead results for a scoped search's first hits, with their names. */
async function typeaheadResponse(found: readonly number[], signal?: AbortSignal): Promise<SearchCharactersResponse> {
  const ids = uniqueIds(found);
  if (ids.length === 0) return { mode: 'typeahead', results: [] };
  const names = await resolveEntityNamesStrict(ids, { interactive: true }, signal);
  return {
    mode: 'typeahead',
    results: ids.flatMap((characterId) => {
      const name = names[String(characterId)];
      return name === undefined
        ? []
        : [{ characterId, name, portraitUrl: characterPortraitUrl(characterId) }];
    }),
  };
}

async function searchExactName(search: string, signal?: AbortSignal): Promise<SearchCharactersResponse> {
  const response = await esiPassThrough('/universe/ids/', undefined, { ...esiJsonPostInit([search]), signal }, { interactive: true });
  if (!response.ok) throw new Error(`Exact ESI character search failed (${response.status})`);

  const parsed = universeIdsSchema.safeParse(await response.json());
  if (!parsed.success) throw new Error('Exact ESI character search returned an invalid body');

  const results = (parsed.data.characters ?? []).map((character) => ({
    characterId: character.id,
    name: character.name,
    portraitUrl: characterPortraitUrl(character.id),
  }));
  return { mode: 'exact', results };
}

export async function searchMapCharacters(
  userId: string,
  search: string,
  signal?: AbortSignal,
): Promise<SearchCharactersResponse> {
  const scoped = await scopedLinkedCharacters(userId, [EVE_CHARACTER_SEARCH_SCOPE]);
  signal?.throwIfAborted();
  if (scoped.length === 0) return searchExactName(search, signal);

  const { first } = await firstScopedSearch(scoped, 'character', search, signal);
  signal?.throwIfAborted();
  return typeaheadResponse(first.ids, signal);
}
