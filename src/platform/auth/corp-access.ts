import { isExpired } from '@/data/esi-store';
import type { AffiliationRefreshOutcome } from './affiliation';
import { recordCorpAccessDecision, type CachedAffiliation } from './affiliation-store';

export type CorpAccessReason = 'member' | 'not_member';

export interface CorpAccessDecision {
  readonly allowed: boolean;
  readonly reason: CorpAccessReason;
  readonly characterId: number | null;
}

export interface UserCorpAccess {
  readonly userId: string;
  readonly resolvedAt: number;
  readonly allCharacterIds: readonly number[];
  readonly authorizedCharacterIds: readonly number[];
  readonly corporationIds: readonly number[];
  readonly characterIdsByCorporation: Readonly<Record<number, readonly number[]>>;
  readonly refreshTransientFailure: boolean;
}

/** What a refresh just learned, for the request that ran it. */
export type RefreshEvidence = Pick<AffiliationRefreshOutcome, 'transientFailure' | 'verifiedIds'>;

const NO_REFRESH: RefreshEvidence = { transientFailure: false, verifiedIds: new Set() };

export function createCorpAccessSnapshot(
  userId: string,
  affiliations: readonly CachedAffiliation[],
  refresh: RefreshEvidence = NO_REFRESH,
  resolvedAt = Date.now(),
): UserCorpAccess {
  const members: Record<number, number[]> = {};
  for (const row of affiliations) {
    // An affiliation past CCP's expiry grants nothing, unless this request has just had it from CCP.
    const current = refresh.verifiedIds.has(row.characterId) || !isExpired(row.expiresAt?.getTime() ?? null, resolvedAt);
    if (row.sharedAccessEligible && row.corporationId !== null && current) {
      (members[row.corporationId] ??= []).push(row.characterId);
    }
  }
  for (const ids of Object.values(members)) Object.freeze(ids);
  return Object.freeze({
    userId,
    resolvedAt,
    allCharacterIds: Object.freeze(affiliations.map((row) => row.characterId)),
    authorizedCharacterIds: Object.freeze(affiliations.filter((row) => row.sharedAccessEligible).map((row) => row.characterId)),
    corporationIds: Object.freeze(Object.keys(members).map(Number).sort((a, b) => a - b)),
    characterIdsByCorporation: Object.freeze(members),
    refreshTransientFailure: refresh.transientFailure,
  });
}

export async function authorizeCorpMutation(access: UserCorpAccess, corporationId: number): Promise<CorpAccessDecision> {
  const characterId = access.characterIdsByCorporation[corporationId]?.[0] ?? null;
  const allowed = characterId !== null;
  const reason: CorpAccessReason = allowed ? 'member' : 'not_member';
  await recordCorpAccessDecision({ userId: access.userId, corporationId, characterId, allowed, reason });
  return { allowed, reason, characterId };
}
