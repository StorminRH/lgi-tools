// @vitest-environment edge-runtime
import { convexTest } from 'convex-test';
import { afterEach, expect, it, vi } from 'vitest';
import { remainingMassAfterTravel } from '@/data/eve-data/wormhole-contract';
import { blankHallway } from '@/data/maps/connection-hallway';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';
import { expectConvexErrorCode, grantMapAccess, type Chain } from './__tests__/convexTest.setup';
import { modules } from './__tests__/modules.setup';

const MAP = 'pending-jump';
const USER = 'editor';
const FROM = 31_000_001;
const TO = 31_000_002;
const AT = 1_800_000_000_000;
const MASS = 10_000_000;

afterEach(() => { vi.useRealTimers(); });

async function track(t: Chain, characterId: number, destination = TO, at = AT) {
  await t.run(async (ctx) => {
    await ctx.db.insert('mapTracking', { mapId: MAP, userId: USER, characterId });
    await ctx.db.insert('characterLocation', {
      userId: USER,
      characterId,
      solarSystemId: destination,
      prevSolarSystemId: FROM,
      prevFresh: true,
      transitionObservedAt: at,
      observedAt: at,
      stationId: null,
      structureId: null,
      shipTypeId: 587,
      etagLocation: null,
      etagShip: null,
    });
  });
}

async function setup() {
  const t = convexTest(schema, modules);
  const candidates = await t.run(async (ctx) => {
    await ctx.db.insert('mapAccess', { mapId: MAP, userId: USER, roles: ['editor'] });
    await ctx.db.insert('mapSystems', { mapId: MAP, systemId: FROM, deletedAt: null, purgeAfter: null });
    const ids: Id<'mapConnections'>[] = [];
    for (const signatureId of ['AAA-001', 'BBB-002', 'CCC-003']) {
      const base = blankHallway({ mapId: MAP, fromSystemId: FROM, toSystemId: null });
      ids.push(await ctx.db.insert('mapConnections', {
        ...base,
        from: { ...base.from, signatureId, typeCode: 'C247', signalPct: 100 },
        to: { ...base.to, typeCode: 'K162' },
        identity: { kind: 'typed', provenance: 'human' },
        observationKey: `scan-${signatureId}`,
        firstSeenAt: AT - 100,
        lifetime: { kind: 'stage', lifeStage: 'under_1_day', observedAt: AT - 100 },
        shipSize: 'L',
      }));
    }
    return ids;
  });
  await track(t, 1);
  const selected = candidates[0];
  if (selected === undefined) throw new Error('missing candidate');
  const args = {
    userId: USER,
    mapId: MAP,
    characterId: 1,
    fromSolarSystemId: FROM,
    toSolarSystemId: TO,
    transitionObservedAt: AT,
    observedShipMassKg: MASS,
    observationKey: 'pending-observation',
    decision: {
      kind: 'resolve' as const,
      candidateId: selected,
      provenance: 'assumed' as const,
      candidateIds: candidates,
      survivors: candidates,
    },
  };
  return { t, candidates, args };
}

async function state(t: Chain) {
  return await t.run(async (ctx) => ({
    connections: await ctx.db.query('mapConnections').withIndex('by_map', (q) => q.eq('mapId', MAP)).take(64),
    systems: await ctx.db.query('mapSystems').withIndex('by_map', (q) => q.eq('mapId', MAP)).take(64),
  }));
}

async function pending(t: Chain, args: Awaited<ReturnType<typeof setup>>['args']) {
  const result = await t.mutation(internal.mapJumpAuthoring.resolveJumpAuthoring, args);
  if (result.status !== 'authored') throw new Error('expected authored pending jump');
  return result.emission.connectionId;
}

function answer(connectionId: Id<'mapConnections'>, targetConnectionId: Id<'mapConnections'>) {
  return { userId: USER, mapId: MAP, connectionId, targetConnectionId };
}

async function insertCorpse(t: Chain) {
  return await t.run(async (ctx) => ctx.db.insert('mapConnections', {
    ...blankHallway({ mapId: MAP, fromSystemId: FROM, toSystemId: TO }),
    tombstone: { kind: 'removed', deletedAt: AT - 1_000, purgeAfter: AT + 60_000 },
  }));
}

it('rejects field edits on an unanswered jump and preserves its selectable candidates', async () => {
  const { t, candidates, args } = await setup();
  const sourceId = await pending(t, args);
  const before = await state(t);
  await expectConvexErrorCode(t.withIdentity({ subject: USER }).mutation(api.mapAuthoringFields.setConnectionWormholeType, {
    mapId: MAP,
    connectionId: sourceId,
    side: 'from',
    value: 'C247',
  }), 'UNANSWERED_JUMP');
  expect(await state(t)).toEqual(before);
  const targetId = candidates[1];
  if (targetId === undefined) throw new Error('missing candidate');
  expect(await t.mutation(internal.mapJumpIdentity.reassociateJumpDestination, answer(sourceId, targetId)))
    .toMatchObject({ connectionId: targetId, toSystemId: TO });
});

it('leaves candidates and map systems untouched and excludes the prompt from future candidates', async () => {
  const { t, candidates, args } = await setup();
  const before = await state(t);
  const result = await t.mutation(internal.mapJumpAuthoring.resolveJumpAuthoring, args);
  expect(result).toMatchObject({ status: 'authored', emission: { toSystemId: null, destinationProvenance: null } });
  const after = await state(t);
  expect(after.systems).toEqual(before.systems);
  expect(after.connections.filter((row) => candidates.includes(row._id))).toEqual(before.connections);
  expect(after.connections.find((row) => !candidates.includes(row._id))).toMatchObject({
    toSystemId: null,
    from: { signatureId: null, typeCode: null },
    observedMassKg: MASS,
    resolution: { kind: 'awaiting-signature', destinationSystemId: TO, characterId: 1 },
  });
  const evidence = await t.query(internal.mapJumpEvidence.jumpEvidence, { userId: USER, mapId: MAP, characterId: 1 });
  expect(evidence).toMatchObject({ lastProcessedTransitionAt: AT, candidates: [] });
  expect(await t.mutation(internal.mapJumpAuthoring.resolveJumpAuthoring, args)).toEqual({ status: 'converged', reason: 'processed' });
  expect(await state(t)).toEqual(after);
  await t.run(async (ctx) => {
    const location = await ctx.db.query('characterLocation')
      .withIndex('by_user_character', (q) => q.eq('userId', USER).eq('characterId', 1))
      .unique();
    if (location === null) throw new Error('missing tracked location');
    await ctx.db.patch(location._id, { transitionObservedAt: AT + 1 });
  });
  const nextEvidence = await t.query(internal.mapJumpEvidence.jumpEvidence, {
    userId: USER, mapId: MAP, characterId: 1,
  });
  expect(nextEvidence.candidates.map((row) => row.id)).toEqual(candidates);
});

