import { expect, test } from 'vitest';
import { stationsEndpoint, versionedStationsEndpoint } from './api-contract';
import { matchStations } from './stations-search';

test('station catalogues keep their array identity and validate legacy and labelled rows', () => {
  const legacy = { id: 60003760, name: 'Jita IV', systemId: 30000142, security: 0.9 };
  const stations = [legacy, { ...legacy, systemName: 'Jita' }];
  const current = versionedStationsEndpoint.responses[200].schema;
  expect(current.parse({ version: 'v', stations }).stations).toBe(stations);
  const original = stationsEndpoint.responses[200].schema;
  expect(original.parse({ stations }).stations).toBe(stations);
  for (const row of [null, {}, { ...legacy, systemId: NaN }, { ...legacy, systemName: 1 }, { ...legacy, security: 'high' }]) {
    expect(original.safeParse({ stations: [row] }).success).toBe(false);
  }
});

test('station matching needs every word and takes prefix hits first before limiting', () => {
  const stations = ['Old Jita Navy', 'Jita Exchange', 'Jita Navy Assembly', 'Jita Navy Yard']
    .map((name, id) => ({ id, name, systemId: 30000142, security: 0.9 }));
  expect(matchStations(stations, '   ', 4)).toEqual([]);
  expect(matchStations(stations, '  NAVY   jita ', 4)).toEqual([stations[0], stations[2], stations[3]]);
  expect(matchStations(stations, ' Jita navy ', 2)).toEqual([stations[2], stations[3]]);
});
