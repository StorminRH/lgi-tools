import { z } from 'zod';
import { int4IdSchema } from '@/lib/id-schemas';
import { defineEndpoint, emptyBody, jsonBody, problem } from '@/transport/endpoint';

export const GUEST_COOKIE = 'lgi_announcement';
export const TITLE_LIMIT = 64;
export const MESSAGE_LIMIT = 240;
export const MAX_HOURS = 720;
export const kindSchema = z.enum(['update', 'feature', 'maintenance']);
export const audienceSchema = z.enum(['everyone', 'members', 'guests']);

const content = z.object({
  title: z.string().trim().min(1).max(TITLE_LIMIT),
  message: z.string().trim().min(1).max(MESSAGE_LIMIT),
  kind: kindSchema,
  audience: audienceSchema,
});
const revision = z.union([z.literal(0), int4IdSchema]);
const announcement = content.extend({ revision, expiresAt: z.number() });
export type Announcement = z.infer<typeof announcement>;
export type AnnouncementSlot = { current: Announcement | null; revision: number };
export type AnnouncementContent = z.infer<typeof content>;

export const publishSchema = content.extend({
  action: z.literal('publish'),
  revision,
  hours: z.number().int().min(1).max(MAX_HOURS),
});
export const editSchema = z.discriminatedUnion('action', [
  publishSchema,
  z.object({ action: z.literal('withdraw'), revision: int4IdSchema }),
]);
export type AnnouncementEdit = z.infer<typeof editSchema>;

export const editAnnouncementEndpoint = defineEndpoint({
  path: '/api/admin/announcements',
  method: 'POST',
  request: editSchema,
  responses: {
    200: jsonBody(announcement),
    400: problem('invalid_body', 'invalid_json'),
    403: problem('forbidden', 'cross_origin'),
    409: problem('announcement_changed'),
  },
});

export const visitSchema = z.object({ userId: z.string().nullable() });
export const visitAnnouncementEndpoint = defineEndpoint({
  path: '/api/announcements',
  method: 'POST',
  request: visitSchema,
  responses: {
    200: jsonBody(z.object({ announcement: announcement.nullable() })),
    400: problem('invalid_body', 'invalid_json'),
    403: problem('cross_origin'),
  },
});

export const seenSchema = z.object({ userId: z.string(), revision: int4IdSchema });
/** Records that a member's page has shown a post. */
export const seenAnnouncementEndpoint = defineEndpoint({
  path: '/api/announcements/seen',
  method: 'POST',
  request: seenSchema,
  responses: {
    204: emptyBody(),
    400: problem('invalid_body', 'invalid_json'),
    401: problem('unauthenticated'),
    403: problem('cross_origin'),
  },
});
