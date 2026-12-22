import type { SDE_MAX_DURATION_SECONDS } from '@/config/sde';
import { unstable_rethrow } from 'next/navigation';
import type { NextRequest } from 'next/server';
import { runMutationRoute } from '@/app/api/mutation-route';
import { runAdminSde } from '@/composition/pipelines/sde-admin';
import { checkAdmin } from '@/composition/route-guards';
import { sdeAdminFormSchema } from '@/data/eve-data/api-contract';
import { conflictFailure, dependencyUnavailableFailure, unexpectedFailure, type AppFailure } from '@/lib/failure';
import { seeOther } from '@/transport/api-response';
import { parseFormBody } from '@/transport/route-body';

export const maxDuration: typeof SDE_MAX_DURATION_SECONDS = 300;

type Outcome = Awaited<ReturnType<typeof runAdminSde>>;
const failures: Partial<Record<Outcome, AppFailure>> = {
  stale: conflictFailure('sde_stale'),
  busy: conflictFailure('sde_busy'),
  'remote-unreachable': dependencyUnavailableFailure('sde_unavailable'),
  failed: unexpectedFailure('sde_failed'),
  'expiry-pending': dependencyUnavailableFailure('sde_expiry_pending'),
};

// authz: admin
export async function POST(request: NextRequest): Promise<Response> {
  return runMutationRoute(request, {
    capability: 'admin.sde-recovery',
    authorize: checkAdmin,
    parse: incoming => parseFormBody(incoming, sdeAdminFormSchema, ['action', 'generation', 'previous']),
    handle: async (_authorization, command) => {
      let outcome: Outcome;
      try {
        outcome = await runAdminSde(command);
      } catch (error) {
        unstable_rethrow(error);
        // A failed connection may leave commit status unknown. Keep database
        // errors out of the redirect and let the live read show what changed.
        outcome = 'failed';
      }
      return seeOther(request, '/admin/health#sde', {
        query: { sde: outcome },
        failure: failures[outcome],
      });
    },
  });
}
