import { recordExpiryFor } from '@/data/esi-store';
import type { EsiFetchOptions } from '@/platform/esi';
import { affiliationKey } from './affiliation-key';
import { fetchAffiliations, type AffiliationAnswer } from './affiliation-source';
import { captureAffiliationObservedAt, updateAffiliations } from './affiliation-store';
import { reportFailure } from '@/lib/failure-report';

export interface AffiliationRefreshOutcome {
  readonly refreshed: number;
  readonly accessChanged: boolean;
  readonly transientFailure: boolean;
  /** The characters CCP answered for and whose rows have stood: this request may act on them whatever their expiry. */
  readonly verifiedIds: ReadonlySet<number>;
}

const NOBODY: ReadonlySet<number> = new Set();

/** Each batch's expiry, recorded per character once its rows have stood, so the next view asks only when CCP says to. */
async function recordAnswers(answers: readonly AffiliationAnswer[]): Promise<void> {
  for (const answer of answers) {
    await recordExpiryFor(answer.characterIds.map(affiliationKey), answer.stamp);
  }
}

export async function refreshAffiliationsWithOutcome(
  characterIds: number[],
  opts?: EsiFetchOptions,
): Promise<AffiliationRefreshOutcome> {
  if (characterIds.length === 0) return { refreshed: 0, accessChanged: false, transientFailure: false, verifiedIds: NOBODY };
  try {
    const observedAt = await captureAffiliationObservedAt();
    const result = await fetchAffiliations(characterIds, opts);
    const persisted = await updateAffiliations(result.rows, observedAt);
    await recordAnswers(result.answers);
    return {
      ...persisted,
      transientFailure: result.transientFailure,
      verifiedIds: new Set(result.answers.flatMap((answer) => answer.characterIds)),
    };
  } catch (err) {
    await reportFailure('auth/affiliation', 'refresh', err);
    return { refreshed: 0, accessChanged: false, transientFailure: true, verifiedIds: NOBODY };
  }
}
