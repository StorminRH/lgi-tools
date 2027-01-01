'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import { EveSignInButton } from '@/components/composition/account/LoginButton';
import { EmptyState } from '@/components/ui/empty-state';
import { LoadFailed } from '@/components/ui/load-failed';
import { Skeleton } from '@/components/ui/skeleton';
import { structureManagerEndpoint } from '@/features/custom-structures/api-contract';
import { useResourceRead } from '@/lib/use-resource-read';
import { useAuth } from '@/platform/auth/components/AuthProvider';
import { type ReadIdentity, sameReadIdentity, useReadIdentity } from '@/platform/auth/read-identity';
import { apiFetch } from '@/transport/api-client';

const StructuresManager = dynamic(() => import('@/components/composition/industry-workspace/StructuresManager')
  .then(module => module.StructuresManager));

async function loadManager(signal: AbortSignal) {
  return apiFetch(structureManagerEndpoint, { signal, cache: 'no-store' });
}

function Manager({ identity }: { identity: ReadIdentity }) {
  const [response, setResponse] = useState<Awaited<ReturnType<typeof loadManager>> | null>(null);
  const [attempt, retry] = useState(0);
  useResourceRead(loadManager, { enabled: true, onData: setResponse, refreshKey: attempt });
  if (!response) return <Skeleton label="Loading custom structures" className="h-56 w-full rounded-card" />;
  if (!response.ok || !sameReadIdentity(response.data.owner, identity)) {
    return <LoadFailed title="Structures didn't load" retryLabel="Retry loading structures" onRetry={() => {
      setResponse(null);
      retry(n => n + 1);
    }} />;
  }
  return <StructuresManager {...response.data} initialCorps={[]} />;
}

export function CustomStructuresContent() {
  const { loading } = useAuth();
  const identity = useReadIdentity();
  if (loading) return <Skeleton label="Loading structures" className="h-56 w-full rounded-card" />;
  if (!identity) return (
    <div className="flex flex-col items-center gap-4">
      <EmptyState>Sign in to build and manage your structures.</EmptyState>
      <EveSignInButton callbackURL="/industry?panel=structures" />
    </div>
  );
  return <Manager key={`${identity.userId}:${identity.characterId}`} identity={identity} />;
}
