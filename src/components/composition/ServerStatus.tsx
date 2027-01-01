'use client';

import { useState, type ReactNode } from 'react';
import { serverStatusPresentation, statusSnapshot } from '@/components/composition/server-status-presentation';
import { cn } from '@/components/ui/cn';
import { navigationMenuLink } from '@/components/ui/navigation-menu';
import { Popover } from '@/components/ui/popover';
import { StatusDot } from '@/components/ui/status-dot';
import { createClientResource, useClientResource } from '@/lib/client-resource';
import { statusEndpoint, statusDetailsEndpoint } from '@/data/eve-status/api-contract';
import { apiFetchData } from '@/transport/api-fetch-data';
import { EveStatusPanel, EveStatusPanelFallback } from './EveStatusPanel';
import type { ServerStatus as ServerStatusValue } from '@/data/eve-status/types';

/** Reads as plain header text, set like the tool tabs beside it. */
const STATUS_TEXT_CLASS = cn(navigationMenuLink(), 'gap-2');

function StatusText({ state, value }: { state: ServerStatusValue['state']; value: string }) {
  return (
    <>
      <StatusDot state={state === 'unknown' ? 'offline' : state} />
      TQ
      <span className="tabular-nums text-text">{value}</span>
    </>
  );
}

/** Tranquility at a glance; the rest of EVE's status opens from it. */
export function ServerStatus({
  status,
  onOpenChange,
  children,
}: {
  status: ServerStatusValue;
  onOpenChange?: (open: boolean) => void;
  children?: ReactNode;
}) {
  const { value, ariaLabel } = serverStatusPresentation(status);
  return (
    <Popover
      label={ariaLabel}
      onOpenChange={onOpenChange}
      align="end"
      triggerClassName={STATUS_TEXT_CLASS}
      trigger={<StatusText state={status.state} value={value} />}
    >
      {children}
    </Popover>
  );
}

function ServerStatusFallback() {
  return (
    <span aria-label="Loading server status" className={STATUS_TEXT_CLASS}>
      <StatusText state="offline" value="…" />
    </span>
  );
}

const chip = createClientResource(
  () => apiFetchData(statusEndpoint, 'Tranquility status'),
  { revalidateOnMount: true },
);

const details = createClientResource(
  () => apiFetchData(statusDetailsEndpoint, 'EVE status'),
  { revalidateOnMount: true },
);

export function NavServerStatus() {
  const [open, setOpen] = useState(false);
  const { value, failed } = useClientResource(chip);
  const panel = useClientResource(details, open);
  if (!value && !failed) return <ServerStatusFallback />;
  const current = statusSnapshot(value, panel.value);
  return (
    <ServerStatus status={current.status} onOpenChange={setOpen}>
      {current.sections ? <EveStatusPanel sections={current.sections} />
        : panel.failed ? <span>Status unavailable</span> : <EveStatusPanelFallback />}
    </ServerStatus>
  );
}
