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
import { readSystemStaticsForSystem } from '@/data/wh-statics/queries';
import {
  applyEliminationDeductions,
  readEliminationEvidence,
  type EliminationEvidence,
  type EliminationWriteOutcome,
} from './convex-door';
import { reportFailure } from '@/lib/failure-report';

export interface SignatureEliminationDependencies {
  readonly readEliminationEvidence: typeof readEliminationEvidence;
  readonly applyEliminationDeductions: typeof applyEliminationDeductions;
  readonly readSystemStaticsForSystem: typeof readSystemStaticsForSystem;
  readonly getWormholeCodex: typeof getWormholeCodex;
  readonly eliminateSignatures: typeof eliminateSignatures;
  readonly reconcileWhObservations: typeof reconcileWhObservations;
  readonly now: () => number;
  readonly reportEmissionFailure: (cause: unknown) => void | Promise<void>;
}

const productionDependencies: SignatureEliminationDependencies = {
  readEliminationEvidence,
  applyEliminationDeductions,
  readSystemStaticsForSystem,
  getWormholeCodex,
  eliminateSignatures,
  reconcileWhObservations,
  now: Date.now,
  reportEmissionFailure: (cause) => reportFailure('signature-elimination', 'wormhole observation write', cause),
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
  database: AnyPgDb,
  systemId: number,
  dependencies: SignatureEliminationDependencies,
): Promise<readonly string[] | null> {
  try {
    const staticTypeCodes = await dependencies.readSystemStaticsForSystem(
      database,
      systemId,
    );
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

async function resolveOneSystem(
  database: AnyPgDb,
  userId: string,
  mapId: string,
  systemId: number,
  loadCodex: () => Promise<readonly WormholeCodexEntry[] | null>,
  dependencies: SignatureEliminationDependencies,
): Promise<SignatureEliminationResponse['results'][number]> {
  const evidence = await dependencies.readEliminationEvidence(
    userId,
    mapId,
    systemId,
  );
  if (!evidence.canEdit) return quiet(systemId);

  const [codex, staticTypeCodes] = await Promise.all([
    loadCodex(),
    readStaticTypeCodes(database, systemId, dependencies),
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
    const byDeduction = new Map(deductions.map((entry) => [entry.signatureId, entry]));
    const byOutcome = new Map(outcomes.map((entry) => [entry.signatureId, entry]));
    try {
      await logIdentifications(
        database,
        systemId,
        evidence.signatures.map((signature) =>
          settleIdentity(
            signature,
            byDeduction.get(signature.signatureId),
            byOutcome.get(signature.signatureId),
          ),
        ),
        codex,
        dependencies,
      );
    } catch (cause) {
      await dependencies.reportEmissionFailure(cause);
      return { systemId, status: 'observations-unavailable' };
    }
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
  dependencies: SignatureEliminationDependencies = productionDependencies,
): Promise<SignatureEliminationResponse> {
  const results: SignatureEliminationResponse['results'][number][] = [];
  let codex: Promise<readonly WormholeCodexEntry[] | null> | undefined;
  const loadCodex = () => codex ??= readCodex(dependencies);
  let firstError: unknown;
  for (const systemId of request.systemIds) {
    try {
      const resolved = await resolveOneSystem(
        database,
        userId,
        request.mapId,
        systemId,
        loadCodex,
        dependencies,
      );
      results.push(resolved);
    } catch (cause) {
      firstError ??= cause;
    }
  }
  if (firstError !== undefined) throw firstError;
  return { results };
}
