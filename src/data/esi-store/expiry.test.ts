import { describe, expect, it } from 'vitest';
import { ESI_DATASET_ENTRIES } from '@/lib/esi-datasets/entries';
import type { EsiRouteDeclaration } from '@/lib/esi-datasets/types';
import { isEventCached } from '@/platform/esi/freshness';
import { RECONCILE_SCHEDULE } from '@/lib/live-dataset';
import { earliestExpiry, expiryFor, isExpired, unchangedExpiry, untilExpires } from './expiry';
import type { StoredRow } from './types';

const NOW = Date.parse('2026-10-12T12:00:00Z');

function row(expiresAt: number | null): StoredRow {
  return { expiresAt, etags: [], lastModified: null, checkedAt: NOW, body: null };
}

const AT = { checkedAt: NOW, receivedAt: NOW };

function rule(specCacheSeconds: number | null) {
  return { specCacheSeconds };
}

describe('expiryFor', () => {
  it("takes CCP's Expires when the answer carried one", () => {
    expect(expiryFor(NOW + 30_000, rule(300), AT)).toBe(NOW + 30_000);
  });

  it("falls back to the route's published cache time counted from the check", () => {
    expect(expiryFor(null, rule(300), AT)).toBe(NOW + 300_000);
  });

  it('is due at once when the spec declares no cache time either', () => {
    expect(expiryFor(null, rule(null), AT)).toBeNull();
  });

  it('asks again after a short recheck when the answer arrived already expired, never later than the published time', () => {
    for (const arrived of [0, NOW - 1, NOW]) {
      expect(expiryFor(arrived, rule(3600), AT)).toBe(NOW + 60_000);
      expect(expiryFor(arrived, rule(null), AT)).toBe(NOW + 60_000);
      expect(expiryFor(arrived, rule(30), AT)).toBe(NOW + 30_000);
    }
  });

  it('counts from when the answer came back, however long the call took', () => {
    const slow = { checkedAt: NOW, receivedAt: NOW + 6_000 };
    expect(expiryFor(0, rule(5), slow)).toBe(NOW + 11_000);
    expect(expiryFor(null, rule(5), slow)).toBe(NOW + 11_000);
    expect(expiryFor(NOW + 4_000, rule(3600), slow)).toBe(NOW + 66_000);
    expect(expiryFor(NOW + 10_000, rule(3600), slow)).toBe(NOW + 10_000);
  });

  it('stores an already expired answer as never current on a route that grants access, and any other to its lifetime', () => {
    const access = { specCacheSeconds: 3600, grantsAccess: true } as const;
    expect(expiryFor(0, access, { checkedAt: NOW, receivedAt: NOW + 6_000 })).toBe(0);
    expect(expiryFor(NOW + 30_000, access, AT)).toBe(NOW + 30_000);
    expect(expiryFor(null, access, AT)).toBe(NOW + 3_600_000);
    const granting = ESI_DATASET_ENTRIES.flatMap((entry): readonly EsiRouteDeclaration[] => entry.routes).filter((route) => route.grantsAccess === true);
    expect(granting.map((route) => route.route)).toEqual(['/characters/{character_id}/roles/', '/characters/affiliation/']);
  });

  it('keeps that recheck past every check-back but the last, so a view does not start its own refresh again', () => {
    const checkBacks = RECONCILE_SCHEDULE.slice(0, -1).reduce((sum, delay) => sum + delay, 0);
    expect(expiryFor(0, rule(null), AT)! - NOW).toBeGreaterThan(checkBacks);
  });
});

