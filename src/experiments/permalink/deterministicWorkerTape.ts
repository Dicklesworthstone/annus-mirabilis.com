import type { VerifiablePublication } from "../../workers/scheduler/verifiedChannel.ts";
import { type DigestValue, scientificDigest } from "../digest/scientificDigest.ts";
import type { AcceptedSnapshot, RequestToken } from "../store/instanceStore.ts";
import { checkTapeCompatibility } from "./compatibility.ts";
import { draftTapeForSettings, environmentForSettings } from "./draftTape.ts";
import { validateTapeV2 } from "./schema.ts";
import { tapeStateOf } from "./sessionTape.ts";
import type { TapeV2 } from "./types.ts";
import type {
  WorkerTapeBinding,
  WorkerTapeCapture,
  WorkerTapeSession,
} from "./workerSessionTape.ts";

type DeterministicOwner = Readonly<{
  sourceDigest: string;
  modelId: string;
  label: string;
  outputIds: readonly string[];
}>;

function sameSettings(left: object, right: object): boolean {
  const other = right as Record<string, unknown>;
  return (
    Object.keys(left).length === Object.keys(right).length &&
    Object.entries(left).every(
      ([key, value]) => Object.hasOwn(other, key) && Object.is(value, other[key]),
    )
  );
}

function sameRequest(left: RequestToken, right: RequestToken): boolean {
  return (
    left.experimentId === right.experimentId &&
    left.instanceId === right.instanceId &&
    left.runId === right.runId &&
    left.parentRunId === right.parentRunId &&
    left.actionIndex === right.actionIndex &&
    sameSettings(left.revisions, right.revisions) &&
    sameSettings(left.parameters, right.parameters)
  );
}

function current(session: WorkerTapeSession, accepted: AcceptedSnapshot): boolean {
  const view = session.getSnapshot();
  return (
    view.accepted === accepted &&
    view.status === "accepted" &&
    !view.pending &&
    accepted.final &&
    view.requested !== null &&
    sameRequest(accepted, view.requested)
  );
}

/** Copy complete typed results, preserving binary64 values and distinguishing booleans from text. */
function digestValue(value: unknown): DigestValue {
  if (typeof value === "number" || typeof value === "string" || typeof value === "bigint")
    return value;
  if (typeof value === "boolean") return { boolean: value ? 1 : 0 };
  if (value === null) return { null: "null" };
  if (value instanceof Float64Array || value instanceof Uint8Array || value instanceof Uint32Array)
    return value.slice();
  if (Array.isArray(value)) return value.map(digestValue);
  if (value && typeof value === "object") {
    // Every record is tagged, so a result object cannot impersonate the boolean/null encoding.
    return {
      record: Object.fromEntries(
        Object.entries(value)
          .filter(([, entry]) => entry !== undefined)
          .map(([key, entry]) => [key, digestValue(entry)]),
      ),
    };
  }
  throw new TypeError("A scientific checkpoint contains an unsupported result field.");
}

/** Bind every recorded change to the complete worker result it reached. Single calculations
 * retain the original output digest, so existing notebook recordings keep their identity. */
export async function deterministicSequenceDigest(
  calculationDigest: string,
  history: Pick<TapeV2, "initialConditions" | "events">,
): Promise<string> {
  if (history.events.length === 0) return calculationDigest;
  const { digest } = await scientificDigest({
    format: "deterministic-worker-control-sequence-v1",
    calculationDigest,
    initialConditions: digestValue(history.initialConditions),
    events: digestValue(history.events),
  });
  return digest;
}

/**
 * A deterministic worker records the complete accepted calculation as a self-contained stop.
 * It does not infer a control history from the current settings. Existing authored settings tapes
 * keep their explicit legacy replay path; a scientific digest is always checked before publication.
 */
