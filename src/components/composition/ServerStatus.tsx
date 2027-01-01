'use client';

import type { ReactNode } from 'react';
import { serverStatusPresentation } from '@/components/composition/server-status-presentation';
import { cn } from '@/components/ui/cn';
import { navigationMenuLink } from '@/components/ui/navigation-menu';
import { Popover } from '@/components/ui/popover';
import { StatusDot } from '@/components/ui/status-dot';
import { createClientResource, useClientResource } from '@/lib/client-resource';
import { statusEndpoint, statusDetailsEndpoint } from '@/data/eve-status/api-contract';
import { apiFetch } from '@/transport/api-client';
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
  children,
}: {
  status: ServerStatusValue;
  children?: ReactNode;
}) {
  const { value, ariaLabel } = serverStatusPresentation(status);
  return (
    <Popover
      label={ariaLabel}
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

const chip = createClientResource(async () => {
  const result = await apiFetch(statusEndpoint);
  if (!result.ok) throw new Error('Tranquility status unavailable');
  return result.data;
}, { revalidateOnMount: true });

const details = createClientResource(async () => {
  const result = await apiFetch(statusDetailsEndpoint);
  if (!result.ok) throw new Error('EVE status unavailable');
  return result.data;
}, { revalidateOnMount: true });

// The portal mounts its children only when the user opens the popover.
function StatusDetails() {
  const { value, failed } = useClientResource(details);
  if (value) return <EveStatusPanel sections={value} />;
  return failed ? <span>Status unavailable</span> : <EveStatusPanelFallback />;
}

export function NavServerStatus() {
  const { value, failed } = useClientResource(chip);
  if (!value && !failed) return <ServerStatusFallback />;
  return (
    <ServerStatus status={value ?? { state: 'unknown' }}>
      <StatusDetails />
    </ServerStatus>
  );
}