describe('unchangedExpiry', () => {
  const held = (seconds: number | null) => ({ checkedAt: NOW - 600_000, expiresAt: seconds === null ? null : NOW - 600_000 + seconds * 1000 });

  it('lets the 304 speak for itself when it names a lifetime', () => {
    expect(unchangedExpiry(NOW + 90_000, rule(3600), held(30), AT)).toBe(NOW + 90_000);
    expect(unchangedExpiry(0, rule(3600), held(900), AT)).toBe(NOW + 60_000);
  });

  it('keeps the stored answer\'s shorter lifetime when the 304 names none', () => {
    expect(unchangedExpiry(null, rule(3600), held(60), AT)).toBe(NOW + 60_000);
    expect(unchangedExpiry(null, rule(60), held(3600), AT)).toBe(NOW + 60_000);
    expect(unchangedExpiry(null, rule(null), held(900), AT)).toBe(NOW + 900_000);
  });

  it('uses the published time with nothing stored to go by', () => {
    expect(unchangedExpiry(null, rule(300), held(null), AT)).toBe(NOW + 300_000);
    expect(unchangedExpiry(null, rule(300), null, AT)).toBe(NOW + 300_000);
  });

  it('rechecks a stored answer that had no life left, instead of handing on its empty lifetime', () => {
    for (const lifetime of [0, -5]) {
      expect(unchangedExpiry(null, rule(3600), held(lifetime), AT)).toBe(NOW + 60_000);
      expect(unchangedExpiry(null, rule(5), held(lifetime), AT)).toBe(NOW + 5_000);
      expect(unchangedExpiry(null, { specCacheSeconds: 3600, grantsAccess: true }, held(lifetime), AT)).toBe(0);
    }
  });

  it('does not lengthen the stored lifetime by each call that renews it, and rechecks one the call outlasted', () => {
    const slow = { checkedAt: NOW, receivedAt: NOW + 6_000 };
    expect(unchangedExpiry(null, rule(3600), held(20), slow)).toBe(NOW + 20_000);
    expect(unchangedExpiry(null, rule(3600), held(5), slow)).toBe(NOW + 66_000);
  });
});

describe('isExpired', () => {
  it('treats a missing expiry, a past one and the exact moment as due', () => {
    expect(isExpired(null, NOW)).toBe(true);
    expect(isExpired(NOW - 1, NOW)).toBe(true);
    expect(isExpired(NOW, NOW)).toBe(true);
    expect(isExpired(NOW + 1, NOW)).toBe(false);
  });
});

describe('earliestExpiry', () => {
  it('returns the earliest expiry across rows', () => {
    expect(earliestExpiry([row(NOW + 5000), row(NOW + 1000), row(NOW + 9000)])).toBe(NOW + 1000);
  });

  it('is null when any row is missing or has no expiry, since that key is due', () => {
    expect(earliestExpiry([row(NOW + 5000), null])).toBeNull();
    expect(earliestExpiry([row(NOW + 5000), row(null)])).toBeNull();
    expect(earliestExpiry([])).toBeNull();
  });
});

describe('untilExpires', () => {
  it('revalidates and expires at the seconds left until Expires, rounded up', () => {
    expect(untilExpires(NOW + 29_500, NOW)).toEqual({ stale: 30, revalidate: 30, expire: 30 });
  });

  it('clamps to one second for a past, present or missing expiry, because cacheLife accepts negatives unchecked', () => {
    expect(untilExpires(NOW - 60_000, NOW)).toEqual({ stale: 1, revalidate: 1, expire: 1 });
    expect(untilExpires(NOW, NOW)).toEqual({ stale: 1, revalidate: 1, expire: 1 });
    expect(untilExpires(null, NOW)).toEqual({ stale: 1, revalidate: 1, expire: 1 });
  });
});

it('gives each event-cached read, and no other, the client cache time CCP publishes for it', () => {
  const published = ESI_DATASET_ENTRIES.flatMap((entry): readonly EsiRouteDeclaration[] => entry.routes)
    .filter((declaration) => isEventCached(declaration.route))
    .map((declaration) => [declaration.route.split('/')[3], declaration.specCacheSeconds]);
  expect(Object.fromEntries(published)).toEqual({ skills: 60, skillqueue: 60, location: 5, online: 60 });
});
