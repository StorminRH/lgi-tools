import { Suspense } from 'react';
import type { ReactNode } from 'react';
import { Skeleton, SkeletonGroup } from '@/components/ui/skeleton';
import { NavRailLayout } from '@/components/ui/nav-rail';
import { PageHead } from '@/components/ui/page-head';
import { PageShell } from '@/components/ui/page-shell';
import { AdminGate } from './AdminGate';
import { AdminRail, AdminRailFallback } from './AdminRail';

function AdminSkeleton() {
  return (
    <SkeletonGroup label="Loading admin console" className="flex flex-col gap-5">
      <Skeleton className="h-9 w-36" />
      <div className="grid gap-5 lg:grid-cols-[14rem_1fr]">
        <Skeleton className="h-12 rounded-card lg:h-80" />
        <Skeleton className="h-80 rounded-card" />
      </div>
    </SkeletonGroup>
  );
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <PageShell mode="workspace">
      <Suspense fallback={<AdminSkeleton />}>
        <AdminGate>
          <div className="relative flex flex-col gap-0 pb-20">
            <PageHead title="Admin" />
            <NavRailLayout
              data-admin-layout
              rail={
                <Suspense fallback={<AdminRailFallback />}>
                  <AdminRail />
                </Suspense>
              }
              contentProps={{ 'data-admin-content': true }}
              contentClassName="flex flex-col gap-5"
            >
              {children}
            </NavRailLayout>
          </div>
        </AdminGate>
      </Suspense>
    </PageShell>
  );
}
