import type { CronRefreshSdeResponse } from '@/data/eve-data/api-contract';
import type { CronRouteDeclaration } from '@/composition/pipelines/cron-gate';
import { runSdeCheck } from '@/composition/pipelines/sde-recovery';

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
    mode: 'none',
    justification: 'the run downloads and asks ESI; it claims the attempt record and takes the ingest lock itself for each write',
  },
  work: ({ database }) => runSdeCheck(database, 'primary'),
};
