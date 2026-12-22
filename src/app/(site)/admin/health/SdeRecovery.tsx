import { ActionForm } from '@/components/ui/action-form';
import { Banner } from '@/components/ui/banner';
import { ConfirmActionForm } from '@/components/ui/confirm-action-form';
import { MultiplesCell, MultiplesGrid } from '@/components/ui/multiples-grid';
import { ReadoutList, ReadoutRow } from '@/components/ui/readout';
import type { SdeOperations } from '@/data/eve-data/sde-operations';
import { resolveNotice } from '@/lib/error-copy';
import { formatUtcMinute } from '@/lib/format/time';

const NOTICES = {
  busy: 'Another SDE job is running. Check again when it finishes.',
  stale: 'The installation changed. Review the current releases before trying again.',
  'remote-unreachable': 'CCP could not be reached. The installed data is unchanged.',
  failed: 'The SDE operation could not be confirmed. Review the live installation before retrying.',
  'expiry-pending': 'The previous installation was restored. The next scheduled run will expire caches automatically. Retry is optional.',
  held: 'The latest release is on hold. The installed data is unchanged.',
  'up-to-date': 'The installed SDE is up to date.',
  reingested: 'The SDE was published.',
  'rolled-back': 'The previous installation was restored.',
};

function RollbackHold({ state }: { state: SdeOperations }) {
  if (!state.held && !state.blocked) return null;
  return (
    <Banner tone="warn">
      <strong>{state.held ? 'Rollback hold active' : 'Blocked fingerprint'}</strong>
      {state.blocked && <code className="block wrap-anywhere">{state.blocked}</code>}
      A retry respects this hold. Different table contents can publish normally. A successful forced import
      or repair of an incomplete installation with the blocked contents clears the hold.
    </Banner>
  );
}

function SdeActions({ state }: { state: SdeOperations }) {
  const { generation, previous } = state;
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-border-soft px-3.5 py-3">
      <ActionForm action="/api/admin/sde" fields={{ action: 'retry', generation }} size="md">
        Retry SDE check
      </ActionForm>
      {previous ? (
        <ConfirmActionForm
          action="/api/admin/sde"
          fields={{ action: 'rollback', generation, previous }}
          confirm={`Restore ${previous}? This replaces the active SDE and consumes the only rollback copy.`}
          variant="danger"
          size="md"
        >
          Roll back SDE
        </ConfirmActionForm>
      ) : (
        <span className="text-ui text-muted">No rollback copy available.</span>
      )}
    </div>
  );
}

export function SdeRecovery({ state, outcome }: { state: SdeOperations; outcome?: string | string[] }) {
  const notice = resolveNotice(outcome, NOTICES);
  return (
    <>
      {notice && <Banner tone="info">{notice}</Banner>}
      <RollbackHold state={state} />
      <MultiplesGrid>
        <MultiplesCell
          title="Installed release"
          value={state.installed ?? (state.build ? 'Legacy' : 'None')}
          note={state.build ? `Build ${state.build}` : undefined}
        />
        <MultiplesCell title="Previous release" value={state.previous ?? 'None'} />
        <MultiplesCell
          title="Latest checked release"
          value={state.published ?? 'Unknown'}
          note={state.latest ? `Build ${state.latest}` : undefined}
        />
      </MultiplesGrid>
      <ReadoutList>
        {state.holder && (
          <ReadoutRow
            label={`Lock holder · PID ${state.holder.pid}`}
            value={state.holder.state ?? 'Unknown'}
            note={`Connected ${formatUtcMinute(state.holder.backend_start)} · State changed ${formatUtcMinute(state.holder.state_change)}`}
          />
        )}
        <ReadoutRow
          label="Recovery"
          note={`Attempts today · ${state.attempts}`}
          value={state.retryState}
        />
        <ReadoutRow
          label="Latest attempt"
          note={[state.trigger, formatUtcMinute(state.startedAt, { empty: 'No attempt recorded' })].filter(Boolean).join(' · ')}
          value={[state.stage, state.releaseStatus].filter(Boolean).join(' · ') || '—'}
        />
        {state.reason && <ReadoutRow label="Failure" value={state.reason} valueTone="red" />}
        <ReadoutRow label="Last success" value={formatUtcMinute(state.lastSuccess, { empty: 'None recorded' })} />
        <ReadoutRow label="Next opportunity" value={formatUtcMinute(state.nextOpportunity)} />
        <ReadoutRow
          label={`Cache generation ${state.generation}`}
          value={state.cachePending ? 'Expiry pending' : 'Current'}
          valueTone={state.cachePending ? 'orange' : 'default'}
        />
        <ReadoutRow
          label="Planner pages"
          note={state.plannerPending ? 'Pages still work, but load slower. The next scheduled run retries.' : undefined}
          value={state.plannerPending ? 'Preparation pending' : 'Prepared'}
          valueTone={state.plannerPending ? 'orange' : 'default'}
        />
      </ReadoutList>
      <SdeActions state={state} />
    </>
  );
}
