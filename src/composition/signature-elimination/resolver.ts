import type { AnyPgDb } from '@/lib/db-types';
import type { ConnectionProvenance } from '@/data/eve-data/wormhole-contract';
import {
  getWormholeCodex,
  type WormholeCodexEntry,
} from '@/data/eve-data/universe-assets';
import { indexWormholeCodex } from '@/data/eve-data/wormhole-codex-index';
import {
  eliminateSignatures,
  type EliminationDeduction,
} from '@/data/maps/signature-eliminator';
import type {
  SignatureEliminationRequest,
  SignatureEliminationResponse,
} from '@/data/maps/api-contract';
import { observationFor } from '@/data/wh-observations/emission';
import {
  reconcileWhObservations,
  type WhObservationInput,
} from '@/data/wh-observations/queries';
import { getStaticTypeCodes } from '@/data/wh-statics/system-lookup';
import {
  applyEliminationDeductions,
  readEliminationEvidence,
  type EliminationEvidence,
  type EliminationWriteOutcome,
} from './convex-door';

export interface JumpElimination {
  readonly codex: readonly WormholeCodexEntry[];
  readonly observations: Array<() => Promise<void>>;
}

export interface SignatureEliminationDependencies {
  readonly readEliminationEvidence: typeof readEliminationEvidence;
  readonly applyEliminationDeductions: typeof applyEliminationDeductions;
  readonly getStaticTypeCodes: typeof getStaticTypeCodes;
  readonly getWormholeCodex: typeof getWormholeCodex;
  readonly eliminateSignatures: typeof eliminateSignatures;
  readonly reconcileWhObservations: typeof reconcileWhObservations;
  readonly now: () => number;
  readonly reportEmissionFailure: (cause: unknown) => void;
}

const productionDependencies: SignatureEliminationDependencies = {
  readEliminationEvidence,
  applyEliminationDeductions,
  getStaticTypeCodes,
  getWormholeCodex,
  eliminateSignatures,
  reconcileWhObservations,
  now: Date.now,
  reportEmissionFailure: (cause) => {
    console.error('Wormhole observation logging failed after elimination', cause);
  },
};

async function readCodex(
  dependencies: SignatureEliminationDependencies,
): Promise<readonly WormholeCodexEntry[] | null> {
  try {
    return (await dependencies.getWormholeCodex()).types;
  } catch {
    return null;
  }
}

async function readStaticTypeCodes(
  systemId: number,
  dependencies: SignatureEliminationDependencies,
): Promise<readonly string[] | null> {
  try {
    const staticTypeCodes = await dependencies.getStaticTypeCodes(systemId);
    return staticTypeCodes.length === 0 ? null : staticTypeCodes;
  } catch {
    return null;
  }
}

function quiet(systemId: number): SignatureEliminationResponse['results'][number] {
  return { systemId, status: 'quiet' };
}

interface SettledIdentity {
  readonly whTypeCode: string | null;
  readonly provenance: ConnectionProvenance | null;
  readonly observationKey: string | null;
  readonly migrated: boolean;
}

function settleIdentity(
  signature: EliminationEvidence['signatures'][number],
  deduction: EliminationDeduction | undefined,
  outcome: EliminationWriteOutcome | undefined,
): SettledIdentity {
  const applied = outcome?.outcome === 'applied' ? deduction : undefined;
  if (applied === undefined) {
    return {
      whTypeCode: signature.wormholeTypeCode,
      provenance: signature.typeProvenance,
      observationKey: signature.observationKey,
      migrated: false,
    };
  }
  const observationKey = outcome?.observationKey ?? signature.observationKey;
  return 'connectionId' in applied
    ? { whTypeCode: null, provenance: null, observationKey, migrated: true }
    : { whTypeCode: applied.typeCode, provenance: 'assumed', observationKey, migrated: false };
}

async function logIdentifications(
  database: AnyPgDb,
  systemId: number,
  settled: readonly SettledIdentity[],
  codex: readonly WormholeCodexEntry[],
  dependencies: SignatureEliminationDependencies,
): Promise<void> {
  const observedAt = new Date(dependencies.now());
  const codexIndex = indexWormholeCodex(codex);
  const upserts: WhObservationInput[] = [];
  const deleteKeys: string[] = [];
  for (const identity of settled) {
    const observation = identity.migrated
      ? null
      : observationFor(
          {
            typedSystemId: systemId,
            whTypeCode: identity.whTypeCode,
            provenance: identity.provenance,
            dedupeKey: identity.observationKey,
            destinationClassId: null,
          },
          codexIndex,
        );
    if (observation !== null) {
      upserts.push({ ...observation, observedAt });
    } else if (identity.observationKey !== null) {
      deleteKeys.push(identity.observationKey);
    }
  }
  await dependencies.reconcileWhObservations(database, { upserts, deleteKeys });
}