it.each([0, 1, 2])('commits only the chosen candidate %i and preserves scanned identity and static metadata', async (index) => {
  const { t, candidates, args } = await setup();
  const targetId = candidates[index];
  if (targetId === undefined) throw new Error('missing candidate');
  await t.run((ctx) => ctx.db.patch(targetId, { staticCode: 'C247', seatOrderAt: AT - 500 }));
  const before = await state(t);
  const sourceId = await pending(t, args);
  const emission = await t.mutation(internal.mapJumpIdentity.reassociateJumpDestination, answer(sourceId, targetId));
  const after = await state(t);
  const original = before.connections.find((row) => row._id === targetId);
  expect(emission).toMatchObject({ connectionId: targetId, toSystemId: TO, observationKey: original?.observationKey, destinationProvenance: 'human' });
  expect(after.connections.find((row) => row._id === targetId)).toEqual({
    ...original,
    massCheckpoints: [{ at: AT, totalKg: MASS }],
    firstCrossingAt: AT,
    lastCrossingAt: AT,
    toSystemId: TO,
    resolution: { kind: 'destination', provenance: 'human' },
    observedMassKg: MASS,
  });
  expect(after.connections.some((row) => row._id === sourceId)).toBe(false);
  expect(after.connections.filter((row) => candidates.includes(row._id) && row._id !== targetId))
    .toEqual(before.connections.filter((row) => row._id !== targetId));
  expect(after.systems.some((row) => row.systemId === TO)).toBe(true);
  await expectConvexErrorCode(t.mutation(internal.mapJumpIdentity.reassociateJumpDestination, answer(sourceId, targetId)), 'UNKNOWN_CONNECTION');
  expect(await state(t)).toEqual(after);
});

it('counts the jump when the chosen signature was marked stable before any travel', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: AT - 1 });
  const { t, candidates, args } = await setup();
  const targetId = candidates[1];
  if (targetId === undefined) throw new Error('missing candidate');
  await t.withIdentity({ subject: USER }).mutation(api.mapAuthoringFields.setConnectionMassState, {
    mapId: MAP,
    connectionId: targetId,
    value: 'stable',
  });
  const sourceId = await pending(t, args);
  await t.mutation(internal.mapJumpIdentity.reassociateJumpDestination, answer(sourceId, targetId));
  const after = await state(t);
  expect(after.connections.find((row) => row._id === targetId)).toMatchObject({
    toSystemId: TO,
    massState: 'stable',
    observedMassAtStateKg: 0,
    observedMassKg: MASS,
  });
  expect(after.connections.some((row) => row._id === sourceId)).toBe(false);
});

it('uses a report made after landing even if outbound authoring was delayed', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: AT + 1 });
  const { t, candidates, args } = await setup();
  const targetId = candidates[1]!;
  await t.withIdentity({ subject: USER }).mutation(api.mapAuthoringFields.setConnectionMassState, {
    mapId: MAP, connectionId: targetId, value: 'reduced',
  });
  const sourceId = await pending(t, args);
  await t.mutation(internal.mapJumpIdentity.reassociateJumpDestination, answer(sourceId, targetId));
  expect(await t.run((ctx) => ctx.db.get(targetId))).toMatchObject({
    massState: 'reduced', observedMassKg: MASS, observedMassAtStateKg: MASS,
  });
});

async function reportReduced(t: Chain, connectionId: Id<'mapConnections'>, at: number) {
  vi.setSystemTime(at);
  await t.withIdentity({ subject: USER }).mutation(api.mapAuthoringFields.setConnectionMassState, {
    mapId: MAP, connectionId, value: 'reduced',
  });
}

async function estimate(t: Chain, connectionId: Id<'mapConnections'>) {
  const row = await t.run((ctx) => ctx.db.get(connectionId));
  if (!row) throw new Error('missing chosen signature');
  return remainingMassAfterTravel(
    { totalMass: 2_000_000_000, massRegen: 0 }, row.massState,
    row.observedMassKg, row.observedMassAtStateKg, row.priorMassReports,
    row.massBaselineUpperKg,
  );
}

const SHIP = 300_000_000;

async function linkedJump(t: Chain, args: Awaited<ReturnType<typeof setup>>['args'], target: Id<'mapConnections'>) {
  const prompt = await pending(t, { ...args, observedShipMassKg: SHIP });
  await t.mutation(internal.mapJumpIdentity.reassociateJumpDestination, answer(prompt, target));
}

it.each([
  ['before', AT - 1, 0, 800_000_000],
  ['after', AT + 1, 180_000_000, 1_100_000_000],
  ['at', AT, 180_000_000, 1_100_000_000],
] as const)('aligns a return signature reported %s the tracked crossing', async (_, when, minKg, maxKg) => {
  vi.useFakeTimers({ toFake: ['Date'], now: AT });
  const { t, args, candidates } = await setup();
  const target = candidates[0]!;
  await linkedJump(t, args, target);
  const stub = await t.run((ctx) => {
    const base = blankHallway({ mapId: MAP, fromSystemId: TO, toSystemId: null });
    return ctx.db.insert('mapConnections', { ...base, from: { ...base.from, signatureId: 'RET-111' } });
  });
  await reportReduced(t, stub, when);
  await t.withIdentity({ subject: USER }).mutation(api.mapScan.linkStubToResolvedConnection, {
    mapId: MAP, stubConnectionId: stub, resolvedConnectionId: target,
  });
  expect(await estimate(t, target)).toEqual({ minKg, maxKg });
  await reportReduced(t, target, AT + 2);
  expect(await estimate(t, target)).toEqual({ minKg: 180_000_000, maxKg });
});

