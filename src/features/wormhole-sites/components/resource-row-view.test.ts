import { describe, expect, it } from 'vitest';
import { withHostNumberLocale } from '@/lib/__tests__/host-locale';
import { siteResource } from '../__tests__/site-fixtures';
import { NO_LIVE_PRICES } from './live-price-lookup';
import { deriveResourceRowView } from './resource-row-view';

describe('resource row view', () => {
  it('groups units, volume and ISK per m³ in en-US under any host locale', () => {
    const resource = siteResource({
      resourceName: 'Fullerite-C320',
      units: 24_000,
      volumeM3: 120_000,
      effectiveIsk: 839_760_000,
    });
    const view = withHostNumberLocale('de-DE', () =>
      deriveResourceRowView(resource, NO_LIVE_PRICES, 'c320'),
    );
    expect(view).toMatchObject({
      matched: true,
      units: '24,000',
      volume: '120,000',
      rate: '6,998',
      value: '839.8M',
    });
  });

  it('leaves unknown units, volume, rate and value unpriced without highlighting an empty search', () => {
    expect(deriveResourceRowView(siteResource(), NO_LIVE_PRICES, '  ')).toMatchObject({
      matched: false,
      units: '—',
      volume: '—',
      rate: '—',
      value: '—',
    });
  });

  it('does not divide by zero or treat a missing price as free', () => {
    const empty = siteResource({ volumeM3: 0, effectiveIsk: 100 });
    const unpriced = siteResource({ volumeM3: 100 });
    expect(deriveResourceRowView(empty, NO_LIVE_PRICES, '').rate).toBe('—');
    expect(deriveResourceRowView(unpriced, NO_LIVE_PRICES, '').rate).toBe('—');
  });
});
