import { z } from 'zod';
import { defineEndpoint, jsonBody, problem } from '@/transport/endpoint';

const snapshotActionSchema = z.object({
  action: z.enum(['promote', 'reject']),
  snapshotId: z.coerce.number().int().positive(),
});

const refreshActionSchema = z.object({
  action: z.literal('refresh'),
  snapshotId: z.undefined().optional(),
});

export const whStaticsAdminFormSchema = z.union([
  snapshotActionSchema,
  refreshActionSchema,
]);

export type WhStaticsRefreshResult =
  | { readonly status: 'unchanged' }
  | { readonly status: 'feed-unavailable'; readonly reason: string }
  | { readonly status: 'busy' }
  | { readonly status: 'stale-observation' }
  | {
      readonly status: 'snapshot-pending';
      readonly snapshotId: number;
      readonly feedVersion: string;
      readonly systemCount: number;
      readonly assignmentCount: number;
      readonly totalDifferences: number;
      readonly disagreementCount: number;
    };

/** The `?outcome=` codes the statics review form route redirects back with. */
export type WhStaticsReviewOutcome =
  | WhStaticsRefreshResult['status']
  | 'promoted'
  | 'rejected'
  | 'snapshot-empty'
  | 'snapshot-not-pending';

export type CronRefreshWhStaticsResponse = WhStaticsRefreshResult;

const systemStaticsParamsSchema = z.object({
  systemId: z.coerce.number().int().positive().safe(),
});

const systemStaticsResponseSchema = z.object({
  statics: z.array(z.string()),
});

export const systemStaticsEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/universe/statics/[systemId]',
  request: null,
  params: systemStaticsParamsSchema,
  responses: {
    200: jsonBody(systemStaticsResponseSchema),
  },
});

export const staticsVersionEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/universe/statics',
  request: null,
  responses: { 200: jsonBody(z.object({ version: z.string().min(1).max(64) })) },
});

export const staticsAssetEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/universe/assets/[version]/statics',
  request: null,
  params: z.object({ version: z.string().min(1).max(64) }),
  responses: {
    200: jsonBody(z.object({
      version: z.string(),
      systems: z.array(z.tuple([z.number().int().positive(), z.array(z.string())])),
    })),
    404: problem('asset_version_not_found'),
  },
});
