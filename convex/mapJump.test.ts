// @vitest-environment edge-runtime
import { convexTest } from 'convex-test';
import { expect, test } from 'vitest';
import { tombstoneDeletedAt } from '@/data/maps/chain-contract';
import { remainingMassAfterTravel } from '@/data/eve-data/wormhole-contract';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';

import { modules } from './__tests__/modules.setup';
import { connectionInsert } from './__tests__/connection-doc.setup';
import { expectConvexErrorCode, grantMapAccess, type Chain } from './__tests__/convexTest.setup';

const jump = {
  jumpEvidence: internal.mapJumpEvidence.jumpEvidence,
  connectionEvidence: internal.mapJumpEvidence.connectionEvidence,
  resolveJumpAuthoring: internal.mapJumpAuthoring.resolveJumpAuthoring,
  confirmJumpIdentity: internal.mapJumpIdentity.confirmJumpIdentity,
  reassociateJumpDestination: internal.mapJumpIdentity.reassociateJumpDestination,
} as const;

const MAP = 'map-jump';
const EDITOR = 'user-editor';
const VIEWER = 'user-viewer';
const TRACKER = 'user-tracker';
const ORIGIN = 31_000_001;
const DESTINATION = 31_000_002;
const CHARACTER = 90_000_001;
const OBSERVED_AT = 1_800_000_000_000;

async function seedTrackedTransition(
  t: Chain,
  input: {
    readonly characterId?: number;
    readonly trackingUserId?: string;
    readonly fromSystemId?: number;
    readonly toSystemId?: number;
    readonly transitionObservedAt?: number;
    readonly placeOrigin?: boolean;
  } = {},
): Promise<void> {
  const characterId = input.characterId ?? CHARACTER;
  const trackingUserId = input.trackingUserId ?? TRACKER;
  const fromSystemId = input.fromSystemId ?? ORIGIN;
  const toSystemId = input.toSystemId ?? DESTINATION;
  const transitionObservedAt = input.transitionObservedAt ?? OBSERVED_AT;
  if (input.placeOrigin !== false) {
    await t.mutation(internal.mapFixturePlace.placeSystemFixture, {
      mapId: MAP,
      systemId: fromSystemId,
    });
  }
  await t.run(async (ctx) => {
    await ctx.db.insert('mapTracking', {
      mapId: MAP,
      userId: trackingUserId,
      characterId,
    });
    await ctx.db.insert('characterLocation', {
      userId: trackingUserId,
      characterId,
      solarSystemId: toSystemId,
      stationId: null,
      structureId: null,
      shipTypeId: 587,
      prevSolarSystemId: fromSystemId,
      prevFresh: true,
      transitionObservedAt,
      observedAt: transitionObservedAt,
      etagLocation: null,
      etagShip: null,
    });
  });
}

async function seedCandidate(
  t: Chain,
  signatureId: string,
  wormholeTypeCode: string | null = null,
): Promise<Id<'mapConnections'>> {
  const result = await t.mutation(internal.mapFixtureHoles.upsertUnresolvedHole, {
    mapId: MAP,
    fromSystemId: ORIGIN,
    fromSignatureId: signatureId,
    wormholeTypeCode,
  });
  return result.connectionId;
}

function authorArgs(
  input: {
    readonly characterId?: number;
    readonly fromSolarSystemId?: number;
    readonly toSolarSystemId?: number;
    readonly transitionObservedAt?: number;
    readonly observedShipMassKg?: number | null;
    readonly observationKey?: string;
    readonly decision:
      | {
          readonly kind: 'resolve';
          readonly candidateId: Id<'mapConnections'>;
          readonly provenance: 'jump-verified' | 'assumed';
          readonly candidateIds: Id<'mapConnections'>[];
          readonly survivors: Id<'mapConnections'>[];
        }
      | {
          readonly kind: 'insert';
          readonly candidateIds: Id<'mapConnections'>[];
          readonly survivors: Id<'mapConnections'>[];
        };
  },
) {
  return {
    userId: EDITOR,
    mapId: MAP,
    includeSignatureStatus: true as const,
    characterId: input.characterId ?? CHARACTER,
    fromSolarSystemId: input.fromSolarSystemId ?? ORIGIN,
    toSolarSystemId: input.toSolarSystemId ?? DESTINATION,
    transitionObservedAt: input.transitionObservedAt ?? OBSERVED_AT,
    observedShipMassKg: input.observedShipMassKg ?? 10_000_000,
    observationKey: input.observationKey ?? 'observation-key',
    decision: input.decision,
  };
}

