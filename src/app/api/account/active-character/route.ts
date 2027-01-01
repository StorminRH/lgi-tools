import type { NextRequest } from 'next/server';
import { runMutationRoute } from '@/app/api/mutation-route';
import { emitUsageEvent } from '@/data/telemetry/usage-events';
import { rateLimitPreflight } from '@/app/api/rate-limit-preflight';
import { apiResponse, problemResponse, seeOther } from '@/transport/api-response';
import { characterIdFormSchema, switchCharacterEndpoint } from '@/platform/auth/api-contract';
import { notLinkedFailure, setActiveCharacter } from '@/platform/auth/linked-characters';
import { expireCachedSession } from '@/composition/cached-session';
import { checkSession } from '@/composition/route-guards';
import { parseFormBody, readJsonBody } from '@/transport/route-body';

const CHARACTERS_PAGE = '/settings/characters';

// authz: auth
export async function POST(request: NextRequest): Promise<Response> {
  const json = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() === 'application/json';
  return runMutationRoute(request, {
    endpoint: json ? switchCharacterEndpoint : undefined,
    capability: 'account.switch-active-character',
    preflight: rateLimitPreflight(
      request,
      { name: 'account-switch', perMinute: 30 },
      problemResponse,
    ),
    authorize: checkSession,
    parse: (incoming) => json ? readJsonBody(incoming, switchCharacterEndpoint.request)
      : parseFormBody(incoming, characterIdFormSchema, ['characterId']),
    handle: async ({ session }, { characterId }) => {
      if (!(await setActiveCharacter(session.user.id, characterId))) {
        if (json) return apiResponse(switchCharacterEndpoint, 400, notLinkedFailure());
        return seeOther(request, CHARACTERS_PAGE, {
          query: { error: 'not_linked' },
          failure: notLinkedFailure(),
        });
      }

      emitUsageEvent('account/active-character', {
        action: 'character_switch',
        characterId: session.characterId,
        metadata: { userId: session.user.id, toCharacterId: characterId },
      });

      const response = json ? apiResponse(switchCharacterEndpoint, 200, { ok: true }) : seeOther(request, CHARACTERS_PAGE);
      return expireCachedSession(request, response);
    },
  });
}
