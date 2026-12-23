import { ReadoutList, ReadoutRow } from '@/components/ui/readout';
import type { FeatureFailure } from '@/data/telemetry/feature-failures';
import { formatQuantity } from '@/lib/format/number';
import { formatUtcMinute } from '@/lib/format/time';

function failureNote({ service, errorClass, step, lastSeen }: FeatureFailure): string {
  return [step, service, errorClass, `last ${formatUtcMinute(lastSeen)}`].filter(Boolean).join(' · ');
}

/** Failures grouped by cause: the reason, where it happened and how often. */
export function FailureRows({ failures, showScope = false }: { failures: FeatureFailure[]; showScope?: boolean }) {
  return (
    <ReadoutList>
      {failures.map((failure) => (
        <ReadoutRow
          key={[failure.scope, failure.step, failure.service, failure.errorClass, failure.reason].join('|')}
          label={showScope ? `${failure.scope}: ${failure.reason}` : failure.reason}
          note={failureNote(failure)}
          value={`${formatQuantity(failure.count)}×`}
        />
      ))}
    </ReadoutList>
  );
}
