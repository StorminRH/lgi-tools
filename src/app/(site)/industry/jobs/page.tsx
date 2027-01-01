import { Suspense } from 'react';
import { buildPageMetadata } from '@/lib/page-metadata';
import { JobsContent, JobsLoading } from './JobsContent';

export const metadata = buildPageMetadata({
  title: 'Active Jobs — Industry Planner',
  description: 'Your Eve Online industry jobs across every linked character and corporation, live as they run.',
  canonical: '/industry/jobs',
});

export default function IndustryJobsPage() {
  return (
    <div>
      <h1 className="sr-only">Active jobs</h1>
      <Suspense fallback={<JobsLoading />}>
        <JobsContent />
      </Suspense>
    </div>
  );
}