it.each([true, false])('aligns the return history with tracked crossings (repeated %s)', async (repeated) => {
  vi.useFakeTimers({ toFake: ['Date'], now: AT });
  const { t, args, candidates } = await setup();
  const target = candidates[0]!;
  const stub = await t.run((ctx) => {
    const base = blankHallway({ mapId: MAP, fromSystemId: TO, toSystemId: null });
    return ctx.db.insert('mapConnections', { ...base, from: { ...base.from, signatureId: 'RET-111' } });
  });
  if (repeated) await reportReduced(t, stub, AT - 1);
  await linkedJump(t, args, target);
  vi.setSystemTime(AT + 1);
  const editor = t.withIdentity({ subject: USER });
  await editor.mutation(api.mapAuthoringFields.setConnectionMassState, {
    mapId: MAP, connectionId: stub, value: repeated ? 'reduced' : 'critical',
  });
  if (!repeated) {
    await track(t, 2, TO, AT + 2);
    await t.mutation(internal.mapJumpAuthoring.resolveJumpAuthoring, {
      ...args, characterId: 2, transitionObservedAt: AT + 2,
    });
  }
  await editor.mutation(api.mapScan.linkStubToResolvedConnection, {
    mapId: MAP, stubConnectionId: stub, resolvedConnectionId: target,
  });
  expect(await estimate(t, target)).toEqual(repeated
    ? { minKg: 180_000_000, maxKg: 800_000_000 }
    : { minKg: 0, maxKg: 210_000_000 });
});

async function correctionFixture() {
  vi.useFakeTimers({ toFake: ['Date'], now: AT });
  const { t, args, candidates } = await setup();
  const target = candidates[0]!;
  await linkedJump(t, args, target);
  const editor = t.withIdentity({ subject: USER });
  const stub = (signatureId: string) => t.run((ctx) => {
    const base = blankHallway({ mapId: MAP, fromSystemId: TO, toSystemId: null });
    return ctx.db.insert('mapConnections', { ...base, from: { ...base.from, signatureId } });
  });
  const wrong = await stub('XXX-123');
  const right = await stub('YYY-123');
  const link = (stubConnectionId: Id<'mapConnections'>) => editor.mutation(api.mapScan.linkStubToResolvedConnection, {
    mapId: MAP, stubConnectionId, resolvedConnectionId: target,
  });
  const report = (connectionId: Id<'mapConnections'>, value: 'stable' | 'reduced' | 'critical' | null, at: number) => {
    vi.setSystemTime(at);
    return editor.mutation(api.mapAuthoringFields.setConnectionMassState, { mapId: MAP, connectionId, value });
  };
  const delayed = async () => {
    await track(t, 2, TO, AT + 1);
    await t.mutation(internal.mapJumpAuthoring.resolveJumpAuthoring, {
      ...args, characterId: 2, transitionObservedAt: AT + 1,
    });
  };
  return { t, target, candidates, wrong, right, link, report, delayed };
}

it.each([['stable', 'critical'], ['critical', 'stable']] as const)(
  'restores the original %s connection and returns the %s report to the evicted signature',
  async (original, incoming) => {
    const { t, target, wrong, right, link, report, delayed } = await correctionFixture();
    await report(target, original, AT + 2);
    await report(wrong, incoming, AT + 3);
    await link(wrong);
    expect((await t.run((ctx) => ctx.db.get(target)))?.massState).toBe(incoming);
    await delayed();
    await link(right);
    const { connections } = await state(t);
    const restored = connections.find((row) => row.from.signatureId === 'XXX-123');
    expect(restored).toMatchObject({ massState: incoming, massObservedAt: AT + 3, observedMassAtStateKg: 0 });
    expect(restored?.observedMassKg).toBeUndefined();
    expect(connections.find((row) => row._id === target)).toMatchObject({
      massState: original, massObservedAt: AT + 2, observedMassAtStateKg: SHIP + MASS,
    });
    expect(await estimate(t, target)).toEqual(original === 'stable'
      ? { minKg: 900_000_000, maxKg: 1_890_000_000 }
      : { minKg: 0, maxKg: 220_000_000 });
  },
);

it('removes the wrong signature from later reports and still accepts a newer replacement', async () => {
  const { t, target, wrong, right, link, report } = await correctionFixture();
  await report(wrong, 'reduced', AT - 1);
  await link(wrong);
  await report(target, 'reduced', AT + 1);
  expect((await estimate(t, target))?.maxKg).toBe(800_000_000);
  await link(right);
  expect(await estimate(t, target)).toEqual({ minKg: 180_000_000, maxKg: 1_100_000_000 });
  const restored = (await state(t)).connections.find((row) => row.from.signatureId === 'XXX-123')!;
  await report(restored._id, 'critical', AT + 2);
  await link(restored._id);
  expect((await estimate(t, target))?.maxKg).toBe(220_000_000);
});

it('keeps a baseline unknown through late authoring and a new observation resets it', async () => {
  const { t, target, wrong, link, report, delayed } = await correctionFixture();
  await t.run((ctx) => ctx.db.patch(target, { massCheckpoints: undefined, lastCrossingAt: AT + 5 }));
  await report(wrong, 'reduced', AT + 2);
  await link(wrong);
  await delayed();
  const linked = await t.run((ctx) => ctx.db.get(target));
  expect(linked?.observedMassAtStateKg).toBeUndefined();
  expect(linked?.massBaselineUpperKg).toBe(SHIP + MASS);
  expect(linked?.linkedMass?.to?.aligned?.massBaselineUpperKg).toBe(SHIP + MASS);
  await report(target, 'reduced', AT + 6);
  expect((await t.run((ctx) => ctx.db.get(target)))?.massBaselineUpperKg).toBeUndefined();
  expect(await estimate(t, target)).toEqual({ minKg: 180_000_000, maxKg: 1_100_000_000 });
});

