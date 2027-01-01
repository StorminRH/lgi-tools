import { isAPIError } from 'better-auth/api';
import { headers } from 'next/headers';
import type { NextRequest } from 'next/server';
import { runMutationRoute } from '@/app/api/mutation-route';
import { emitUsageEvent } from '@/data/telemetry/usage-events';
import { rateLimitPreflight } from '@/app/api/rate-limit-preflight';
import { unexpectedFailure, validationFailure, type AppFailure } from '@/lib/failure';
import { apiFailure, apiResponse, problemResponse, seeOther } from '@/transport/api-response';
import { identityProjectionRunners } from '@/composition/map-access-identity';
import { characterIdFormSchema, unlinkCharacterEndpoint, type CharacterLinkNotice } from '@/platform/auth/api-contract';
import { auth } from '@/composition/auth';
import { unlinkCharacter } from '@/platform/auth/character-unlink';
import { listCharacterLinks, notLinkedFailure } from '@/platform/auth/linked-characters';
import { expireCachedSession } from '@/composition/cached-session';
import { checkSession } from '@/composition/route-guards';
import { parseFormBody, readJsonBody } from '@/transport/route-body';

const CHARACTERS_PAGE = '/settings/characters';

const UNLINK_FAILURE_LOGS = {
  'revocation-failed': '[account/unlink] map access revocation failed',
  'remove-failed': '[account/unlink] unlinkAccount failed',
  'cleanup-failed': '[account/unlink] cleanup failed',
} as const;

/** Back to the characters page with the notice for `error`, recording `failure`. */
function notice(request: Request, json: boolean, error: CharacterLinkNotice, failure: AppFailure): Response {
  if (json) return apiFailure(unlinkCharacterEndpoint, failure);
  return seeOther(request, CHARACTERS_PAGE, { query: { error }, failure });
}

// authz: auth
export async function POST(request: NextRequest): Promise<Response> {
  const json = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() === 'application/json';
  return runMutationRoute(request, {
    endpoint: json ? unlinkCharacterEndpoint : undefined,
    capability: 'account.unlink-character',
    preflight: rateLimitPreflight(
      request,
      { name: 'account-unlink', perMinute: 10 },
      problemResponse,
    ),
    authorize: checkSession,
    parse: (incoming) => json ? readJsonBody(incoming, unlinkCharacterEndpoint.request)
      : parseFormBody(incoming, characterIdFormSchema, ['characterId']),
    handle: async ({ session }, { characterId }) => {
      const linked = await listCharacterLinks(session.user.id);
      const link = linked.find((c) => c.characterId === characterId);
      if (!link) {
        return notice(request, json, 'not_linked', notLinkedFailure());
      }
      if (linked.length <= 1) {
        return notice(request, json, 'last_character', validationFailure('last_character'));
      }

      let removed = false;
      const outcome = await unlinkCharacter({
        userId: session.user.id,
        characterId,
        runners: identityProjectionRunners,
        remove: async () => {
          // Better Auth rechecks ownership and the last-account rule at removal.
          try {
            await auth.api.unlinkAccount({
              body: { accountId: link.accountRowId },
              headers: await headers(),
            });
          } catch (error) {
            if (isAPIError(error) && error.body?.code === 'ACCOUNT_NOT_FOUND') return false;
            throw error;
          }
          removed = true;
          return true;
        },
      }).catch((error: unknown) => {
        // Cleanup can throw after the unlink committed and the active character changed.
        if (!removed) throw error;
        return { reason: 'cleanup-failed', error } as const;
      });
      if ('error' in outcome) {
        console.error(UNLINK_FAILURE_LOGS[outcome.reason], outcome.error);
        if (outcome.reason === 'cleanup-failed') {
          const failure = unexpectedFailure('unlink_cleanup_failed', outcome.error);
          return expireCachedSession(request, problemResponse(failure));
        }
        return notice(request, json, 'unlink_failed', unexpectedFailure('unlink_failed', outcome.error));
      }

      if (outcome.removed) {
        emitUsageEvent('account/characters/unlink', {
          action: 'character_unlink',
          characterId: session.characterId,
          metadata: { userId: session.user.id, unlinkedCharacterId: characterId },
        });
      }

      const response = json ? apiResponse(unlinkCharacterEndpoint, 200, { ok: true }) : seeOther(request, CHARACTERS_PAGE);
      return expireCachedSession(request, response);
    },
  });
}
