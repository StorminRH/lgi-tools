import { z } from 'zod';
import {
  defineEndpoint,
  emptyBody,
  problem,
} from '@/transport/endpoint';
import { ERROR_CLASS, SERVICE_NAME } from '@/lib/failure-reason';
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

/** One failure Convex handled, already described without quoting it. `stopped` asks for the alert that a job will not be tried again. */
export const failureReportSchema = z.strictObject({
  scope: z.string().regex(/^[a-z][a-z0-9:/-]{0,63}$/),
  step: z.string().min(1).max(100),
  service: z.string().regex(SERVICE_NAME).nullable(),
  errorClass: z.string().regex(ERROR_CLASS),
  reason: z.string().min(1).max(200),
  retryable: z.boolean(),
  attempts: z.number().int().positive().nullable(),
  stopped: z.boolean(),
});

export const failureReportEndpoint = defineEndpoint({
  method: 'POST',
  path: '/api/internal/failure-report',
  request: failureReportSchema,
  responses: {
    204: emptyBody(),
    400: problem('invalid_json', 'invalid_body'),
    401: problem('unauthenticated'),
    500: problem('not_configured'),
    // The report is stored, but nobody was told that the job has stopped.
    502: problem('alert_failed'),
  },
});
