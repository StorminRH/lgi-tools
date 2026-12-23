import type { CronRefreshSdeResponse } from '@/data/eve-data/api-contract';
import type { CronRouteDeclaration } from '@/composition/pipelines/cron-gate';
import { runSdeCheck } from '@/composition/pipelines/sde-recovery';

export const refreshSdeDeclaration: CronRouteDeclaration<CronRefreshSdeResponse> = {
  name: 'cron:sde',
  action: 'cron_sde',
  capability: 'cron.refresh-sde',
  wakeClass: 'batch',
  retry: {
    requests: {
      mode: 'none',
      justification: 'an interrupted download starts again from the manifest, which only a new check may read',
    },
    laterToday: {
      mode: 'self',
      primary: '11:30',
      justification: 'claims its own attempt record under the ingest lock and stops only on a contract failure (sde-recovery.ts)',
    },
  },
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
