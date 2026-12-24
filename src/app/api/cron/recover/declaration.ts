import type { CronRefreshSdeResponse } from '@/data/eve-data/api-contract';
import type { CronRouteDeclaration } from '@/composition/pipelines/cron-gate';
import { runSdeCheck } from '@/composition/pipelines/sde-recovery';
import { refreshSdeDeclaration } from '../refresh-sde/declaration';

export const recoverSdeDeclaration: CronRouteDeclaration<CronRefreshSdeResponse> = {
  ...refreshSdeDeclaration,
  wakeClass: 'idle-silent',
  record: { policy: 'noteworthy' },
  work: ({ database }) => runSdeCheck(database, 'recovery'),
};