it.each([false, true])('handles elimination on the opposite door after correction (cleared %s)', async (clear) => {
  const { t, target, candidates, wrong, right, link, report } = await correctionFixture();
  const other = candidates[1]!;
  await t.run(async (ctx) => {
    const row = (await ctx.db.get(target))!;
    await ctx.db.patch(target, { from: { ...row.from, signatureId: null } });
    await ctx.db.delete(candidates[2]!);
  });
  await report(other, 'stable', AT + 1);
  await report(wrong, 'critical', AT + 2);
  await link(wrong);
  expect((await t.run((ctx) => ctx.db.get(target)))?.from.signatureId).toBe('BBB-002');
  if (clear) await report(target, null, AT + 3);
  await link(right);
  expect((await t.run((ctx) => ctx.db.get(target)))?.massState).toBe(clear ? null : 'stable');
});

it('keeps the middle report when two crossings arrive after three reduced saves', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: AT });
  const { t, args, candidates } = await setup();
  const target = candidates[0]!;
  for (const at of [AT - 1, AT + 1, AT + 3]) await reportReduced(t, target, at);
  const source = await pending(t, { ...args, observedShipMassKg: 1_000_000_000 });
  await track(t, 2, TO, AT + 2);
  await t.mutation(internal.mapJumpAuthoring.resolveJumpAuthoring, {
    ...args, characterId: 2, transitionObservedAt: AT + 2, observedShipMassKg: 50_000_000,
  });
  await t.mutation(internal.mapJumpIdentity.reassociateJumpDestination, answer(source, target));
  expect(await estimate(t, target)).toEqual({ minKg: 180_000_000, maxKg: 1_050_000_000 });
});

it('restores the original report after moving travel through two other signatures', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: AT });
  const { t, args, candidates } = await setup();
  const a = candidates[0]!;
  const b = candidates[1]!;
  const c = candidates[2]!;
  await linkedJump(t, args, a);
  await reportReduced(t, a, AT + 1);
  const move = internal.mapJumpIdentity.reassociateJumpDestination;
  await t.mutation(move, answer(a, b));
  await t.mutation(move, answer(b, c));
  await track(t, 2, TO, AT + 2);
  await t.mutation(internal.mapJumpAuthoring.resolveJumpAuthoring, {
    ...args, characterId: 2, transitionObservedAt: AT + 2,
  });
  await t.mutation(move, answer(c, a));
  expect(await estimate(t, a)).toEqual({ minKg: 170_000_000, maxKg: 1_090_000_000 });
});

it('uses the newer critical report from the opposite end', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: AT - 1 });
  const { t, args, candidates } = await setup();
  const target = candidates[0]!;
  await t.withIdentity({ subject: USER }).mutation(api.mapAuthoringFields.setConnectionMassState, {
    mapId: MAP, connectionId: target, value: 'stable',
  });
  await linkedJump(t, args, target);
  const stub = await t.run((ctx) => {
    const base = blankHallway({ mapId: MAP, fromSystemId: TO, toSystemId: null });
    return ctx.db.insert('mapConnections', {
      ...base, from: { ...base.from, signatureId: 'RET-111' },
      massState: 'critical', massObservedAt: AT + 1, observedMassAtStateKg: 0,
    });
  });
  await t.withIdentity({ subject: USER }).mutation(api.mapScan.linkStubToResolvedConnection, {
    mapId: MAP, stubConnectionId: stub, resolvedConnectionId: target,
  });
  expect(await estimate(t, target)).toEqual({ minKg: 0, maxKg: 220_000_000 });
});

it('keeps pending reports with the signature when Leads to reuses its row', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: AT });
  const { t, args, candidates } = await setup();
  const first = await pending(t, args);
  await track(t, 2, TO + 1, AT + 1);
  const other = { ...args, characterId: 2, toSolarSystemId: TO + 1, transitionObservedAt: AT + 1 };
  const second = await pending(t, other);
  const target = candidates[0]!;
  const move = internal.mapJumpIdentity.reassociateJumpDestination;
  await t.mutation(move, answer(first, target));
  await t.withIdentity({ subject: USER }).mutation(api.mapScan.linkStubToResolvedConnection, {
    mapId: MAP, stubConnectionId: candidates[1]!, resolvedConnectionId: target,
  });
  const recreated = (await state(t)).connections.find((row) => row.from.signatureId === 'AAA-001')!;
  expect(recreated._id).not.toBe(target);
  await reportReduced(t, target, AT + 2);
  await track(t, 3, TO + 1, AT + 3);
  await t.mutation(internal.mapJumpAuthoring.resolveJumpAuthoring, {
    ...other, characterId: 3, transitionObservedAt: AT + 3, observedShipMassKg: SHIP,
  });
  await reportReduced(t, recreated._id, AT + 4);
  await t.mutation(move, answer(second, recreated._id));
  expect(await estimate(t, recreated._id)).toEqual({ minKg: 180_000_000, maxKg: 1_100_000_000 });
});

