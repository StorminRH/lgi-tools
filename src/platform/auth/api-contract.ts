import { z } from 'zod';
import { CHARACTER_ROLES } from '@/config/character-roles';
import { sanitiseUserText } from '@/lib/sanitise';
import {
  defineEndpoint,
  jsonBody,
  problem,
} from '@/transport/endpoint';

const userIdField = z.string().min(1).max(255).regex(/^[A-Za-z0-9_-]+$/);
const characterIdField = z.coerce.number().int().positive();

/** Why a page guard sent the visitor home: each `?auth_error=` code the home page explains. */
export const AUTH_ERROR_CODES = ['login_required', 'admin_required'] as const;
export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[number];

export const eveTokenRequestSchema = z.object({
  userId: userIdField,
  characterId: z.number().int().positive(),
});

const eveTokenResponseSchema = z.object({
  accessToken: z.string(),
  expiresAt: z.number().int().positive(),
});
export type EveTokenOkResponse = z.infer<typeof eveTokenResponseSchema>;

export const eveTokenEndpoint = defineEndpoint({
  method: 'POST',
  path: '/api/internal/eve-token',
  request: eveTokenRequestSchema,
  responses: {
    200: jsonBody(eveTokenResponseSchema),
    400: problem('invalid_json', 'invalid_body'),
    401: problem('unauthenticated'),
    404: problem('not_found'),
    409: problem('reauth_required'),
    500: problem('not_configured'),
    502: problem('upstream_error'),
  },
});

/** The `?error=` codes the unlink and switch-character form routes redirect back with. */
export type CharacterLinkNotice = 'not_linked' | 'last_character' | 'unlink_failed';

/** The `?error=` codes Better Auth writes to the link page's errorCallbackURL that have their own copy. */
export type BetterAuthLinkError = 'account_already_linked_to_different_user' | "email_doesn't_match";

/** The `?error=` codes Better Auth writes to the sign-in errorCallbackURL (the home page) that have their own copy. */
export type BetterAuthSignInError = 'account_not_linked';

/** The switch-character and unlink forms: one posted character id. */
export const characterIdFormSchema = z.object({
  characterId: characterIdField,
});

const characterChangeResponses = {
  200: jsonBody(z.object({ ok: z.literal(true) })),
  400: problem('invalid_json', 'invalid_body', 'not_linked', 'last_character'),
  401: problem('unauthenticated'),
  403: problem('cross_origin'),
  429: problem('rate_limited'),
  500: problem('unlink_failed', 'unlink_cleanup_failed'),
};

export const switchCharacterEndpoint = defineEndpoint({
  method: 'POST',
  path: '/api/account/active-character',
  request: characterIdFormSchema,
  responses: characterChangeResponses,
});

export const unlinkCharacterEndpoint = defineEndpoint({
  method: 'POST',
  path: '/api/account/characters/unlink',
  request: characterIdFormSchema,
  responses: characterChangeResponses,
});

export const ADMIN_ACCESS_QUERY_MAX_LENGTH = 200;

/** The admin access search text, cleaned; undefined when blank or repeated (?q=a&q=b). */
export function sanitiseAdminAccessQuery(raw: string | readonly string[] | undefined): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = sanitiseUserText(raw, ADMIN_ACCESS_QUERY_MAX_LENGTH);
  return cleaned.length === 0 ? undefined : cleaned;
}

export const adminRoleFormSchema = z.object({
  userId: userIdField,
  nextRole: z.enum(CHARACTER_ROLES),
  q: z.string().max(ADMIN_ACCESS_QUERY_MAX_LENGTH * 4).optional(),
});

export const adminUnlinkFormSchema = z.object({
  userId: userIdField,
  characterId: characterIdField,
});

export const adminReassignFormSchema = z.object({
  characterId: characterIdField,
  fromUserId: userIdField,
});

export const adminRevokeSessionsFormSchema = z.object({
  userId: userIdField,
});

const accountCharacterSchema = z.object({
  characterId: z.number().int().positive(),
  name: z.string(),
  portraitUrl: z.string(),
  needsReconnect: z.boolean(),
  needsLocationReconnect: z.boolean(),
});
const accountCharactersResponseSchema = z.object({
  characters: z.array(accountCharacterSchema),
});
export type AccountCharactersResponse = z.infer<typeof accountCharactersResponseSchema>;
export const accountCharactersEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/account/characters',
  request: null,
  responses: {
    200: jsonBody(accountCharactersResponseSchema),
  },
});

export const purgeCharacterRequestSchema = z.object({
  characterId: z.number().int().positive(),
});
const purgeCharacterResponseSchema = z.object({ accountEmptied: z.boolean() });
export const purgeCharacterEndpoint = defineEndpoint({
  method: 'POST',
  path: '/api/account/purge-character',
  request: purgeCharacterRequestSchema,
  responses: {
    200: jsonBody(purgeCharacterResponseSchema),
    400: problem('invalid_json', 'invalid_body', 'not_linked'),
    401: problem('unauthenticated'),
    403: problem('cross_origin'),
    429: problem('rate_limited'),
  },
});

const accountDeleteResponseSchema = z.object({ ok: z.literal(true) });
export const accountDeleteEndpoint = defineEndpoint({
  method: 'POST',
  path: '/api/account/delete',
  request: null,
  responses: {
    200: jsonBody(accountDeleteResponseSchema),
    401: problem('unauthenticated'),
    403: problem('cross_origin'),
    429: problem('rate_limited'),
  },
});

const sessionsRevokeResponseSchema = z.object({ revoked: z.number() });
export const sessionsRevokeEndpoint = defineEndpoint({
  method: 'POST',
  path: '/api/account/sessions/revoke',
  request: null,
  responses: {
    200: jsonBody(sessionsRevokeResponseSchema),
    401: problem('unauthenticated'),
    403: problem('cross_origin'),
    429: problem('rate_limited'),
  },
});

export const setCorpDataSharingRequestSchema = z.object({
  corporationId: z.number().int().positive(),
  enabled: z.boolean(),
});
const corpDataSharingResponseSchema = z.object({
  corporationId: z.number(),
  enabled: z.boolean(),
});
export const setCorpDataSharingEndpoint = defineEndpoint({
  method: 'POST',
  path: '/api/account/corp-sharing',
  request: setCorpDataSharingRequestSchema,
  responses: {
    200: jsonBody(corpDataSharingResponseSchema),
    400: problem('invalid_json', 'invalid_body'),
    401: problem('unauthenticated'),
    403: problem('not_corp_member', 'not_director', 'cross_origin'),
  },
});
