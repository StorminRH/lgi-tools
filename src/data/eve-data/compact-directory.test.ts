import { expect, test } from 'vitest';
import { compactDirectoryEndpoint } from './api-contract';
import { packDirectory, unpackDirectory } from './compact-directory';

test('keeps full security precision, nullable fields and shared region references without a cloned array', () => {
  const systems = [
    { id: 1, name: 'One', regionName: 'Region', whClassId: 5, security: null, effect: 'pulsar' as const },
    { id: 2, name: 'Two', regionName: 'Region', whClassId: null, security: 0.499987, effect: null },
  ];
  const packed = packDirectory({ version: 'v', systems });
  const schema = compactDirectoryEndpoint.responses[200].schema;
  expect(schema.parse(packed)).toBe(packed);
  expect(packed.regions).toEqual(['Region']);
  expect(unpackDirectory(packed)).toEqual(systems);
  for (const row of [null, [], [1, 'X', 1, null, null, null], [1, 'X', 0, null, null, -1]]) {
    expect(schema.safeParse({ ...packed, rows: [row] }).success).toBe(false);
  }
});