it.each(['prompt', 'certain', 'reassigned'] as const)(
  'returns a mark made before the jump to its signature when Leads to corrects a %s link',
  async (how) => {
    vi.useFakeTimers({ toFake: ['Date'], now: AT - 1 });
    const { t, args, candidates } = await setup();
    const marked = candidates[0]!;
    const unmarked = candidates[1]!;
    const move = internal.mapJumpIdentity.reassociateJumpDestination;
    await reportReduced(t, marked, AT - 1);
    vi.setSystemTime(AT);
    if (how === 'prompt') await t.mutation(move, answer(await pending(t, args), marked));
    if (how === 'certain') {
      await t.mutation(internal.mapJumpAuthoring.resolveJumpAuthoring, {
        ...args, decision: { ...args.decision, candidateId: marked, survivors: [marked] },
      });
    }
    if (how === 'reassigned') {
      await t.mutation(move, answer(await pending(t, args), candidates[2]!));
      await t.mutation(move, answer(candidates[2]!, marked));
    }
    expect(await t.run((ctx) => ctx.db.get(marked))).toMatchObject({
      toSystemId: TO, massState: 'reduced', observedMassAtStateKg: 0, observedMassKg: MASS,
    });

    await t.withIdentity({ subject: USER }).mutation(api.mapScan.linkStubToResolvedConnection, {
      mapId: MAP, stubConnectionId: unmarked, resolvedConnectionId: marked,
    });
    const rows = (await state(t)).connections;
    expect(rows.find((row) => row.from.signatureId === 'AAA-001')).toMatchObject({
      toSystemId: null, massState: 'reduced', massObservedAt: AT - 1, observedMassAtStateKg: 0,
    });
    const connection = rows.find((row) => row.from.signatureId === 'BBB-002');
    expect(connection).toMatchObject({ toSystemId: TO, massState: null, observedMassKg: MASS });
    expect(connection?.observedMassAtStateKg).toBeUndefined();
  },
);

it('keeps a report made after the jump on the connection when Leads to corrects a marked signature', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: AT - 1 });
  const { t, args, candidates } = await setup();
  const marked = candidates[0]!;
  await reportReduced(t, marked, AT - 1);
  vi.setSystemTime(AT);
  await t.mutation(internal.mapJumpIdentity.reassociateJumpDestination, answer(await pending(t, args), marked));
  vi.setSystemTime(AT + 1);
  const asUser = t.withIdentity({ subject: USER });
  await asUser.mutation(api.mapAuthoringFields.setConnectionMassState, {
    mapId: MAP, connectionId: marked, value: 'critical',
  });
  await asUser.mutation(api.mapScan.linkStubToResolvedConnection, {
    mapId: MAP, stubConnectionId: candidates[1]!, resolvedConnectionId: marked,
  });
  const rows = (await state(t)).connections;
  expect(rows.find((row) => row.from.signatureId === 'AAA-001')).toMatchObject({ massState: 'reduced' });
  expect(rows.find((row) => row.from.signatureId === 'BBB-002')).toMatchObject({
    massState: 'critical', massObservedAt: AT + 1, observedMassAtStateKg: MASS,
  });
});

it.each([MASS, SHIP * 2, undefined])('does not restore a different jump to the same system (%s kg)', async (kg) => {
  vi.useFakeTimers({ toFake: ['Date'], now: AT });
  const { t, args, candidates } = await setup();
  const original = candidates[0]!;
  const moved = candidates[1]!;
  const fresh = candidates[2]!;
  const move = internal.mapJumpIdentity.reassociateJumpDestination;
  await linkedJump(t, args, original);
  await reportReduced(t, original, AT + 1);
  await t.mutation(move, answer(original, moved));
  await t.run(async (ctx) => {
    await ctx.db.delete(moved);
    await ctx.db.patch(fresh, { toSystemId: TO, observedMassKg: kg });
  });
  await t.mutation(move, answer(fresh, original));
  const row = await t.run((ctx) => ctx.db.get(original));
  expect(row?.observedMassAtStateKg ?? 0).toBe(0);
  expect(row?.priorMassReports).toBeUndefined();
  expect(await estimate(t, original)).not.toBeNull();
});

it('rejects a saved baseline beyond the returning counter and transfers the crossing times', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: AT });
  const { t, args, candidates } = await setup();
  const original = candidates[0]!;
  const moved = candidates[1]!;
  const move = internal.mapJumpIdentity.reassociateJumpDestination;
  await linkedJump(t, args, original);
  await reportReduced(t, original, AT + 1);
  await t.mutation(move, answer(original, moved));
  const cleared = await t.run((ctx) => ctx.db.get(original));
  expect(cleared?.observedMassAtStateKg).toBe(0);
  expect(cleared?.firstCrossingAt).toBeUndefined();
  expect(cleared?.lastCrossingAt).toBeUndefined();
  await t.run((ctx) => ctx.db.patch(moved, { observedMassKg: MASS }));
  await track(t, 2, TO, AT + 2);
  await t.mutation(internal.mapJumpAuthoring.resolveJumpAuthoring, {
    ...args, characterId: 2, transitionObservedAt: AT + 2, observedShipMassKg: null,
  });
  await t.mutation(move, answer(moved, original));
  expect(await t.run((ctx) => ctx.db.get(original))).toMatchObject({
    firstCrossingAt: AT, lastCrossingAt: AT + 2, observedMassKg: MASS,
  });
  expect(await estimate(t, original)).toEqual({ minKg: 180_000_000 - MASS, maxKg: 1_100_000_000 - MASS });
});

it.each([false, true])('manual placement consumes the pending jump (reverse %s)', async (reverse) => {
  const { t, args } = await setup();
  const prompt = await pending(t, args);
  if (reverse) await t.run((ctx) => ctx.db.insert('mapSystems', { mapId: MAP, systemId: TO }));
  const { connectionId } = await t.withIdentity({ subject: USER }).mutation(api.mapAuthoringHome.addSystemFromNode, {
    mapId: MAP, fromSystemId: reverse ? TO : FROM, toSystemId: reverse ? FROM : TO,
  });
  expect(await t.run((ctx) => ctx.db.get(prompt))).toBeNull();
  await track(t, 2, TO, AT + 1);
  await t.mutation(internal.mapJumpAuthoring.resolveJumpAuthoring, {
    ...args, characterId: 2, transitionObservedAt: AT + 1, observationKey: 'later',
  });
  expect(await t.run((ctx) => ctx.db.get(connectionId))).toMatchObject({
    observationKey: args.observationKey, observedMassKg: MASS * 2,
  });
});