function requiredRow<T>(row: T | null): T {
  if (row === null) {
    throw new Error('expected a seeded row');
  }
  return row;
}

async function mapState(t: Chain) {
  return await t.run(async (ctx) => ({
    systems: await ctx.db
      .query('mapSystems')
      .withIndex('by_map', (q) => q.eq('mapId', MAP))
      .collect(),
    connections: await ctx.db
      .query('mapConnections')
      .withIndex('by_map', (q) => q.eq('mapId', MAP))
      .collect(),
    stamps: await ctx.db
      .query('mapJumpBookkeeping')
      .withIndex('by_map', (q) => q.eq('mapId', MAP))
      .collect(),
  }));
}

test.each([
  ['stable', OBSERVED_AT - 1, 0, 890_000_000],
  ['stable', OBSERVED_AT + 1, 10_000_000, 900_000_000],
  [null, undefined, 0, 0],
] as const)('starts real travel from zero with an orphaned %s anchor at %s', async (massState, massObservedAt, anchor, minKg) => {
  const t = convexTest(schema, modules);
  await grantMapAccess(t, MAP, EDITOR, ['editor']);
  await seedTrackedTransition(t);
  const id = await seedCandidate(t, 'AAA-001');
  await t.run((ctx) => ctx.db.patch(id, {
    massState, massObservedAt, observedMassAtStateKg: 1_000_000_000,
    priorMassReports: [{ state: 'stable', atKg: 500_000_000 }],
  }));
  await t.mutation(jump.resolveJumpAuthoring, authorArgs({
    decision: { kind: 'resolve', candidateId: id, provenance: 'jump-verified', candidateIds: [id], survivors: [id] },
  }));
  const row = requiredRow(await t.run((ctx) => ctx.db.get(id)));
  expect(row.observedMassKg).toBe(10_000_000);
  expect(row.observedMassAtStateKg ?? 0).toBe(anchor);
  expect(row.priorMassReports).toBeUndefined();
  expect(remainingMassAfterTravel(
    { totalMass: 2_000_000_000, massRegen: 0 }, row.massState,
    row.observedMassKg, row.observedMassAtStateKg, row.priorMassReports,
  )).toEqual({ minKg, maxKg: 2_190_000_000 });
});

