'use client';

import type { HullName } from '@/components/composition/industry-workspace/FacilitiesPanel';
import { ProfileWorkspace } from '@/components/composition/industry-workspace/ProfileWorkspace';
import { useCorpJobsLive } from '@/features/industry-jobs/use-corp-jobs-live';
import { useJobsLive } from '@/features/industry-jobs/use-jobs-live';

export interface LandingProps {
  characterIds: number[];
  corpEligibleCharacterIds: number[] | null;
  skillEligibleCharacterIds: number[];
  hulls: HullName[];
}

function WithCorporationJobs({ props, jobs }: { props: LandingProps; jobs: ReturnType<typeof useJobsLive> }) {
  const corp = useCorpJobsLive(props.corpEligibleCharacterIds);
  return <ProfileWorkspace {...props} jobs={jobs} corp={corp} corpEligible />;
}

const NO_CORP_JOBS = { corporations: [], loading: false, failed: false };

export function IndustryLanding(props: LandingProps) {
  const jobs = useJobsLive(props.characterIds);
  return props.corpEligibleCharacterIds?.length !== 0
    ? <WithCorporationJobs props={props} jobs={jobs} />
    : <ProfileWorkspace {...props} jobs={jobs} corp={NO_CORP_JOBS} corpEligible={false} />;
}
