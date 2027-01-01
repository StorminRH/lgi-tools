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