test('returns one access-safe evidence packet and resolves a repeated doorbell exactly once', async () => {
  const t = convexTest(schema, modules);
  await grantMapAccess(t, MAP, EDITOR, ['editor']);
  await grantMapAccess(t, MAP, VIEWER, ['viewer']);
  await seedTrackedTransition(t);
  const candidateId = await seedCandidate(t, 'ABC', 'C247');

  const denied = await t.query(jump.jumpEvidence, {
    userId: VIEWER,
    mapId: MAP,
    characterId: CHARACTER,
  });
  expect(denied).toEqual({
    canEdit: false,
    tracked: false,
    transition: null,
    lastProcessedTransitionAt: null,
    originLive: false,
    scannedTypeCodes: [],
    candidates: [],
  });

  const evidence = await t.query(jump.jumpEvidence, {
    userId: EDITOR,
    mapId: MAP,
    characterId: CHARACTER,
  });
  expect(evidence).toMatchObject({
    canEdit: true,
    tracked: true,
    originLive: true,
    lastProcessedTransitionAt: null,
    transition: {
      fromSolarSystemId: ORIGIN,
      toSolarSystemId: DESTINATION,
      transitionObservedAt: OBSERVED_AT,
    },
    scannedTypeCodes: ['C247'],
    candidates: [{ id: candidateId, wormholeTypeCode: 'C247' }],
  });

  const args = authorArgs({
    decision: {
      kind: 'resolve',
      candidateId,
      provenance: 'jump-verified',
      candidateIds: [candidateId],
      survivors: [candidateId],
    },
  });
  const concurrentShaped = await Promise.all([
    t.mutation(jump.resolveJumpAuthoring, args),
    t.mutation(jump.resolveJumpAuthoring, args),
  ]);
  expect(concurrentShaped.map((result) => result.status).sort()).toEqual([
    'authored',
    'converged',
  ]);

  expect(concurrentShaped.find((result) => result.status === 'authored'))
    .toMatchObject({ noPendingSignatures: true });
  const repeated = await t.mutation(
    jump.resolveJumpAuthoring,
    args,
  );
  expect(repeated).toEqual({ status: 'converged', reason: 'processed' });
  const state = await mapState(t);
  expect(state.systems.map((row) => row.systemId).sort()).toEqual([
    ORIGIN,
    DESTINATION,
  ]);
  expect(state.connections).toHaveLength(1);
  expect(state.connections[0]).toMatchObject({
    _id: candidateId,
    toSystemId: DESTINATION,
    resolution: { kind: 'destination', provenance: 'jump-verified' },
    observedMassKg: 10_000_000,
    observationKey: 'observation-key',
  });
  expect(state.stamps).toEqual([
    expect.objectContaining({
      mapId: MAP,
      characterId: CHARACTER,
      lastProcessedTransitionAt: OBSERVED_AT,
    }),
  ]);

  await t.run(async (ctx) => {
    const location = await ctx.db
      .query('characterLocation')
      .withIndex('by_user_character', (q) =>
        q.eq('userId', TRACKER).eq('characterId', CHARACTER),
      )
      .unique();
    if (location === null) throw new Error('seeded location missing');
    await ctx.db.patch(location._id, {
      stationId: 60_003_760,
      observedAt: OBSERVED_AT + 1_000,
    });
  });
  expect(
    await t.mutation(jump.resolveJumpAuthoring, args),
  ).toEqual({ status: 'converged', reason: 'processed' });
  expect((await mapState(t)).connections[0]?.observedMassKg).toBe(10_000_000);

  const connectionEvidence = await t.query(
    jump.connectionEvidence,
    { userId: EDITOR, mapId: MAP, connectionId: candidateId },
  );
  expect(connectionEvidence).toMatchObject({
    canEdit: true,
    connection: {
      connectionId: candidateId,
      fromSystemId: ORIGIN,
      toSystemId: DESTINATION,
      wormholeTypeCode: 'C247',
      typedSide: 'from',
      destinationProvenance: 'jump-verified',
    },
  });
  await expect(
    t.query(jump.connectionEvidence, {
      userId: VIEWER,
      mapId: MAP,
      connectionId: candidateId,
    }),
  ).resolves.toEqual({ canEdit: false, connection: null });
});

test('converges a transition older than the stamp without authoring or rewinding it', async () => {
  const t = convexTest(schema, modules);
  await grantMapAccess(t, MAP, EDITOR, ['editor']);
  await seedTrackedTransition(t);
  const newerAt = OBSERVED_AT + 1_000;
  await t.run(async (ctx) => {
    await ctx.db.insert('mapJumpBookkeeping', {
      mapId: MAP,
      characterId: CHARACTER,
      lastProcessedTransitionAt: newerAt,
    });
  });
  const before = await mapState(t);

  expect(
    await t.mutation(
      jump.resolveJumpAuthoring,
      authorArgs({
        decision: { kind: 'insert', candidateIds: [], survivors: [] },
      }),
    ),
  ).toEqual({ status: 'converged', reason: 'processed' });
  const after = await mapState(t);
  expect(after).toEqual(before);
  expect(after.connections).toEqual([]);
  expect(after.stamps).toEqual([
    expect.objectContaining({ lastProcessedTransitionAt: newerAt }),
  ]);
});

test('does not treat static placeholders as jump candidates', async () => {
  const t = convexTest(schema, modules);
  await grantMapAccess(t, MAP, EDITOR, ['editor']);
  await seedTrackedTransition(t);
  await t.mutation(internal.mapStatics.applyStaticPlaceholders, {
    mapId: MAP,
    systemId: ORIGIN,
    codes: ['C247', 'C140'],
  });
  const evidence = await t.query(jump.jumpEvidence, {
    userId: EDITOR,
    mapId: MAP,
    characterId: CHARACTER,
  });
  expect(evidence).toMatchObject({
    canEdit: true,
    scannedTypeCodes: [],
    candidates: [],
  });
  const authored = await t.mutation(
    jump.resolveJumpAuthoring,
    authorArgs({
      decision: { kind: 'insert', candidateIds: [], survivors: [] },
    }),
  );
  expect(authored).toMatchObject({ status: 'authored' });
  const state = await mapState(t);
  const placeholders = state.connections.filter(
    (row) => row.staticCode !== undefined && row.toSystemId === null,
  );
  const jumped = state.connections.filter((row) => row.toSystemId === DESTINATION);
  expect(placeholders).toHaveLength(2);
  expect(jumped).toHaveLength(1);
  expect(jumped[0]?.staticCode).toBeUndefined();
});

