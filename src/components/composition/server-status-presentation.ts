import { tranquilityRows, type EveStatusSection } from '@/composition/eve-status-sections';
import type { StatusSnapshot } from '@/data/eve-status/api-contract';
import type { ServerStatus } from '@/data/eve-status/types';
import { formatQuantity } from '@/lib/format/number';

export function serverStatusPresentation(status: ServerStatus): {
  value: string;
  ariaLabel: string;
} {
  switch (status.state) {
    case 'online':
      return {
        value: formatQuantity(status.players),
        ariaLabel: `Tranquility online — ${formatQuantity(status.players)} players`,
      };
    case 'vip':
      return { value: 'VIP', ariaLabel: 'Tranquility in VIP-only mode' };
    case 'offline':
      return { value: 'offline', ariaLabel: 'Tranquility server offline' };
    case 'unknown':
      return { value: 'unknown', ariaLabel: 'Tranquility status unknown' };
  }
}

// Independent edge caches may answer in either order. Show the newer
// status in both places while preserving the panel's SDE and ESI data.
export function statusSnapshot(
  chip: StatusSnapshot | null,
  details: (StatusSnapshot & { sections: EveStatusSection[] }) | null,
) {
  if (details && (!chip || (details.status.state !== 'unknown' && details.asOf >= chip.asOf))) return details;
  const status: ServerStatus = chip?.status ?? { state: 'unknown' };
  const sections = details?.sections.map(section =>
    section.heading === 'Tranquility' ? { ...section, rows: tranquilityRows(status) } : section);
  return { status, sections };
}
