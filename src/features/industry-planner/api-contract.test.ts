import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  availableStructuresEndpoint,
  availableStructuresResponseSchema,
  availableStructureSchema,
  blueprintsEndpoint,
  skillLevelsRequestSchema,
  type StructureModifier,
} from './api-contract';
import type { ProductionModifier } from '@/data/eve-data/structures';
import type {
  AvailableStructure,
  AvailableStructuresResponse,
  BlueprintIndexEntry,
} from './types';

describe('industry-planner contract', () => {
  it('pins the wire entry to BlueprintIndexEntry exactly (both directions)', () => {
    const schema = blueprintsEndpoint.responses[200].schema;
    expectTypeOf<z.infer<typeof schema>['blueprints'][number]>().toEqualTypeOf<BlueprintIndexEntry>();
    const blueprints = [{ blueprintTypeId: 1, productTypeId: 2, name: 'Example' }];
    expect(schema.parse({ blueprints }).blueprints).toBe(blueprints);
    expect(schema.safeParse({ blueprints: [null] }).success).toBe(false);
  });

  it('accepts character ids above int4 for skill levels, since character columns are bigint', () => {
    expect(skillLevelsRequestSchema.safeParse({ characterId: 2_147_483_648 }).success).toBe(true);
    expect(skillLevelsRequestSchema.safeParse({ characterId: 2_123_456_789 }).success).toBe(true);
    for (const characterId of [0, -1, 1.5, 2 ** 53]) {
      expect(skillLevelsRequestSchema.safeParse({ characterId }).success).toBe(false);
    }
  });

  it('pins the structure modifier wire shape to ProductionModifier exactly, every kind included', () => {
    expectTypeOf<StructureModifier>().toEqualTypeOf<ProductionModifier>();
  });

  it('carries a numeric groupId on the available structure (schema ⇄ type)', () => {
    expectTypeOf<z.infer<typeof availableStructureSchema>['groupId']>().toEqualTypeOf<number>();
    expectTypeOf<AvailableStructure['groupId']>().toEqualTypeOf<number>();
  });

  it('carries a nullable taxPct on the available structure (schema ⇄ type)', () => {
    expectTypeOf<z.infer<typeof availableStructureSchema>['taxPct']>().toEqualTypeOf<
      number | null
    >();
    expectTypeOf<AvailableStructure['taxPct']>().toEqualTypeOf<number | null>();
  });

  it('derives the available-structures wire type directly from its schema', () => {
    expectTypeOf<AvailableStructuresResponse>().toEqualTypeOf<
      z.infer<typeof availableStructuresResponseSchema>
    >();
    expect(availableStructuresEndpoint.responses[200].schema).toBe(
      availableStructuresResponseSchema,
    );
  });

  it('does not treat number-indexed dogma maps as the JSON wire type', () => {
    type NumericIndexedStructure = Omit<
      AvailableStructure,
      'structureAttrs' | 'rigAttrs'
    > & {
      structureAttrs: Record<number, number>;
      rigAttrs: Record<number, number>[];
    };
    expectTypeOf<{ structures: NumericIndexedStructure[] }>().not.toEqualTypeOf<
      AvailableStructuresResponse
    >();
  });
});
