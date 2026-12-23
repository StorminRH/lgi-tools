import { CONVEX_JOBS } from '@/data/job-runs/convex-jobs';
import { failureReportEndpoint, failureReportSchema } from '@/data/telemetry/api-contract';
import { alertJobStopped } from '@/lib/alerts';
import { bestEffort } from '@/lib/best-effort';
import { recordFailureDetail } from '@/lib/failure-report';
import { checkBearerSecret } from '@/lib/service-auth';
import { apiFailure, apiResponse } from '@/transport/api-response';
import { readJsonBody } from '@/transport/route-body';

/** Where Convex sends the failures of its own jobs, so they are stored and alerted like every other job's. */
// authz: service
// rate-limit: exempt — bearer-secret service auth, not an IP-keyed public surface.
export async function POST(req: Request): Promise<Response> {
  const auth = await checkBearerSecret(req, 'CONVEX_SERVICE_SECRET');
  if (!auth.ok) return apiFailure(failureReportEndpoint, auth.failure);

  const parsed = await readJsonBody(req, failureReportSchema);
  if (!parsed.ok) return apiResponse(failureReportEndpoint, 400, parsed.failure);

  const { stopped, ...report } = parsed.data;
  await recordFailureDetail(report);
  if (stopped) {
    const { scope, reason, attempts, retryable } = report;
    const job = CONVEX_JOBS.find(({ name }) => name === scope)?.label ?? scope;
    await bestEffort(scope, 'stopped alert', null, () => alertJobStopped({ job, reason, attempts, retryable }));
  }
  return apiResponse(failureReportEndpoint, 204);
}
