import { expect, test, vi } from 'vitest';
import { postTelemetry, recordFeature } from './client';

test('postTelemetry beacons the event to the telemetry route, defaulting metadata to an empty object', async () => {
  const sendBeacon = vi.fn<(url: string, data?: Blob) => boolean>(() => true);
  vi.stubGlobal('navigator', { sendBeacon });

  postTelemetry({ action: 'page_view' });
  postTelemetry({ action: 'page_view', metadata: { path: '/sites', is_entry: true } });

  expect(sendBeacon).toHaveBeenCalledTimes(2);
  const [[barePath, bareBlob] = [], [fullPath, fullBlob] = []] = sendBeacon.mock.calls;
  expect(barePath).toBe('/api/telemetry');
  expect(JSON.parse((await bareBlob?.text()) ?? '')).toEqual({ action: 'page_view', metadata: {} });
  expect(fullPath).toBe('/api/telemetry');
  expect(JSON.parse((await fullBlob?.text()) ?? '')).toEqual({
    action: 'page_view',
    metadata: { path: '/sites', is_entry: true },
  });
  vi.unstubAllGlobals();
});

test('feature beacons reuse the page visitor and tolerate blocked storage and beacon errors', async () => {
  const id = 'f24d0747-f0d6-42f6-bf13-184e95276760';
  const getItem = vi.fn(() => id);
  const sendBeacon = vi.fn<(url: string, data: Blob) => boolean>(() => true);
  vi.stubGlobal('window', { localStorage: { getItem } });
  vi.stubGlobal('navigator', { sendBeacon });
  try {
    recordFeature('site_expanded');
    expect(JSON.parse(await sendBeacon.mock.calls[0]![1].text())).toEqual({
      action: 'site_expanded', metadata: { visitor_id: id },
    });
    getItem.mockImplementation(() => { throw new Error('blocked'); });
    recordFeature('multibuy_copied');
    expect(JSON.parse(await sendBeacon.mock.calls[1]![1].text())).toEqual({
      action: 'multibuy_copied', metadata: {},
    });
    sendBeacon.mockImplementation(() => { throw new Error('blocked'); });
    expect(() => recordFeature('atlas_map_created')).not.toThrow();
  } finally {
    vi.unstubAllGlobals();
  }
});