export function createDeterministicScientificTape(
  binding: WorkerTapeBinding,
  owner: DeterministicOwner,
): WorkerTapeBinding {
  if (
    binding.environment.streamVersion !== "deterministic" ||
    binding.environment.allocationId !== "deterministic"
  )
    throw new TypeError("A deterministic recording needs a deterministic worker owner.");
  const unavailable = (notice: string) => ({ kind: "unavailable" as const, notice });

  function validate(
    tape: TapeV2,
    states: readonly Readonly<Record<string, unknown>>[],
  ): string | null {
    const parameters = states[0];
    if (!parameters)
      return `This ${owner.label} checkpoint needs its complete original calculation settings.`;
    const initial = tapeStateOf(parameters);
    if (
      !initial ||
      !sameSettings(initial, tape.initialConditions) ||
      Object.keys(tape.initialConditions).length !== Object.keys(binding.defaults).length ||
      Object.keys(binding.defaults).some((key) => !Object.hasOwn(tape.initialConditions, key))
    )
      return `This ${owner.label} checkpoint needs its complete original calculation settings.`;
    const compatible = checkTapeCompatibility(tape, environmentForSettings(binding, parameters));
    if (!compatible.compatible) return `${compatible.notice} ${compatible.repair}`;
    if (tape.modelIdentity.artifactDigest !== owner.sourceDigest.replace(/^source:/, "host:"))
      return `This ${owner.label} checkpoint belongs to another evaluator source.`;
    if (
      tape.seed !== "0" ||
      tape.streamVersion !== "deterministic" ||
      tape.allocationId !== "deterministic" ||
      tape.acceptedCheckpoint.scientificState !== undefined
    )
      return `The ${owner.label} model has no random stream; its checkpoint must remain deterministic.`;
    if (
      tape.acceptedCheckpoint.acceptedInputRevision !== 0 ||
      tape.acceptedCheckpoint.acceptedActionIndex !== (tape.events.at(-1)?.actionIndex ?? 0) ||
      states.length !== tape.events.length + 1
    )
      return `The ${owner.label} recording does not reach its recorded checkpoint.`;
    // A declared sequence must account for the complete before/after state at every stop.
    // A validator may otherwise coerce a recorded control or silently change a second field.
    let prior = initial;
    for (const [index, event] of tape.events.entries()) {
      const next = states[index + 1];
      const wire = next && tapeStateOf(next);
      if (
        !wire ||
        event.previousValue === undefined ||
        !Object.is(event.previousValue, prior[event.paramId]) ||
        !sameSettings(wire, { ...prior, [event.paramId]: event.value })
      )
        return `The ${owner.label} sequence needs every change's exact previous and accepted settings.`;
      prior = wire;
    }
    if (!/^host:sha256:[a-f0-9]{64}$/.test(tape.acceptedCheckpoint.digest))
      return `This ${owner.label} checkpoint needs a scientific SHA-256 digest of its complete results.`;
    return null;
  }

  async function checkpointDigest(publication: VerifiablePublication) {
    const parameters = tapeStateOf(publication.parameters);
    const quantities = new Set(publication.outputs.map((output) => output.quantityId));
    if (
      !publication.final ||
      publication.experimentId !== binding.environment.experimentId ||
      !parameters ||
      quantities.size !== owner.outputIds.length ||
      publication.outputs.length !== owner.outputIds.length ||
      owner.outputIds.some((id) => !quantities.has(id))
    )
      return unavailable(`The ${owner.label} owner has no complete accepted calculation.`);
    const outputs = [...publication.outputs].sort((left, right) =>
      left.quantityId < right.quantityId ? -1 : left.quantityId > right.quantityId ? 1 : 0,
    );
    const { digest } = await scientificDigest({
      format: "deterministic-worker-scientific-checkpoint-v1",
      experimentId: binding.environment.experimentId,
      mode: binding.environment.mode,
      modelId: owner.modelId,
      tapeModelId: binding.environment.modelId,
      modelVersion: binding.environment.modelVersion,
      constantSetId: environmentForSettings(binding, publication.parameters).constantSetId,
      sourceDigest: owner.sourceDigest,
      actionIndex: 0,
      parameters: digestValue(publication.parameters),
      stepIndex: publication.stepIndex,
      simulationTime: publication.simulationTime,
      outputs: digestValue(outputs),
    });
    return { kind: "digest" as const, digest };
  }

  async function capture(
    session: WorkerTapeSession,
    accepted: AcceptedSnapshot,
  ): Promise<WorkerTapeCapture> {
    if (!current(session, accepted) || accepted.experimentId !== binding.environment.experimentId)
      return unavailable(
        `Finish the current ${owner.label} calculation before saving its checkpoint.`,
      );
    const publication = session.acceptedPublication?.();
    if (
      !publication?.final ||
      !sameRequest(publication, accepted) ||
      !Object.is(publication.stepIndex, accepted.stepIndex) ||
      !Object.is(publication.simulationTime, accepted.simulationTime)
    )
      return unavailable(
        `Calculate this ${owner.label} example before saving its scientific checkpoint.`,
      );
    try {
      const draft = draftTapeForSettings(binding, accepted.parameters);
      if (!draft)
        return unavailable(
          `The accepted ${owner.label} settings cannot form a complete checkpoint.`,
        );
      const calculated = await checkpointDigest(publication);
      if (calculated.kind !== "digest") return calculated;
      const tape = validateTapeV2({
        ...draft,
        acceptedCheckpoint: {
          acceptedActionIndex: 0,
          acceptedInputRevision: 0,
          digest: calculated.digest,
        },
      });
      const invalid = validate(tape, [accepted.parameters]);
      if (invalid) return unavailable(invalid);
      if (!current(session, accepted))
        return unavailable(
          `The ${owner.label} result changed while saving. Save the newly accepted calculation.`,
        );
      return { kind: "captured", tape };
    } catch {
      return unavailable(
        `The ${owner.label} checkpoint could not be captured. Calculate and try again.`,
      );
    }
  }

  return Object.freeze({
    ...binding,
    capture,
    scientificReplay: {
      allowLegacySettingsReplay: true,
      validate,
      async verify(tape: TapeV2, publication: VerifiablePublication) {
        const calculated = await checkpointDigest(publication);
        if (calculated.kind !== "digest") return calculated.notice;
        return (await deterministicSequenceDigest(calculated.digest, tape)) ===
          tape.acceptedCheckpoint.digest
          ? null
          : `The ${owner.label} owner's complete results do not match the recorded checkpoint.`;
      },
    },
  });
}