async function recordObservations(
  database: AnyPgDb,
  systemId: number,
  signatures: EliminationEvidence['signatures'],
  deductions: readonly EliminationDeduction[],
  outcomes: readonly EliminationWriteOutcome[],
  codex: readonly WormholeCodexEntry[],
  dependencies: SignatureEliminationDependencies,
  jump: JumpElimination | undefined,
): Promise<boolean> {
  // Explicit edits must correct or remove observations even with no deduction.
  // Automatic jumps only log the deductions that actually committed.
  if (jump && deductions.length === 0) return true;
  const byDeduction = new Map(deductions.map((entry) => [entry.signatureId, entry]));
  const byOutcome = new Map(outcomes.map((entry) => [entry.signatureId, entry]));
  const settled: SettledIdentity[] = [];
  for (const signature of signatures) {
    const outcome = byOutcome.get(signature.signatureId);
    if (jump && outcome?.outcome !== 'applied') continue;
    settled.push(settleIdentity(signature, byDeduction.get(signature.signatureId), outcome));
  }
  if (settled.length === 0) return true;
  const write = () => logIdentifications(database, systemId, settled, codex, dependencies);
  if (jump) {
    jump.observations.push(() => write().catch(dependencies.reportEmissionFailure));
    return true;
  }
  try {
    await write();
    return true;
  } catch (cause) {
    dependencies.reportEmissionFailure(cause);
    return false;
  }
}

async function resolveOneSystem(
  database: AnyPgDb,
  userId: string,
  mapId: string,
  systemId: number,
  loadCodex: () => Promise<readonly WormholeCodexEntry[] | null>,
  dependencies: SignatureEliminationDependencies,
  jump: JumpElimination | undefined,
): Promise<SignatureEliminationResponse['results'][number]> {
  const evidence = await dependencies.readEliminationEvidence(
    userId,
    mapId,
    systemId,
  );
  if (!evidence.canEdit) return quiet(systemId);

  const [codex, staticTypeCodes] = await Promise.all([
    loadCodex(),
    readStaticTypeCodes(systemId, dependencies),
  ]);

  const deductions = staticTypeCodes === null || codex === null
    ? []
    : (() => {
        const result = dependencies.eliminateSignatures({
          staticTypeCodes,
          codex,
          signatures: evidence.signatures,
          connections: evidence.connections,
        });
        return result.quiet ? [] : result.deductions;
      })();

  const outcomes = deductions.length === 0
    ? []
    : await dependencies.applyEliminationDeductions({
        userId,
        mapId,
        systemId,
        deductions,
      });

  if (codex !== null) {
    const recorded = await recordObservations(
      database, systemId, evidence.signatures, deductions, outcomes, codex, dependencies, jump,
    );
    if (!recorded) return { systemId, status: 'observations-unavailable' };
  }

  if (staticTypeCodes === null || codex === null) {
    return { systemId, status: 'statics-unavailable' };
  }

  const signatureIds = outcomes
    .filter((outcome) => outcome.outcome === 'applied')
    .map((outcome) => outcome.signatureId);
  return signatureIds.length === 0
    ? quiet(systemId)
    : { systemId, status: 'applied', signatureIds };
}

export async function resolveSignatureElimination(
  database: AnyPgDb,
  userId: string,
  request: SignatureEliminationRequest,
  options: { dependencies?: SignatureEliminationDependencies; jump?: JumpElimination } = {},
): Promise<SignatureEliminationResponse> {
  const { dependencies = productionDependencies, jump } = options;
  let codex: Promise<readonly WormholeCodexEntry[] | null> | undefined;
  const loadCodex = () => codex ??= jump ? Promise.resolve(jump.codex) : readCodex(dependencies);
  // The contract bounds this to two distinct systems. Even if one write
  // fails, the other must finish before we drain the observation queue.
  const settled = await Promise.allSettled(request.systemIds.map((systemId) =>
    resolveOneSystem(database, userId, request.mapId, systemId, loadCodex, dependencies, jump),
  ));
  const results = settled.map((item) => {
    if (item.status === 'rejected') throw item.reason;
    return item.value;
  });
  return { results };
}
