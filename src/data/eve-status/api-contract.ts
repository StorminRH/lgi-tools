import { z } from 'zod';
import { defineEndpoint, jsonBody } from '@/transport/endpoint';
import type { ServerStatus } from './types';

export const statusSchema = z.union([
  z.object({ state: z.enum(['online', 'vip']), players: z.number(), startedAt: z.string().nullable() }),
  z.object({ state: z.literal('offline') }),
  z.object({ state: z.literal('unknown') }),
]) satisfies z.ZodType<ServerStatus>;

export const statusEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/eve/status',
  request: null,
  responses: { 200: jsonBody(statusSchema) },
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
  responses: { 200: jsonBody(z.array(section)) },
});

export const STATUS_CACHE_CONTROL = 'public, max-age=30, s-maxage=30, stale-while-revalidate=60';
