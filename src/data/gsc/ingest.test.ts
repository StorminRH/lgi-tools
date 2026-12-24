import { describe, expect, it, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import {
  indexStatusToRecord,
  inspectUrlsInBatches,
  missingInspectionUrls,
  prepareInspectionUrls,
  searchRowsToRecords,
  sitemapToRecord,
  syncGsc,
} from './ingest';

const SYNCED = new Date('2026-06-04T09:00:00.000Z');

describe('searchRowsToRecords', () => {
  it('maps daily-total rows to an empty key', () => {
    const records = searchRowsToRecords(
      [{ keys: ['2026-06-01'], clicks: 3, impressions: 40, ctr: 0.075, position: 8.2 }],
      'total',
      SYNCED,
    );
    expect(records).toEqual([
      {
        date: '2026-06-01',
        dimension: 'total',
        key: '',
        clicks: 3,
        impressions: 40,
        position: 8.2,
        syncedAt: SYNCED,
      },
    ]);
  });

  it('maps query rows to keys[1] and rounds fractional counts', () => {
    const [rec] = searchRowsToRecords(
      [{ keys: ['2026-06-01', 'rifter blueprint'], clicks: 2.6, impressions: 19.4, ctr: 0.13, position: 4.5 }],
      'query',
      SYNCED,
    );
    expect(rec).toMatchObject({
      dimension: 'query',
      key: 'rifter blueprint',
      clicks: 3,
      impressions: 19,
    });
  });

  it('drops rows with no date key', () => {
    expect(
      searchRowsToRecords([{ clicks: 1, impressions: 1, ctr: 1, position: 1 }], 'total', SYNCED),
    ).toEqual([]);
  });
});

describe('sitemapToRecord', () => {
  it('sums contents (string-coerced int64) and parses the download time', () => {
    const rec = sitemapToRecord(
      {
        path: 'https://lgi.tools/sitemap.xml',
        lastDownloaded: '2026-06-02T05:00:00Z',
        contents: [
          { type: 'web', submitted: '70', indexed: '63' },
          { type: 'web', submitted: 3, indexed: 2 },
        ],
        warnings: '1',
        errors: '0',
      },
      SYNCED,
    );
    expect(rec).toMatchObject({
      path: 'https://lgi.tools/sitemap.xml',
      submitted: 73,
      warnings: 1,
      errors: 0,
      isPending: false,
    });
    expect(rec).not.toHaveProperty('indexed');
    expect(rec.lastDownloaded?.toISOString()).toBe('2026-06-02T05:00:00.000Z');
  });

  it('defaults missing fields', () => {
    expect(sitemapToRecord({ path: '/s.xml' }, SYNCED)).toMatchObject({
      submitted: 0,
      warnings: 0,
      errors: 0,
      isPending: false,
      isSitemapsIndex: false,
      type: null,
      lastDownloaded: null,
      lastSubmitted: null,
    });
  });
});

describe('indexStatusToRecord', () => {
  it('maps index-status fields, nulls the absent ones, and parses lastCrawlTime', () => {
    const rec = indexStatusToRecord(
      'https://lgi.tools/',
      {
        verdict: 'PASS',
        coverageState: 'Submitted and indexed',
        lastCrawlTime: '2026-06-01T12:00:00Z',
        googleCanonical: 'https://lgi.tools/',
      },
      SYNCED,
      111,
    );
    expect(rec).toMatchObject({
      inspectionDate: '2026-06-04',
      url: 'https://lgi.tools/',
      sitemapUrlCount: 111,
      verdict: 'PASS',
      coverageState: 'Submitted and indexed',
      googleCanonical: 'https://lgi.tools/',
      robotsTxtState: null,
      userCanonical: null,
    });
    expect(rec.lastCrawlTime?.toISOString()).toBe('2026-06-01T12:00:00.000Z');
  });

  it('stores an unknown row when Google omits indexStatusResult', () => {
    expect(indexStatusToRecord('https://lgi.tools/sites/3', null, SYNCED, 111)).toMatchObject({
      inspectionDate: '2026-06-04',
      url: 'https://lgi.tools/sites/3',
      sitemapUrlCount: 111,
      verdict: null,
      coverageState: null,
      lastCrawlTime: null,
    });
  });
});

describe('prepareInspectionUrls', () => {
  it('validates, deduplicates, and sorts sitemap URLs for the configured property', () => {
    expect(
      prepareInspectionUrls(
        [
          'https://lgi.tools/sites/3',
          'https://lgi.tools/',
          'https://lgi.tools/sites/3',
        ],
        'sc-domain:lgi.tools',
      ),
    ).toEqual(['https://lgi.tools/', 'https://lgi.tools/sites/3']);
  });

  it('rejects URLs outside the configured property', () => {
    expect(() =>
      prepareInspectionUrls(['https://example.com/'], 'https://lgi.tools/'),
    ).toThrow('does not belong to GSC property');
  });

  it('skips the entire inspection surface above the 500-URL ceiling', () => {
    const urls = Array.from({ length: 501 }, (_, index) => `https://lgi.tools/sites/${index}`);
    expect(() => prepareInspectionUrls(urls, 'sc-domain:lgi.tools')).toThrow(
      'sitemap URL count 501 exceeds safe limit 500',
    );
  });
});

describe('daily inspection orchestration', () => {
  it('removes URLs already stored for the UTC day', () => {
    expect(
      missingInspectionUrls(
        ['https://lgi.tools/', 'https://lgi.tools/sites'],
        ['https://lgi.tools/'],
      ),
    ).toEqual(['https://lgi.tools/sites']);
  });

  it('runs at most five requests together and keeps failures retryable', async () => {
    const errors = silenceConsolePrefixes('error', ['[cron:gsc] url-inspection failed']);
    const urls = Array.from({ length: 12 }, (_, index) => `https://lgi.tools/sites/${index}`);
    let active = 0;
    let maxActive = 0;
    const result = await inspectUrlsInBatches(urls, SYNCED, 12, { inspect: async (url) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await Promise.resolve();
      active--;
      if (url.endsWith('/7')) throw new Error('quota hiccup');
      return url.endsWith('/9') ? null : { verdict: 'PASS' };
    }, save: async () => {}, deadline: Infinity });

    expect(maxActive).toBe(5);
    expect(result.records).toHaveLength(11);
    expect(result.records.every((row) => row.sitemapUrlCount === 12)).toBe(true);
    expect(result.records.find((row) => row.url.endsWith('/9'))?.verdict).toBeNull();
    expect(result.failures).toEqual([{ reason: 'Unexpected Error', retryable: true }]);
    expect(errors).toHaveBeenCalledExactlyOnceWith(
      '[cron:gsc] url-inspection failed for https://lgi.tools/sites/7', expect.any(Error),
    );
    errors.mockRestore();
    expect(result.records.some((row) => row.url.endsWith('/7'))).toBe(false);
  });

  it('keeps what it has at the deadline and leaves the rest to a later run', async () => {
    const urls = Array.from({ length: 12 }, (_, index) => `https://lgi.tools/sites/${index}`);
    const deadline = SYNCED.getTime();
    const save = vi.fn(async () => {});
    const clock = vi.spyOn(Date, 'now').mockReturnValueOnce(deadline - 1).mockReturnValue(deadline);
    const result = await inspectUrlsInBatches(urls, SYNCED, 12, { inspect: async () => ({ verdict: 'PASS' }), save, deadline });
    clock.mockRestore();
    expect(result.records).toHaveLength(5);
    // Already saved when the run stopped.
    expect(save).toHaveBeenCalledExactlyOnceWith(result.records);
    expect(result.failures).toEqual([{ reason: 'Time ran out with 7 URLs left to inspect', retryable: true }]);
  });
});

describe('syncGsc', () => {
  it('skips cleanly when the credential is not configured', async () => {
    const keys = ['GSC_SERVICE_ACCOUNT_JSON', 'GSC_SITE_URL'] as const;
    const saved = keys.map((k) => process.env[k]);
    for (const k of keys) delete process.env[k];
    try {
      const summary = await syncGsc({} as unknown as Parameters<typeof syncGsc>[0], []);
      expect(summary.status).toBe('skipped');
      expect(summary.reason).toBe('not_configured');
      expect(summary.searchRows).toBe(0);
    } finally {
      keys.forEach((k, i) => {
        if (saved[i] !== undefined) process.env[k] = saved[i];
      });
    }
  });
});
