import { z } from 'zod';
import { defineEndpoint, jsonBody } from '@/transport/endpoint';
import type { ServerStatus } from './types';

export const statusSchema = z.union([
  z.object({ state: z.enum(['online', 'vip']), players: z.number(), startedAt: z.string().nullable() }),
  z.object({ state: z.literal('offline') }),
  z.object({ state: z.literal('unknown') }),
]) satisfies z.ZodType<ServerStatus>;

const snapshot = z.object({ status: statusSchema, asOf: z.number() });
export type StatusSnapshot = z.infer<typeof snapshot>;

export const statusEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/eve/status',
  request: null,
  responses: { 200: jsonBody(snapshot) },
});

const section = z.object({
  heading: z.string(),
  rows: z.array(z.object({
    label: z.string(),
    value: z.string(),
    level: z.enum(['green', 'amber', 'red', 'neutral']),
  })),
});

export const statusDetailsEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/eve/status/details',
  request: null,
  responses: { 200: jsonBody(snapshot.extend({ sections: z.array(section) })) },
});

export function statusCacheControl(status: ServerStatus) {
  return status.state === 'unknown' ? 'no-store' : 'public, max-age=30, s-maxage=30, stale-while-revalidate=60';
}
