'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { EmptyState } from '@/components/ui/empty-state';
import { Pill } from '@/components/ui/pill';
import { EntityRow } from '@/components/ui/row';
import { SectionPanel } from '@/components/ui/section-panel';
import { inlineLink } from '@/components/ui/text-link';
import { type DatasetSeed, useLiveDataset } from '@/components/use-live-dataset';
import { type CorporationsResponse, corporationsEndpoint } from '@/features/owned-structures/api-contract';
import { refreshCorpStructures } from '@/features/owned-structures/use-corp-structures-live';
import { isCurrentReadIdentity, sameReadIdentity, useReadIdentity } from '@/platform/auth/read-identity';
import { useAuth } from '@/platform/auth/components/AuthProvider';
import { formatCount } from '@/lib/format/number';
import { CorpSharingCard } from './corp-sharing-card';
import { type CorporationMembershipView, type CorporationsView, deriveCorporationsView } from './corporations-view';

function MembershipRow({ membership }: { membership: CorporationMembershipView }) {
  return (
    <EntityRow
      colsClass="grid-cols-[minmax(0,1fr)_auto]"
      name={membership.corporationName}
      chips={
        <span className="flex items-center gap-[6px]">
          {membership.roleLabel === 'Member' ? (
            <Pill tone="neutral">Member</Pill>
          ) : (
            <Pill tone="green" className="shrink-0 normal-case">
              {membership.roleLabel}
            </Pill>
          )}
          <Pill tone="neutral">{membership.sharingLabel}</Pill>
          {membership.structureCount !== null ? (
            <Pill tone="neutral">{formatCount(membership.structureCount, 'structure')}</Pill>
          ) : null}
        </span>
      }
    />
  );
}

function MembershipsCard({ view }: { view: CorporationsView }) {
  return (
    <SectionPanel title="Memberships" className="reveal reveal-1">
      {view.memberships.length === 0 ? (
        <EmptyState>
          No corporation memberships known yet — they appear once a linked character&apos;s
          affiliation has refreshed.
        </EmptyState>
      ) : (
        view.memberships.map((membership) => (
          <MembershipRow key={membership.corporationId} membership={membership} />
        ))
      )}
      <div className="border-t border-border-soft px-3.5 py-2.5 text-ui leading-relaxed text-muted">
        Manage stations and taxes on{' '}
        <Link href="/industry?panel=structures" className={inlineLink}>
          Structures
        </Link>
        .
      </div>
    </SectionPanel>
  );
}

function affiliationsPending(response: CorporationsResponse) {
  return response.affiliationsPending === true;
}

function useCorporationSettings(initial: DatasetSeed<CorporationsResponse>) {
  const identity = useReadIdentity();
  const { loading } = useAuth();
  const [changed, setChanged] = useState<{
    owner: typeof identity;
    revision: string;
    toggles: Map<number, boolean>;
  } | null>(null);
  const saved = changed?.owner === identity ? changed : null;
  const { response, liveKey } = useLiveDataset(
    corporationsEndpoint, saved?.revision ?? '', affiliationsPending, undefined, saved ? undefined : initial,
  );
  const source = response ?? (loading || sameReadIdentity(identity, initial.owner) ? initial.response : null);
  const toggles = saved && liveKey !== saved.revision ? saved.toggles : null;
  function updateSharing(id: number, enabled: boolean) {
    if (!isCurrentReadIdentity(identity)) return;
    // Remembered reads outlive a mount. A count response sent before
    // this save must never count as the read acknowledging it.
    const revision = crypto.randomUUID();
    setChanged((current) => ({
      owner: identity,
      revision,
      toggles: new Map(current?.owner === identity && current.revision !== liveKey ? current.toggles : []).set(id, enabled),
    }));
    refreshCorpStructures();
  }

  return { source, toggles, updateSharing };
}

export function CorporationsLive({ initial }: { initial: DatasetSeed<CorporationsResponse> }) {
  const { source, toggles, updateSharing } = useCorporationSettings(initial);
  const view = useMemo(() => {
    const rows = source?.corporations ?? [];
    if (!toggles) return deriveCorporationsView(rows);
    return deriveCorporationsView(rows.map((corp) => {
      const enabled = toggles.get(corp.corporationId);
      return enabled === undefined ? corp : { ...corp, sharing: enabled ? 'on' : 'off' };
    }));
  }, [source, toggles]);

  return (
    <>
      {view.memberships.length > 0 ? (
        <CorpSharingCard directorCorps={view.directorCorps} memberCorps={view.memberCorps} onChanged={updateSharing} />
      ) : null}
      <MembershipsCard view={view} />
    </>
  );
}
