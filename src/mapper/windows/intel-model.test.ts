import { expect, test, vi } from 'vitest';
import { sameItems } from '@/lib/array';
import { createKeyedStore } from '../lib/keyed-store';
import {
  glanceMarkIndex,
  type SignatureWindowRow,
} from '../signatures/signature-model';
import { intelCategoryBlocks, intelLocationKind } from './intel-model';

test('system summaries and canvas marks share categories without losing repeated sites', () => {
  const row = (key: string, group: SignatureWindowRow['group'], name: string | null, systemId = 1): SignatureWindowRow => ({
    key, group, name, systemId, signatureId: key, kind: 'signature', signalPct: 100,
    firstSeenAt: 1, connection: null, className: null,
  });
  const rows = [
    row('A', 'Gas Site', 'Reservoir'), row('B', 'Gas Site', 'Reservoir'),
    row('C', 'Relic Site', null), row('D', 'Combat Site', 'Outpost'),
    row('E', 'Wormhole', 'K162'), row('F', null, null),
    row('G', 'Ore Site', 'Belt', 2),
  ];
  expect(intelLocationKind({ security: -1, whClassId: 5 })).toBe('wormhole');
  expect(intelLocationKind({ security: -1, whClassId: 25 })).toBe('k-space');
  expect(intelLocationKind({ security: null, whClassId: null })).toBe('none');
  const blocks = intelCategoryBlocks(rows, 1);
  expect(blocks.map((block) => [block.bucket, block.rows.map((site) => site.key)])).toEqual([
    ['harvestables', ['A', 'B']], ['hacking', ['C']], ['combat', ['D']],
  ]);
  expect(glanceMarkIndex(rows)).toEqual(new Map([
    [1, ['harvestables', 'hacking', 'combat']], [2, ['harvestables']],
  ]));
  expect(intelCategoryBlocks(rows, 2).flatMap((block) => block.rows.map((site) => site.name))).toEqual(['Belt']);
});

test('glance indexes compare by marks, not identity', () => {
  const base = glanceMarkIndex([
    { systemId: 1, group: 'Relic Site' }, { systemId: 2, group: 'Gas Site' },
  ]);
  const same = glanceMarkIndex([
    { systemId: 2, group: 'Ore Site' }, { systemId: 1, group: 'Data Site' },
    { systemId: 3, group: 'Wormhole' },
  ]);
  const store = createKeyedStore(base, sameItems);
  const first = vi.fn();
  const second = vi.fn(() => store.get(3));
  const stop = store.subscribe(1, first);
  store.subscribe(2, second);
  store.publish(same);
  expect(store.get(1)).toBe(base.get(1));
  expect(first).not.toHaveBeenCalled();
  expect(second).not.toHaveBeenCalled();

  store.publish(glanceMarkIndex([
    { systemId: 1, group: 'Data Site' }, { systemId: 3, group: 'Gas Site' },
  ]));
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveReturnedWith(['harvestables']);
  expect(store.get(2)).toBeUndefined();
  expect(store.getInitial(2)).toBe(base.get(2));

  store.publish(glanceMarkIndex([
    { systemId: 1, group: 'Relic Site' }, { systemId: 1, group: 'Combat Site' },
  ]));
  expect(first).toHaveBeenCalledOnce();
  stop();
  store.publish(base);
  expect(first).toHaveBeenCalledOnce();
  expect(second).toHaveBeenCalledTimes(2);
});