it('keeps the pre-crossing ceiling when reduced is repeated before travel is authored', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: AT - 1 });
  const { t, candidates, args } = await setup();
  const target = candidates[0]!;
  await reportReduced(t, target, AT - 1);
  await reportReduced(t, target, AT + 1);
  await reportReduced(t, target, AT + 2);
  const source = await pending(t, { ...args, observedShipMassKg: 300_000_000 });
  const prompt = await t.run((ctx) => ctx.db.get(source));
  if (prompt?.resolution.kind !== 'awaiting-signature') throw new Error('missing prompt');
  expect(prompt.resolution.candidates[0]?.massObservation).toMatchObject({
    observedMassAtStateKg: 300_000_000,
    massObservedAt: AT + 2,
    priorMassReports: [
      { state: 'reduced', atKg: 0, observedAt: AT - 1 },
      { state: 'reduced', atKg: 300_000_000, observedAt: AT + 1 },
    ],
  });
  await t.mutation(internal.mapJumpIdentity.reassociateJumpDestination, answer(source, target));
  expect(await estimate(t, target)).toEqual({ minKg: 180_000_000, maxKg: 800_000_000 });
});

it.each([MASS, 3 * MASS])('keeps a second prompt independent of a first jump of %i kg', async (firstMass) => {
  vi.useFakeTimers({ toFake: ['Date'], now: AT });
  const { t, candidates, args } = await setup();
  const target = candidates[0]!;
  const first = await pending(t, { ...args, observedShipMassKg: firstMass });
  await reportReduced(t, target, AT + 1);
  await track(t, 2, TO + 1, AT + 2);
  const second = await pending(t, {
    ...args, characterId: 2, toSolarSystemId: TO + 1, transitionObservedAt: AT + 2,
    observationKey: 'second', observedShipMassKg: 2 * MASS,
  });
  const move = internal.mapJumpIdentity.reassociateJumpDestination;
  await t.mutation(move, answer(first, target));
  await reportReduced(t, target, AT + 3);
  await t.mutation(move, answer(target, candidates[1]!));
  await t.mutation(move, answer(second, target));
  expect(await estimate(t, target)).toEqual({ minKg: 180_000_000, maxKg: 1_080_000_000 });
});

it('keeps a newer report when a correction makes a second prompt actionable again', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: AT + 1 });
  const { t, candidates, args } = await setup();
  const targetId = candidates[0]!;
  const sourceId = await pending(t, args);
  const other = await t.run(async (ctx) => {
    const row = await ctx.db.get(sourceId);
    if (row?.resolution.kind !== 'awaiting-signature') throw new Error('missing prompt');
    return ctx.db.insert('mapConnections', {
      ...blankHallway({ mapId: MAP, fromSystemId: FROM, toSystemId: null }),
      resolution: { ...row.resolution, destinationSystemId: TO + 1 },
      observedMassKg: MASS * 2,
    });
  });
  const report = (value: 'stable' | 'reduced') =>
    t.withIdentity({ subject: USER }).mutation(api.mapAuthoringFields.setConnectionMassState, {
      mapId: MAP, connectionId: targetId, value,
    });
  const move = internal.mapJumpIdentity.reassociateJumpDestination;
  await report('stable');
  await t.mutation(move, answer(sourceId, targetId));
  vi.setSystemTime(AT + 2);
  await report('reduced');
  await t.mutation(move, answer(targetId, candidates[1]!));
  await t.mutation(move, answer(other, targetId));
  expect(await t.run((ctx) => ctx.db.get(targetId))).toMatchObject({
    toSystemId: TO + 1, massState: 'reduced', observedMassKg: MASS * 2,
    observedMassAtStateKg: MASS * 2, massObservedAt: AT + 2,
  });
});

it('retains a selectable signature when claiming a static replaces its row id', async () => {
  const { t, candidates, args } = await setup();
  const sourceId = await pending(t, args);
  const replacedId = candidates[1];
  if (replacedId === undefined) throw new Error('missing candidate');
  const claimedId = await t.run(async (ctx) => {
    const row = await ctx.db.get(replacedId);
    if (row === null) throw new Error('missing candidate');
    const { _id, _creationTime, ...fields } = row;
    const id = await ctx.db.insert('mapConnections', { ...fields, staticCode: 'C247', seatOrderAt: AT - 200 });
    await ctx.db.delete(_id);
    return id;
  });
  const emission = await t.mutation(internal.mapJumpIdentity.reassociateJumpDestination, answer(sourceId, claimedId));
  expect(emission).toMatchObject({ connectionId: claimedId, toSystemId: TO, observationKey: 'scan-BBB-002' });
  expect((await state(t)).connections.find((row) => row._id === claimedId)).toMatchObject({ staticCode: 'C247', seatOrderAt: AT - 200 });
});

it.each([AT - 1, AT + 1])('counts another pilot at %s without reopening the owner’s prompt', async (when) => {
  const { t, args } = await setup();
  const sourceId = await pending(t, args);
  await track(t, 2, TO, when);
  await t.mutation(internal.mapJumpAuthoring.resolveJumpAuthoring, {
    ...args, characterId: 2, transitionObservedAt: when,
  });
  expect(await t.run((ctx) => ctx.db.get(sourceId))).toMatchObject({
    resolution: { lastOutboundAt: AT, characterId: 1 },
    firstCrossingAt: Math.min(when, AT), lastCrossingAt: Math.max(when, AT), observedMassKg: MASS * 2,
  });
});

it('shares one pending jump across tracked characters and counts each transition once', async () => {
  const { t, args } = await setup();
  await track(t, 2);
  const sourceId = await pending(t, args);
  const second = { ...args, characterId: 2, observationKey: 'second-jump' };
  expect(await t.mutation(internal.mapJumpAuthoring.resolveJumpAuthoring, second))
    .toMatchObject({ status: 'converged', emission: { connectionId: sourceId, toSystemId: null } });
  await t.mutation(internal.mapJumpAuthoring.resolveJumpAuthoring, second);
  const after = await state(t);
  expect(after.connections.filter((row) => row.resolution.kind === 'awaiting-signature')).toHaveLength(1);
  expect(after.connections.find((row) => row._id === sourceId)?.observedMassKg).toBe(MASS * 2);
  expect(after.systems.map((row) => row.systemId)).toEqual([FROM]);
});