async function claimStatic(t: Chain, id: Id<'mapConnections'>, mode: 'manual' | 'deduced') {
  await t.mutation(internal.mapStatics.applyStaticPlaceholders, {
    mapId: MAP, systemId: ORIGIN, codes: ['C247'],
  });
  if (mode === 'manual') {
    await t.withIdentity({ subject: EDITOR }).mutation(api.mapAuthoringFields.setConnectionWormholeType, {
      mapId: MAP, connectionId: id, value: 'C247',
    });
  } else {
    await t.mutation(internal.mapScan.applyEliminationDeductions, {
      userId: EDITOR, mapId: MAP, systemId: ORIGIN,
      deductions: [{ signatureId: 'AAA-001', typeCode: 'C247', provenance: 'assumed' }],
    });
  }
  const survivor = (await mapState(t)).connections.find((row) => row.staticCode === 'C247');
  expect(await t.run((ctx) => ctx.db.get(id))).toBeNull();
  expect(survivor?.from.signatureId).toBe('AAA-001');
  return survivor!._id;
}

test.each(['none', 'manual', 'deduced'] as const)('restores a corrected jump and report after static claim (%s)', async (mode) => {
  const t = convexTest(schema, modules);
  await grantMapAccess(t, MAP, EDITOR, ['editor']);
  await seedTrackedTransition(t);
  const firstId = await seedCandidate(t, 'AAA-001', mode === 'none' ? 'C247' : null);
  const secondId = await seedCandidate(t, 'BBB', null);

  await t.run(async (ctx) => {
    await ctx.db.patch(firstId, {
      toSystemId: DESTINATION,
      resolution: { kind: 'pending', provenance: 'assumed', candidateIds: [firstId, secondId], characterId: CHARACTER },
      massState: 'reduced',
      observedMassAtStateKg: 10_000_000,
      priorMassReports: [{ state: 'stable', atKg: 0 }],
      observedMassKg: 10_000_000,
      observationKey: 'observation-key',
    });
  });
  const confirmed = await t.mutation(jump.confirmJumpIdentity, {
    userId: EDITOR,
    mapId: MAP,
    connectionId: firstId,
  });
  expect(confirmed).toMatchObject({
    connectionId: firstId,
    destinationProvenance: 'confirmed',
  });
  expect(await t.run(async (ctx) => await ctx.db.get(firstId))).toMatchObject({
    resolution: { kind: 'destination', provenance: 'confirmed' },
  });

  await t.mutation(jump.reassociateJumpDestination, {
    userId: EDITOR,
    mapId: MAP,
    connectionId: firstId,
    targetConnectionId: secondId,
  });
  const moved = await t.run(async (ctx) => ({
    first: await ctx.db.get(firstId),
    second: await ctx.db.get(secondId),
  }));
  expect(moved.first).toMatchObject({ toSystemId: null, massState: 'reduced' });
  expect(moved.first?.observedMassKg).toBeUndefined();
  expect(
    moved.first?.resolution.kind === 'pending'
      ? moved.first.resolution.candidateIds
      : undefined,
  ).toBeUndefined();
  expect(moved.second).toMatchObject({
    toSystemId: DESTINATION,
    massState: null,
    resolution: { kind: 'destination', provenance: 'human' },
    observedMassKg: 10_000_000,
    observationKey: 'observation-key',
  });
  expect(moved.second?.observedMassAtStateKg).toBeUndefined();
  expect(moved.second?.priorMassReports).toBeUndefined();

  const restoredId = mode === 'none' ? firstId : await claimStatic(t, firstId, mode);
  await t.mutation(jump.reassociateJumpDestination, {
    userId: EDITOR,
    mapId: MAP,
    connectionId: secondId,
    targetConnectionId: restoredId,
  });
  const restored = await t.run(async (ctx) => ({
    first: await ctx.db.get(restoredId),
    second: await ctx.db.get(secondId),
  }));
  expect(restored.first).toMatchObject({
    toSystemId: DESTINATION,
    massState: 'reduced',
    observedMassAtStateKg: 10_000_000,
    priorMassReports: [{ state: 'stable', atKg: 0 }],
    resolution: { kind: 'destination', provenance: 'human' },
    observedMassKg: 10_000_000,
  });
  const row = restored.first!;
  expect(remainingMassAfterTravel(
    { totalMass: 2_000_000_000, massRegen: 0 }, row.massState,
    row.observedMassKg, row.observedMassAtStateKg, row.priorMassReports,
  )).toEqual({ minKg: 180_000_000, maxKg: 1_100_000_000 });
  expect(restored.second).toMatchObject({ toSystemId: null });
});

