import { z } from 'zod';
import {
  defineEndpoint,
  emptyBody,
  problem,
} from '@/transport/endpoint';
import { FEATURE_ACTIONS } from './types';

export const telemetryRequestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('page_view'),
    metadata: z.record(z.string(), z.unknown()).optional(),
  }),
  z.strictObject({
    action: z.enum(FEATURE_ACTIONS),
    metadata: z.strictObject({ visitor_id: z.uuid().optional() }),
  }),
]);

export const telemetryEndpoint = defineEndpoint({
  method: 'POST',
  path: '/api/telemetry',
  request: telemetryRequestSchema,
  responses: {
    204: emptyBody(),
    400: problem('invalid_json', 'invalid_body', 'metadata_too_large'),
    429: problem('rate_limited'),
  },
});
