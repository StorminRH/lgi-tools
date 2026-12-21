import type { CronRefreshSdeResponse } from '@/data/eve-data/api-contract';
import type { CronRouteDeclaration } from '@/composition/pipelines/cron-gate';
import { runSdeCheck } from '@/composition/pipelines/sde-recovery';
import { ADVISORY_LOCKS } from '@/db/advisory-lock';

export const refreshSdeDeclaration: CronRouteDeclaration<CronRefreshSdeResponse> = {
  name: 'cron:sde',
  action: 'cron_sde',
  capability: 'cron.refresh-sde',
  wakeClass: 'batch',
  record: {
    policy: 'always',
    justification: 'daily batch wakes Neon by design and preserves release history',
  },
  lock: {
    key: ADVISORY_LOCKS.sdeIngest,
    busyBody: () => ({
      status: 'busy',
      message: 'Another SDE ingest in flight',
    }),
  },
  work: ({ database }) => runSdeCheck(database, 'primary'),
};