it('rebinds an unscanned candidate when typing it claims a static placeholder', async () => {
  const { t, candidates, args } = await setup();
  const targetId = candidates[1];
  if (targetId === undefined) throw new Error('missing candidate');
  const placeholderId = await t.run(async (ctx) => {
    const target = await ctx.db.get(targetId);
    if (target === null) throw new Error('missing candidate');
    await ctx.db.patch(targetId, { from: { ...target.from, signatureId: null } });
    const base = blankHallway({ mapId: MAP, fromSystemId: FROM, toSystemId: null });
    return await ctx.db.insert('mapConnections', {
      ...base,
      from: { ...base.from, typeCode: 'C247' },
      to: { ...base.to, typeCode: 'K162' },
      staticCode: 'C247',
    });
  });
  const sourceId = await pending(t, args);
  await t.withIdentity({ subject: USER }).mutation(api.mapAuthoringFields.setConnectionMassState, {
    mapId: MAP, connectionId: targetId, value: 'reduced',
  });
  await t.withIdentity({ subject: USER }).mutation(api.mapAuthoringFields.setConnectionWormholeType, {
    mapId: MAP,
    connectionId: targetId,
    side: 'from',
    value: 'C247',
  });
  const afterClaim = await state(t);
  expect(afterClaim.connections.some((row) => row._id === targetId)).toBe(false);
  expect(afterClaim.connections.find((row) => row._id === placeholderId)).toMatchObject({
    massState: 'reduced', observedMassAtStateKg: 0,
  });
  expect(afterClaim.connections.find((row) => row._id === sourceId)?.resolution).toMatchObject({
    kind: 'awaiting-signature',
    candidates: [
      { connectionId: candidates[0], signatureId: 'AAA-001' },
      { connectionId: placeholderId, signatureId: null },
      { connectionId: candidates[2], signatureId: 'CCC-003' },
    ],
  });
  expect(await t.mutation(internal.mapJumpIdentity.reassociateJumpDestination, answer(sourceId, placeholderId)))
    .toMatchObject({ connectionId: placeholderId, toSystemId: TO });
  expect(await t.run((ctx) => ctx.db.get(placeholderId))).toMatchObject({
    massState: 'reduced', observedMassKg: MASS, observedMassAtStateKg: MASS,
  });
});

it('skeletons a dying pair to the same destination when deferring and when answering the jump', async () => {
  const { t, candidates, args } = await setup();
  const purgeAfter = async (id: Id<'mapConnections'>) => {
    const row = await t.run((ctx) => ctx.db.get(id));
    return row?.tombstone.kind === 'removed' ? row.tombstone.purgeAfter : null;
  };
  const deferredCorpseId = await insertCorpse(t);
  const sourceId = await pending(t, args);
  expect(await purgeAfter(deferredCorpseId)).not.toBe(AT + 60_000);
  expect(await purgeAfter(deferredCorpseId)).toBeLessThanOrEqual(Date.now());

  const targetId = candidates[1];
  if (targetId === undefined) throw new Error('missing candidate');
  const answeredCorpseId = await insertCorpse(t);
  expect(await purgeAfter(answeredCorpseId)).toBe(AT + 60_000);
  await t.mutation(internal.mapJumpIdentity.reassociateJumpDestination, answer(sourceId, targetId));
  expect(await purgeAfter(answeredCorpseId)).not.toBe(AT + 60_000);
  expect(await purgeAfter(answeredCorpseId)).toBeLessThanOrEqual(Date.now());
});

it('rejects an answer once the origin system is removed (UNKNOWN_ORIGIN, no detail) and preserves the pending jump', async () => {
  const { t, candidates, args } = await setup();
  const sourceId = await pending(t, args);
  const targetId = candidates[1];
  if (targetId === undefined) throw new Error('missing candidate');
  await t.run(async (ctx) => {
    const origin = await ctx.db
      .query('mapSystems')
      .withIndex('by_map_system', (q) => q.eq('mapId', MAP).eq('systemId', FROM))
      .unique();
    if (origin === null) throw new Error('missing origin');
    await ctx.db.patch('mapSystems', origin._id, { deletedAt: AT, purgeAfter: AT + 1 });
  });
  const before = await state(t);
  const refused = await expectConvexErrorCode(
    t.mutation(internal.mapJumpIdentity.reassociateJumpDestination, answer(sourceId, targetId)),
    'UNKNOWN_ORIGIN',
  );
  expect(refused.data).toEqual({ code: 'UNKNOWN_ORIGIN' });
  expect(await state(t)).toEqual(before);
});

it('does not absorb an awaiting jump as an unlabelled counterpart during elimination', async () => {
  const { t, candidates, args } = await setup();
  const sourceId = await pending(t, args);
  const resolvedId = await t.run(async (ctx) => {
    for (const id of candidates) await ctx.db.delete(id);
    await ctx.db.insert('mapSystems', { mapId: MAP, systemId: TO, deletedAt: null, purgeAfter: null });
    const stub = blankHallway({ mapId: MAP, fromSystemId: TO, toSystemId: null });
    await ctx.db.insert('mapConnections', { ...stub, from: { ...stub.from, signatureId: 'DDD-004' } });
    return await ctx.db.insert('mapConnections', blankHallway({ mapId: MAP, fromSystemId: TO, toSystemId: FROM }));
  });
  const before = await t.run((ctx) => ctx.db.get(sourceId));
  expect(await t.mutation(internal.mapScan.applyEliminationDeductions, {
    userId: USER,
    mapId: MAP,
    systemId: TO,
    deductions: [{ signatureId: 'DDD-004', connectionId: resolvedId, expectedTypeCode: null, provenance: 'assumed' }],
  })).toMatchObject([{ outcome: 'applied' }]);
  expect(await t.run((ctx) => ctx.db.get(sourceId))).toEqual(before);
});