test('auto-resolves one assumed survivor without durable prompt state', async () => {
  const t = convexTest(schema, modules);
  await grantMapAccess(t, MAP, EDITOR, ['editor']);
  await seedTrackedTransition(t);
  const candidateId = await seedCandidate(t, 'AAA', null);

  await t.mutation(
    jump.resolveJumpAuthoring,
    authorArgs({
      decision: {
        kind: 'resolve',
        candidateId,
        provenance: 'assumed',
        candidateIds: [candidateId],
        survivors: [candidateId],
      },
    }),
  );
  expect(await t.run(async (ctx) => await ctx.db.get(candidateId))).toMatchObject({
    toSystemId: DESTINATION,
    resolution: { kind: 'destination', provenance: 'assumed' },
  });
});

test('inserts without candidates and converges a reverse crossing onto the same connection', async () => {
  const t = convexTest(schema, modules);
  await grantMapAccess(t, MAP, EDITOR, ['editor']);
  await seedTrackedTransition(t);
  const first = await t.mutation(
    jump.resolveJumpAuthoring,
    authorArgs({
      observedShipMassKg: 5_000_000,
      decision: { kind: 'insert', candidateIds: [], survivors: [] },
    }),
  );
  expect(first.status).toBe('authored');

  const returnCharacter = CHARACTER + 1;
  const returnAt = OBSERVED_AT + 5_000;
  await seedTrackedTransition(t, {
    characterId: returnCharacter,
    trackingUserId: 'return-scout',
    fromSystemId: DESTINATION,
    toSystemId: ORIGIN,
    transitionObservedAt: returnAt,
  });
  const reverse = await t.mutation(
    jump.resolveJumpAuthoring,
    authorArgs({
      characterId: returnCharacter,
      fromSolarSystemId: DESTINATION,
      toSolarSystemId: ORIGIN,
      transitionObservedAt: returnAt,
      observedShipMassKg: 7_000_000,
      observationKey: 'ignored-second-key',
      decision: { kind: 'insert', candidateIds: [], survivors: [] },
    }),
  );
  expect(reverse).toMatchObject({ status: 'converged', noPendingSignatures: true });
  const state = await mapState(t);
  expect(state.systems).toHaveLength(2);
  expect(state.connections).toHaveLength(1);
  expect(state.connections[0]).toMatchObject({
    fromSystemId: ORIGIN,
    toSystemId: DESTINATION,
    observedMassKg: 12_000_000,
    observationKey: 'observation-key',
  });
  expect(state.stamps).toHaveLength(2);
});

test.each([ORIGIN, DESTINATION])('keeps elimination when a signature remains at %i', async (fromSystemId) => {
  const t = convexTest(schema, modules);
  await grantMapAccess(t, MAP, EDITOR, ['editor']);
  await seedTrackedTransition(t);
  const id = await t.run((ctx) => ctx.db.insert('mapConnections', connectionInsert({
    mapId: MAP, fromSystemId, toSystemId: null, fromSignatureId: 'ABC-123',
  })));
  const result = await t.mutation(jump.resolveJumpAuthoring, authorArgs({
    decision: { kind: 'insert', candidateIds: fromSystemId === ORIGIN ? [id] : [], survivors: [] },
  }));
  expect(result.status).toBe('authored');
  expect(result).not.toHaveProperty('noPendingSignatures');
});

