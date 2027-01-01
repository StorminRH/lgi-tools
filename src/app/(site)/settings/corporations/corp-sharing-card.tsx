'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { SectionPanel } from '@/components/ui/section-panel';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/toast';
import { eyebrow } from '@/components/ui/type-roles';
import { setCorpDataSharingEndpoint } from '@/platform/auth/api-contract';
import { apiFetch } from '@/transport/api-client';
import { failureMessage, type FailedOutcome, type FailureCopy } from '@/transport/failure-copy';
import type { SharingCorpView } from './corporations-view';

const SHARING_FAILURE_COPY = {
  fallback: 'Sharing not changed',
} satisfies FailureCopy<FailedOutcome<typeof setCorpDataSharingEndpoint>>;

export type SharingChanged = (id: number, enabled: boolean) => void;

export function CorpSharingCard({
  directorCorps,
  memberCorps,
  onChanged,
}: {
  directorCorps: SharingCorpView[];
  memberCorps: SharingCorpView[];
  onChanged: SharingChanged;
}) {
  return (
    <SectionPanel title="Share corporation data">
      <div className="flex flex-col gap-4 px-3.5 py-3.5">
        {directorCorps.map((corp) => (
          <SharingSwitchRow key={corp.corporationId} corp={corp} onChanged={onChanged} />
        ))}
        {memberCorps.map((corp) => (
          <p key={corp.corporationId} className="text-body text-muted">
            <span className="text-text">{corp.corporationName}</span>: Sharing is{' '}
            {corp.sharingEnabled ? 'on' : 'off'}.
          </p>
        ))}
      </div>
    </SectionPanel>
  );
}

function SharingSwitchRow({ corp, onChanged }: { corp: SharingCorpView; onChanged: SharingChanged }) {
  const enabled = corp.sharingEnabled;
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  async function applySharing(next: boolean) {
    setBusy(true);
    const res = await apiFetch(setCorpDataSharingEndpoint, {
      body: { corporationId: corp.corporationId, enabled: next },
      cache: 'no-store',
    });
    setBusy(false);
    if (!res.ok) {
      toast.error(failureMessage(res, SHARING_FAILURE_COPY));
      return;
    }
    onChanged(corp.corporationId, next);
    toast.success(next ? 'Sharing on' : 'Sharing off');
  }

  function onToggle(next: boolean) {
    if (next) void applySharing(true);
    else setConfirmOpen(true);
  }

  async function stopSharing() {
    await applySharing(false);
    setConfirmOpen(false);
  }

  return (
    <div className="flex flex-col gap-1.5">
      <Switch
        checked={enabled}
        onCheckedChange={onToggle}
        disabled={busy}
        label={corp.corporationName}
      >
        <span>{corp.corporationName}</span>
        <span className={eyebrow({ font: 'inherit', weight: 'inherit' })}>
          {enabled ? 'Sharing on' : 'Sharing off'}
        </span>
      </Switch>
      <p className="text-body text-muted">Share corporation data with members based on their in-game role access.</p>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Stop sharing ${corp.corporationName}’s data?`}
        consequence="Members lose access to shared corporation data. Directors keep it. Nothing is deleted."
        confirmLabel="Stop sharing"
        cancelLabel="Keep sharing"
        busy={busy}
        onConfirm={() => void stopSharing()}
        className="w-[min(360px,calc(100vw-2rem))]"
      />
    </div>
  );
}
