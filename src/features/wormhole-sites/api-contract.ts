import { z } from 'zod';
import { pathIdParamSchema } from '@/lib/id-schemas';
import { defineEndpoint, jsonBody, problem } from '@/transport/endpoint';
import { SITE_TYPES, WORMHOLE_CLASSES } from './site-taxonomy';

export const sitesQuerySchema = z.object({
  type: z.enum(SITE_TYPES).optional(),
  class: z.enum(WORMHOLE_CLASSES).optional(),
});

const siteMetadataShape = {
  id: z.number(),
  name: z.string(),
  siteType: z.enum(SITE_TYPES),
  wormholeClass: z.enum(WORMHOLE_CLASSES).nullable(),
  signatureLabel: z.string(),
  sourceTab: z.string(),
  blueLootIsk: z.number().nullable(),
  iskPerEhp: z.number().nullable(),
};

const siteListApiItemSchema = z.object({
  ...siteMetadataShape,
  sheetResourceValueIsk: z.number().nullable(),
});

export const sitesListResponseSchema = z.array(siteListApiItemSchema);

export type SiteListApiItem = z.infer<typeof siteListApiItemSchema>;

export const sitesEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/sites',
  request: null,
  query: sitesQuerySchema,
  responses: {
    200: jsonBody(sitesListResponseSchema),
    400: problem('invalid_query'),
  },
});

const npcSchema = z.object({
  id: z.number(),
  orderInWave: z.number(),
  triggerLabel: z.string().nullable(),
  quantity: z.number(),
  sleeperName: z.string(),
  sleeperClassCode: z.string(),
  scram: z.number().nullable(),
  web: z.number().nullable(),
  neut: z.number().nullable(),
  rrep: z.number().nullable(),
  sig: z.number().nullable(),
  speed: z.number().nullable(),
  distance: z.number().nullable(),
  velocity: z.number().nullable(),
  dps: z.number().nullable(),
  // Optional for older scanner responses. Existing DPS and EWAR counts stay per ship.
  groupDps: z.number().nullable().optional(),
  neutGjPerSecond: z.number().nullable().optional(),
  alpha: z.number().nullable(),
  ehp: z.number().nullable(),
});

const waveSchema = z.object({
  id: z.number(),
  waveNumber: z.number(),
  waveLabel: z.string(),
  ewScram: z.number().nullable(),
  ewWeb: z.number().nullable(),
  ewNeut: z.number().nullable(),
  ewRrep: z.number().nullable(),
  dpsTotal: z.number(),
  alphaTotal: z.number(),
  ehpTotal: z.number(),
  npcs: z.array(npcSchema),
});

const siteResourceSchema = z.object({
  id: z.number(),
  orderInSite: z.number(),
  resourceKind: z.string(),
  resourceName: z.string(),
  units: z.number().nullable(),
  volumeM3: z.number().nullable(),
  iskPerM3: z.number().nullable(),
  totalIsk: z.number().nullable(),
  typeId: z.number().nullable(),
  liveIsk: z.number().nullable(),
  effectiveIsk: z.number().nullable(),
  liveEligible: z.boolean(),
});

export const siteDetailSchema = z.object({
  ...siteMetadataShape,
  resourceValueIsk: z.number().nullable(),
  waves: z.array(waveSchema),
  resources: z.array(siteResourceSchema),
});

export type ApiNpc = z.infer<typeof npcSchema>;
export type ApiWave = z.infer<typeof waveSchema>;
export type ApiSiteResource = z.infer<typeof siteResourceSchema>;
export type ApiSiteDetail = z.infer<typeof siteDetailSchema>;

/** The list is sheet data, which moves only when it is imported. */
export const SITE_LIST_CACHE_CONTROL = 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400';

/** A site can carry stored prices, which a refresh rewrites every few minutes at most. */
export const SITE_DETAIL_CACHE_CONTROL = 'public, max-age=60, s-maxage=300, stale-while-revalidate=3600';

const siteIdParamSchema = z.object({ id: pathIdParamSchema });

export const siteDetailEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/sites/[id]',
  request: null,
  params: siteIdParamSchema,
  responses: {
    200: jsonBody(siteDetailSchema),
    400: problem('invalid_query'),
    404: problem('not_found'),
  },
});