test('clears the processed stamp on untrack so a later retrack can author a new transition', async () => {
  const t = convexTest(schema, modules);
  await grantMapAccess(t, MAP, EDITOR, ['editor']);
  await grantMapAccess(t, MAP, VIEWER, ['viewer']);
  await grantMapAccess(t, MAP, TRACKER, ['viewer']);
  await seedTrackedTransition(t);
  const args = authorArgs({
    decision: { kind: 'insert', candidateIds: [], survivors: [] },
  });
  await t.mutation(jump.resolveJumpAuthoring, args);
  expect((await mapState(t)).stamps).toEqual([
    expect.objectContaining({
      mapId: MAP,
      characterId: CHARACTER,
      lastProcessedTransitionAt: OBSERVED_AT,
    }),
  ]);

  await t.withIdentity({ subject: TRACKER }).mutation(api.mapTrackingOptIn.setTracking, {
    mapId: MAP,
    characterId: CHARACTER,
    tracked: false,
  });
  expect((await mapState(t)).stamps).toEqual([]);

  await t.withIdentity({ subject: TRACKER }).mutation(api.mapTrackingOptIn.setTracking, {
    mapId: MAP,
    characterId: CHARACTER,
    tracked: true,
  });
  const nextObservedAt = OBSERVED_AT + 1;
  await t.run(async (ctx) => {
    const location = requiredRow(
      await ctx.db
        .query('characterLocation')
        .withIndex('by_user_character', (q) =>
          q.eq('userId', TRACKER).eq('characterId', CHARACTER),
        )
        .unique(),
    );
    await ctx.db.patch(location._id, {
      transitionObservedAt: nextObservedAt,
      observedAt: nextObservedAt,
    });
  });
  expect(
    await t.mutation(
      jump.resolveJumpAuthoring,
      authorArgs({
        transitionObservedAt: nextObservedAt,
        observationKey: 'retrack-key',
        decision: { kind: 'insert', candidateIds: [], survivors: [] },
      }),
    ),
  ).toMatchObject({ status: 'converged' });
  expect((await mapState(t)).connections[0]?.observedMassKg).toBe(20_000_000);

  await expectConvexErrorCode(
    t.mutation(jump.resolveJumpAuthoring, {
      ...args,
      userId: VIEWER,
      transitionObservedAt: nextObservedAt + 1,
    }),
    'FORBIDDEN',
  );
});

test('lapses off-map origins without partial writes', async () => {
  const offMap = convexTest(schema, modules);
  await grantMapAccess(offMap, MAP, EDITOR, ['editor']);
  await seedTrackedTransition(offMap, { placeOrigin: false });
  expect(
    await offMap.mutation(
      jump.resolveJumpAuthoring,
      authorArgs({
        decision: { kind: 'insert', candidateIds: [], survivors: [] },
      }),
    ),
  ).toEqual({ status: 'stale', reason: 'origin' });
  expect(await mapState(offMap)).toEqual({
    systems: [],
    connections: [],
    stamps: [],
  });
});

test('authors a new line when the destination or pair is already in trash', async () => {
  const t = convexTest(schema, modules);
  await grantMapAccess(t, MAP, EDITOR, ['editor']);
  await seedTrackedTransition(t);
  let trashedPairId = '' as Id<'mapConnections'>;
  await t.run(async (ctx) => {
    await ctx.db.insert('mapSystems', {
      mapId: MAP,
      systemId: DESTINATION,
      deletedAt: OBSERVED_AT - 1_000,
      purgeAfter: OBSERVED_AT + 60_000,
    });
    trashedPairId = await ctx.db.insert('mapConnections', connectionInsert({
      mapId: MAP,
      fromSystemId: ORIGIN,
      toSystemId: DESTINATION,
      wormholeTypeCode: null,
      fromWormholeTypeCode: null,
      toWormholeTypeCode: null,
      massState: null,
      shipSize: null,
      deletedAt: OBSERVED_AT - 1_000,
      purgeAfter: OBSERVED_AT + 60_000,
    }));
  });
  const authored = await t.mutation(
    jump.resolveJumpAuthoring,
    authorArgs({
      decision: { kind: 'insert', candidateIds: [], survivors: [] },
    }),
  );
  expect(authored.status).toBe('authored');
  const state = await mapState(t);
  const dest = state.systems.find((row) => row.systemId === DESTINATION);
  expect(dest?.deletedAt ?? null).toBeNull();
  const livePairs = state.connections.filter((row) => tombstoneDeletedAt(row) == null);
  expect(livePairs).toHaveLength(1);
  expect(livePairs[0]?._id).not.toBe(trashedPairId);
  const corpse = await t.run(async (ctx) => await ctx.db.get(trashedPairId));
  expect(tombstoneDeletedAt(corpse!)).toBe(OBSERVED_AT - 1_000);
  expect(corpse?.tombstone.kind === 'removed' ? corpse.tombstone.purgeAfter : null)
    .not.toBe(OBSERVED_AT + 60_000);
  expect(corpse?.tombstone.kind === 'removed' ? corpse.tombstone.purgeAfter : null)
    .toBeLessThanOrEqual(Date.now());
  expect(state.stamps).toHaveLength(1);
});

