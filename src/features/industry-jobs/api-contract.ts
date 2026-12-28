import { refreshStateSchema } from '@/lib/live-dataset';
import { z } from 'zod';
import { defineEndpoint, jsonBody } from '@/transport/endpoint';
import { industryJobSchema } from './esi-projection';

const characterJobsDataSchema = z.object({
  jobs: z.array(industryJobSchema),
});

const viewerJobsSchema = z.object({
  characterId: z.number(),
  data: characterJobsDataSchema.nullable(),
  lastRefreshedAt: z.number().nullable(),
});

const jobsResponseSchema = z.object({
  characters: z.array(viewerJobsSchema),
  names: z.record(z.string(), z.string()),
  refreshing: refreshStateSchema,
});

export type JobsResponse = z.infer<typeof jobsResponseSchema>;

export const industryJobsEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/account/industry-jobs',
  request: null,
  responses: {
    200: jsonBody(jobsResponseSchema),
  },
});

const viewerCorpJobsSchema = z.object({
  corporationId: z.number(),
  data: characterJobsDataSchema.nullable(),
  lastRefreshedAt: z.number().nullable(),
  syncError: z.string().nullable(),
});

const corpJobsResponseSchema = z.object({
  corporations: z.array(viewerCorpJobsSchema),
  names: z.record(z.string(), z.string()),
  /** Corporation and installer names. */
  entityNames: z.record(z.string(), z.string()),
  /** The ids without a fresh stored answer, for the client to look up apart from the jobs. An aged-out name is still in `entityNames`. */
  pendingEntityIds: z.array(z.number()),
  refreshing: refreshStateSchema,
});

export type CorpJobsResponse = z.infer<typeof corpJobsResponseSchema>;

export const corpIndustryJobsEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/account/corp-industry-jobs',
  request: null,
  responses: {
    200: jsonBody(corpJobsResponseSchema),
  },
});

const slotCapacitySchema = z.object({
  manufacturing: z.number().int(),
  science: z.number().int(),
  reactions: z.number().int(),
});

const viewerSlotsSchema = z.object({
  characterId: z.number(),
  slots: slotCapacitySchema,
  synced: z.boolean(),
  // Levels of the slot and job-time skills only, keyed by skill type id; null until synced.
  levels: z.record(z.string(), z.number().int()).nullable(),
});

const industrySlotsResponseSchema = z.object({
  characters: z.array(viewerSlotsSchema),
  refreshing: refreshStateSchema,
});

export type ViewerSlots = z.infer<typeof viewerSlotsSchema>;
export type IndustrySlotsResponse = z.infer<typeof industrySlotsResponseSchema>;

export const industrySlotsEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/account/industry-slots',
  request: null,
  responses: {
    200: jsonBody(industrySlotsResponseSchema),
  },
});
