import { ReadoutList, ReadoutRow } from '@/components/ui/readout';
import type { StoredJobFailure } from '@/data/telemetry/job-failures';
import { formatQuantity } from '@/lib/format/number';
import { formatUtcMinute } from '@/lib/format/time';

function failureNote({ service, errorClass, step, lastSeen }: StoredJobFailure): string {
  return [step, service, errorClass, `last ${formatUtcMinute(lastSeen)}`].filter(Boolean).join(' · ');
}

/** One job's failures grouped by cause: the reason, where it happened and how often. */
export function FailureRows({ failures }: { failures: StoredJobFailure[] }) {
  return (
    <ReadoutList>
      {failures.map((failure) => (
        <ReadoutRow
          key={[failure.step, failure.service, failure.errorClass, failure.reason].join('|')}
          label={failure.reason}
          note={failureNote(failure)}
          value={`${formatQuantity(failure.count)}×`}
        />
      ))}
    </ReadoutList>
  );
}