test('resolves a remapped stub without leaving the collapsed pair dying', async () => {
  const t = convexTest(schema, modules);
  await grantMapAccess(t, MAP, EDITOR, ['editor']);
  await seedTrackedTransition(t);
  const stubId = await seedCandidate(t, 'ABS-420', 'K162');
  let corpseId = '' as Id<'mapConnections'>;
  await t.run(async (ctx) => {
    await ctx.db.insert('mapSystems', {
      mapId: MAP,
      systemId: DESTINATION,
      deletedAt: OBSERVED_AT - 1_000,
      purgeAfter: OBSERVED_AT + 60_000,
    });
    corpseId = await ctx.db.insert('mapConnections', connectionInsert({
      mapId: MAP,
      fromSystemId: ORIGIN,
      toSystemId: DESTINATION,
      fromSignatureId: 'ABS-420',
      wormholeTypeCode: 'K162',
      fromWormholeTypeCode: 'K162',
      toWormholeTypeCode: null,
      massState: null,
      shipSize: null,
      deletedAt: OBSERVED_AT - 1_000,
      purgeAfter: OBSERVED_AT + 60_000,
    }));
  });

  expect(
    await t.mutation(
      jump.resolveJumpAuthoring,
      authorArgs({
        decision: {
          kind: 'resolve',
          candidateId: stubId,
          provenance: 'jump-verified',
          candidateIds: [stubId],
          survivors: [stubId],
        },
      }),
    ),
  ).toMatchObject({ status: 'authored' });

  const livePairs = (await mapState(t)).connections.filter(
    (row) => tombstoneDeletedAt(row) == null,
  );
  expect(livePairs).toEqual([expect.objectContaining({
    _id: stubId,
    from: expect.objectContaining({ signatureId: 'ABS-420' }),
    toSystemId: DESTINATION,
  })]);
  const corpse = await t.run(async (ctx) => await ctx.db.get(corpseId));
  expect(tombstoneDeletedAt(corpse!)).toBe(OBSERVED_AT - 1_000);
  expect(corpse?.tombstone.kind === 'removed' ? corpse.tombstone.purgeAfter : null)
    .not.toBe(OBSERVED_AT + 60_000);
  expect(corpse?.tombstone.kind === 'removed' ? corpse.tombstone.purgeAfter : null)
    .toBeLessThanOrEqual(Date.now());
});

test('ignores forged tracking rows that join to no location document', async () => {
  const t = convexTest(schema, modules);
  await grantMapAccess(t, MAP, EDITOR, ['editor']);
  await seedTrackedTransition(t);
  await t.run(async (ctx) => {
    await ctx.db.insert('mapTracking', {
      mapId: MAP,
      userId: 'user-forger',
      characterId: CHARACTER,
    });
  });
  const evidence = await t.query(jump.jumpEvidence, {
    userId: EDITOR,
    mapId: MAP,
    characterId: CHARACTER,
  });
  expect(evidence).toMatchObject({
    tracked: true,
    transition: { fromSolarSystemId: ORIGIN, toSolarSystemId: DESTINATION },
  });

  await t.run(async (ctx) => {
    await ctx.db.insert('characterLocation', {
      userId: 'user-forger',
      characterId: CHARACTER,
      solarSystemId: DESTINATION,
      stationId: null,
      structureId: null,
      shipTypeId: 587,
      prevSolarSystemId: ORIGIN,
      prevFresh: true,
      transitionObservedAt: OBSERVED_AT,
      observedAt: OBSERVED_AT,
      etagLocation: null,
      etagShip: null,
    });
  });
  const ambiguous = await t.query(jump.jumpEvidence, {
    userId: EDITOR,
    mapId: MAP,
    characterId: CHARACTER,
  });
  expect(ambiguous).toMatchObject({ tracked: false, transition: null });
});