it('repairs legacy pending jumps onto identified signatures while retaining both observation keys', async () => {
  const { t, candidates } = await setup();
  const sourceId = candidates[0];
  const targetId = candidates[1];
  if (sourceId === undefined || targetId === undefined) throw new Error('missing candidate');
  await t.run((ctx) => ctx.db.patch(targetId, { massState: 'stable', observedMassAtStateKg: 0 }));
  await t.run((ctx) => ctx.db.patch(sourceId, {
    toSystemId: TO,
    observedMassKg: MASS,
    resolution: { kind: 'pending', provenance: 'assumed', characterId: 1, candidateIds: candidates },
  }));
  const emission = await t.mutation(internal.mapJumpIdentity.reassociateJumpDestination, answer(sourceId, targetId));
  expect(emission).toMatchObject({ connectionId: targetId, toSystemId: TO, observationKey: 'scan-BBB-002' });
  const after = await state(t);
  expect(after.connections.find((row) => row._id === sourceId)).toMatchObject({ toSystemId: null, observationKey: 'scan-AAA-001' });
  expect(after.connections.find((row) => row._id === sourceId)?.observedMassKg).toBeUndefined();
  expect(after.connections.find((row) => row._id === targetId)).toMatchObject({
    toSystemId: TO,
    observationKey: 'scan-BBB-002',
    observedMassKg: MASS,
    massState: 'stable',
    observedMassAtStateKg: 0,
  });
});

it('rejects unauthorized, non-offered and unusable answers without publishing a destination', async () => {
  const { t, candidates, args } = await setup();
  const sourceId = await pending(t, args);
  const firstId = candidates[0];
  if (firstId === undefined) throw new Error('missing candidate');
  await grantMapAccess(t, MAP, 'viewer', ['viewer']);
  const before = await state(t);
  await expectConvexErrorCode(t.mutation(internal.mapJumpIdentity.reassociateJumpDestination, { ...answer(sourceId, firstId), userId: 'viewer' }), 'FORBIDDEN');
  expect(await state(t)).toEqual(before);
  const unoffered = await t.run((ctx) => ctx.db.insert('mapConnections', blankHallway({ mapId: MAP, fromSystemId: FROM, toSystemId: null })));
  const withOther = await state(t);
  await expectConvexErrorCode(t.mutation(internal.mapJumpIdentity.reassociateJumpDestination, answer(sourceId, unoffered)), 'INVALID_SIGNATURE_CHOICE');
  expect(await state(t)).toEqual(withOther);

  for (const [index, change, code] of [
    [0, 'resolved', 'INVALID_REASSOCIATION'],
    [1, 'deleted', 'CONNECTION_TOMBSTONED'],
    [2, 'mass', 'TARGET_HAS_JUMP_FACTS'],
    [2, 'baseline', 'TARGET_HAS_JUMP_FACTS'],
  ] as const) {
    const targetId = candidates[index];
    if (targetId === undefined) throw new Error('missing candidate');
    await t.run(async (ctx) => {
      if (change === 'resolved') await ctx.db.patch(targetId, { toSystemId: TO + 1 });
      if (change === 'deleted') await ctx.db.patch(targetId, { tombstone: { kind: 'removed', deletedAt: AT, purgeAfter: null } });
      if (change === 'mass') await ctx.db.patch(targetId, { observedMassKg: 1 });
      if (change === 'baseline') await ctx.db.patch(targetId, { observedMassKg: undefined, observedMassAtStateKg: 1 });
    });
    const unchanged = await state(t);
    await expectConvexErrorCode(t.mutation(internal.mapJumpIdentity.reassociateJumpDestination, answer(sourceId, targetId)), code);
    expect(await state(t), change).toEqual(unchanged);
  }
  expect((await state(t)).systems.map((row) => row.systemId)).toEqual([FROM]);
});

it('moves return-side evidence with the jump and preserves it through undo and eviction', async () => {
  const { t, target, candidates, wrong, right, link, report, delayed } = await correctionFixture();
  const move = internal.mapJumpIdentity.reassociateJumpDestination;
  const other = candidates[1]!;
  await report(target, 'stable', AT + 2);
  await report(wrong, 'critical', AT + 3);
  await link(wrong);
  await delayed();
  await t.mutation(move, answer(target, other));
  expect((await t.run((ctx) => ctx.db.get(target)))?.massState).toBe('stable');
  expect(await estimate(t, other)).toEqual({ minKg: 0, maxKg: 220_000_000 });
  await t.mutation(move, answer(other, target));
  expect((await t.run((ctx) => ctx.db.get(other)))?.massState).toBeNull();
  expect(await estimate(t, target)).toEqual({ minKg: 0, maxKg: 220_000_000 });
  await link(right);
  expect((await state(t)).connections.find((row) => row.from.signatureId === 'XXX-123'))
    .toMatchObject({ massState: 'critical', observedMassAtStateKg: 0 });
  expect((await estimate(t, target))?.minKg).toBe(900_000_000);
});

it('respects a clear when the displaced signature is linked again', async () => {
  const { t, target, wrong, right, link, report } = await correctionFixture();
  await report(wrong, 'critical', AT + 1);
  await link(wrong);
  await report(target, null, AT + 2);
  await link(right);
  const stub = (await state(t)).connections.find((row) => row.from.signatureId === 'XXX-123')!;
  expect(stub.massState).toBeNull();
  await link(stub._id);
  expect((await t.run((ctx) => ctx.db.get(target)))?.massState).toBeNull();
});

it('subtracts later crossings even when travel at link time was undated', async () => {
  const { t, target, wrong, link, report, delayed } = await correctionFixture();
  await t.run((ctx) => ctx.db.patch(target, {
    firstCrossingAt: undefined, lastCrossingAt: undefined, massCheckpoints: undefined,
  }));
  await report(wrong, 'critical', AT);
  await link(wrong);
  expect((await estimate(t, target))?.maxKg).toBe(220_000_000);
  await delayed();
  expect((await estimate(t, target))?.maxKg).toBe(210_000_000);
});
