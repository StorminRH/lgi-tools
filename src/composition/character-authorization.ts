import { cache } from 'react';
import { enqueueAffectedMapAccessChanges } from '@/data/maps/queries';
import { bestEffort } from '@/lib/best-effort';
import { oncePerCooldown } from '@/lib/cooldown';
import { mapConcurrent } from '@/lib/fan-out';
import { authorizationCheckKey } from '@/platform/auth/authorization-policy';
import {
  acknowledgeAuthorizationAccessChange,
  claimAuthorization,
  hasAuthorizationWork,
  listAuthorizationAccessChanges,
  listDueAuthorizations,
  suspendOverdueAuthorizations,
} from '@/platform/auth/authorization-store';
import { parseLinkedAccountId } from '@/platform/auth/eve-account-shared';
import { getFreshAccessTokenForCharacter } from '@/platform/auth/eve-token-service';
import { settleActiveCharacter } from '@/platform/auth/linked-characters';
import { reconcileAffiliationAccess, reconcileAffiliationAccessOnVisit } from './map-affiliation-access';

const AUTHORIZATION_CONCURRENCY = 4;

async function publishAccessChanges(userId: string): Promise<void> {
  await suspendOverdueAuthorizations(userId);
  for (const change of await listAuthorizationAccessChanges(userId)) {
    if (change.changedAt === null) continue;
    const characterId = parseLinkedAccountId(change.characterId);
    // Persist into the existing map outbox before acknowledging. A crash only causes a harmless replay.
    // A malformed account id grants no map access, so its change is acknowledged with nothing to enqueue.
    if (characterId !== null) await enqueueAffectedMapAccessChanges(characterId);
    await acknowledgeAuthorizationAccessChange(change.id, change.changedAt);
  }
  await reconcileAffiliationAccess();
}

/**
 * Verifies one user's linked characters while that user is on the site. Each
 * character is re-checked with EVE at most daily; nothing runs for absent users.
 */
export async function checkCharacterAuthorizations(userId: string): Promise<void> {
  if (!await hasAuthorizationWork(userId)) {
    await reconcileAffiliationAccessOnVisit();
    return;
  }
  const deadline = Date.now() + 35_000;
  // Revoke already-known invalid/overdue access before any slow network requests.
  await publishAccessChanges(userId);
  const due = await listDueAuthorizations(userId);
  // A failed claim (store outage) rejects the run and stops further claims.
  await mapConcurrent(due, AUTHORIZATION_CONCURRENCY, async (candidate) => {
    if (Date.now() >= deadline) return;
    if (!await claimAuthorization(candidate.id)) return;
    const characterId = parseLinkedAccountId(candidate.characterId);
    if (characterId === null) return;
    // The claim expires, so a process/network failure cannot strand the character.
    await bestEffort('character-authorization', 'check', candidate.characterId, () =>
      getFreshAccessTokenForCharacter(characterId, { forceRefresh: true }),
    );
  });
  await publishAccessChanges(userId);
}

const CHECK_COOLDOWN_SECONDS = 5 * 60;

/**
 * The check every signed-in request schedules. It reaches the database once
 * per user in five minutes, sooner once a token refresh confirms a lost grant,
 * and also settles the active character, which sessions read as stored.
 */
export const checkUserCharacterAuthorizations = cache((userId: string): Promise<void> =>
  bestEffort('character-authorization', 'background check', userId, () =>
    oncePerCooldown(authorizationCheckKey(userId), CHECK_COOLDOWN_SECONDS, async () => {
      try {
        await settleActiveCharacter(userId);
      } finally {
        // Revocations must run even if repairing the display identity fails.
        await checkCharacterAuthorizations(userId);
      }
    }),
  ),
);