test('authors one character among many unrelated trackers, and refuses one character past the tracking cap', async () => {
  const t = convexTest(schema, modules);
  await grantMapAccess(t, MAP, EDITOR, ['editor']);
  await seedTrackedTransition(t);
  await t.run(async (ctx) => {
    for (let index = 0; index < 257; index += 1) {
      await ctx.db.insert('mapTracking', {
        mapId: MAP,
        userId: `other-tracker-${index}`,
        characterId: CHARACTER + 1 + index,
      });
    }
  });
  const authored = await t.mutation(
    jump.resolveJumpAuthoring,
    authorArgs({
      decision: { kind: 'insert', candidateIds: [], survivors: [] },
    }),
  );
  expect(authored.status).toBe('authored');
  expect((await mapState(t)).connections).toHaveLength(1);

  await t.run(async (ctx) => {
    for (let index = 0; index < 256; index += 1) {
      await ctx.db.insert('mapTracking', {
        mapId: MAP,
        userId: `cap-tracker-${index}`,
        characterId: CHARACTER,
      });
    }
  });
  await expectConvexErrorCode(
    t.query(jump.jumpEvidence, {
      userId: EDITOR,
      mapId: MAP,
      characterId: CHARACTER,
    }),
    'MAP_TOO_LARGE',
  );
});

test('returns empty evidence until a tracked location carries a transition', async () => {
  const t = convexTest(schema, modules);
  await grantMapAccess(t, MAP, EDITOR, ['editor']);
  const readEvidence = () =>
    t.query(jump.jumpEvidence, {
      userId: EDITOR,
      mapId: MAP,
      characterId: CHARACTER,
    });
  const empty = {
    transition: null,
    lastProcessedTransitionAt: null,
    originLive: false,
    scannedTypeCodes: [],
    candidates: [],
  };
  expect(await readEvidence()).toEqual({ canEdit: true, tracked: false, ...empty });

  await seedTrackedTransition(t);
  await t.run(async (ctx) => {
    const location = requiredRow(
      await ctx.db
        .query('characterLocation')
        .withIndex('by_user_character', (q) =>
          q.eq('userId', TRACKER).eq('characterId', CHARACTER),
        )
        .unique(),
    );
    await ctx.db.patch(location._id, { transitionObservedAt: undefined });
  });
  expect(await readEvidence()).toEqual({ canEdit: true, tracked: true, ...empty });
});

test('returns processed evidence without origin candidates', async () => {
  const t = convexTest(schema, modules);
  await grantMapAccess(t, MAP, EDITOR, ['editor']);
  await seedTrackedTransition(t);
  await t.mutation(
    jump.resolveJumpAuthoring,
    authorArgs({
      decision: { kind: 'insert', candidateIds: [], survivors: [] },
    }),
  );
  const leftoverId = await seedCandidate(t, 'ABC', 'C247');
  const evidence = await t.query(jump.jumpEvidence, {
    userId: EDITOR,
    mapId: MAP,
    characterId: CHARACTER,
  });
  expect(evidence).toEqual({
    canEdit: true,
    tracked: true,
    transition: {
      fromSolarSystemId: ORIGIN,
      toSolarSystemId: DESTINATION,
      shipTypeId: 587,
      prevFresh: true,
      transitionObservedAt: OBSERVED_AT,
    },
    lastProcessedTransitionAt: OBSERVED_AT,
    originLive: false,
    scannedTypeCodes: [],
    candidates: [],
  });
  const leftover = await t.run(async (ctx) => await ctx.db.get(leftoverId));
  expect(leftover?.toSystemId).toBeNull();
});
