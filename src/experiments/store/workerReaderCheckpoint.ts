import type { LabReference } from "../../reader/stack/stackStore.ts";
import { singleTapePayload } from "../permalink/codecCore.ts";
import { checkTapeCompatibility } from "../permalink/compatibility.ts";
import { environmentForSettings } from "../permalink/draftTape.ts";
import { validateTapeV2 } from "../permalink/schema.ts";
import { settingsFromTape, tapeStateDigestV2, tapeStateOf } from "../permalink/sessionTape.ts";
import type { TapeV2 } from "../permalink/types.ts";
import type { WorkerTapeBinding, WorkerTapeSession } from "../permalink/workerSessionTape.ts";
import { MAX_READER_CHECKPOINT_BYTES } from "./checkpointLimits.ts";
import { checkpointJson } from "./instanceCheckpoint.ts";
import type { AcceptedSnapshot } from "./instanceStore.ts";
import type { ArchivedReaderReference } from "./readerCheckpoint.ts";
import type { RetainedSession, SessionRetentionIdentity } from "./sessionRetention.ts";

/** A scientific tape verifies recomputation; it never imports the old owner's local counters. */
export type WorkerReaderCheckpointArchive = Readonly<{
  workerReaderCheckpointVersion: 1;
  placementKey: string;
  sourceDigest: string;
  instanceId: string;
  runId: string;
  tape: TapeV2;
}>;

/** A bounded, lossless wire tape keeps every logical stream position without storing repetitions. */
export type CompactWorkerReaderCheckpointArchive = Readonly<{
  workerReaderCheckpointVersion: 2;
  placementKey: string;
  sourceDigest: string;
  instanceId: string;
  runId: string;
  tape: string;
}>;

type WorkerReaderCheckpointRecord =
  | WorkerReaderCheckpointArchive
  | CompactWorkerReaderCheckpointArchive;

/** The same canonical form identifies a recovery before and after its owner is recreated. */
export function workerReaderTapeJson(tape: TapeV2): string {
  return checkpointJson(singleTapePayload(tape), MAX_READER_CHECKPOINT_BYTES);
}

export type WorkerReaderCheckpointInspection =
  | Readonly<{ kind: "checkpoint"; tape: TapeV2 }>
  | Readonly<{ kind: "not-restored"; notice: string }>;

export type WorkerReaderCheckpointBinding = Readonly<{
  kind: "worker";
  tape: WorkerTapeBinding;
  capture(
    session: RetainedSession,
    identity: SessionRetentionIdentity,
    placementKey: string,
  ): Promise<ArchivedReaderReference | null>;
  inspect(
    reference: LabReference,
    identity: SessionRetentionIdentity,
    placementKey: string,
  ): WorkerReaderCheckpointInspection;
}>;

const bindings = new WeakMap<WorkerTapeBinding, WorkerReaderCheckpointBinding>();

export function workerReaderCheckpointDigest(archive: WorkerReaderCheckpointRecord): string {
  return tapeStateDigestV2(
    { workerReaderCheckpoint: checkpointJson(archive, MAX_READER_CHECKPOINT_BYTES) },
    0,
  );
}

function current(session: RetainedSession, accepted: AcceptedSnapshot): boolean {
  const view = session.getSnapshot();
  return (
    view.accepted === accepted &&
    view.status === "accepted" &&
    !view.pending &&
    accepted.final &&
    view.requested?.runId === accepted.runId &&
    view.requested.actionIndex === accepted.actionIndex
  );
}

/** Validate only data here. Opening a reader frame must never construct or execute a worker. */
export function createWorkerReaderCheckpointBinding(
  tape: WorkerTapeBinding,
): WorkerReaderCheckpointBinding {
  const existing = bindings.get(tape);
  if (existing) return existing;
  const inspect: WorkerReaderCheckpointBinding["inspect"] = (reference, identity, placementKey) => {
    const refuse = (notice: string): WorkerReaderCheckpointInspection => ({
      kind: "not-restored",
      notice,
    });
    try {
      if (reference.compactTape.length > MAX_READER_CHECKPOINT_BYTES)
        return refuse("The saved comparison exceeds the reader's record budget.");
      const raw: unknown = JSON.parse(reference.compactTape);
      checkpointJson(raw, MAX_READER_CHECKPOINT_BYTES);
      if (!raw || typeof raw !== "object" || Array.isArray(raw))
        return refuse("The saved comparison could not be read.");
      const archive = raw as WorkerReaderCheckpointRecord;
      const keys = [
        "workerReaderCheckpointVersion",
        "placementKey",
        "sourceDigest",
        "instanceId",
        "runId",
        "tape",
      ];
      if (
        Object.keys(archive).length !== keys.length ||
        keys.some((key) => !Object.hasOwn(archive, key)) ||
        (archive.workerReaderCheckpointVersion !== 1 && archive.workerReaderCheckpointVersion !== 2)
      )
        return refuse("The saved comparison uses an unsupported reader record.");
      if (archive.placementKey !== placementKey)
        return refuse(
          "The saved comparison belongs to a different passage or laboratory placement.",
        );
      if (
        !/^source:sha256:[a-f0-9]{64}$/.test(identity.sourceDigest ?? "") ||
        archive.sourceDigest !== identity.sourceDigest ||
        reference.modelIdentity !== identity.sourceDigest
      )
        return refuse("The laboratory source has changed since this comparison was saved.");
      if (
        archive.instanceId !== reference.instanceId ||
        archive.runId !== reference.runId ||
        reference.experimentId !== identity.experimentId ||
        tape.environment.experimentId !== identity.experimentId
      )
        return refuse("The saved comparison does not match this reader's laboratory reference.");
      const compact = archive.workerReaderCheckpointVersion === 2;
      if (compact && typeof archive.tape !== "string")
        return refuse("The saved comparison does not contain a compact scientific tape.");
      const saved = validateTapeV2(compact ? JSON.parse(archive.tape as string) : archive.tape);
      const canonical = compact
        ? workerReaderTapeJson(saved)
        : checkpointJson(saved, MAX_READER_CHECKPOINT_BYTES);
      const original = compact
        ? archive.tape
        : checkpointJson(archive.tape, MAX_READER_CHECKPOINT_BYTES);
      if (canonical !== original)
        return refuse("The saved comparison has unsupported fields or representations.");
      if (
        saved.predictions !== undefined ||
        saved.teachingTapeRef !== undefined ||
        saved.events.length !== 0 ||
        saved.acceptedCheckpoint.acceptedActionIndex !== 0 ||
        !/^host:sha256:[a-f0-9]{64}$/.test(saved.acceptedCheckpoint.digest)
      )
        return refuse(
          "This reader record needs a complete scientific comparison, without private predictions or an incomplete control history.",
        );
      if (
        saved.experimentId !== identity.experimentId ||
        saved.mode !== tape.environment.mode ||
        saved.modelIdentity.artifactDigest !== identity.sourceDigest?.replace(/^source:/, "host:")
      )
        return refuse(
          "The saved comparison belongs to a different laboratory model, mode, or source.",
        );
      const settings = settingsFromTape(saved.initialConditions, tape.defaults);
      const checked = tape.validate(settings);
      if (checked.kind !== "accepted")
        return refuse("The laboratory no longer accepts the saved comparison's settings.");
      const parameters =
        checked.data && typeof checked.data === "object"
          ? (checked.data as Record<string, unknown>)
          : settings;
      if (checkpointJson(parameters) !== checkpointJson(settings))
        return refuse("The saved comparison does not contain its complete original settings.");
      const compatibility = checkTapeCompatibility(saved, environmentForSettings(tape, parameters));
      if (!compatibility.compatible) return refuse(compatibility.notice);
      if (!tape.capture || !tape.scientificReplay)
        return refuse("This laboratory cannot verify a saved scientific comparison.");
      const invalid = tape.scientificReplay.validate(saved, [parameters]);
      if (invalid) return refuse(invalid);
      if (reference.checkpointDigest !== workerReaderCheckpointDigest(archive))
        return refuse("The saved comparison's record does not match its checksum.");
      return { kind: "checkpoint", tape: saved };
    } catch {
      return refuse("The saved comparison is malformed, incompatible, or too large to recover.");
    }
  };
  const binding: WorkerReaderCheckpointBinding = {
    kind: "worker",
    tape,
    inspect,
    async capture(session, identity, placementKey) {
      const accepted = session.getSnapshot().accepted;
      if (
        !accepted ||
        !current(session, accepted) ||
        accepted.experimentId !== identity.experimentId ||
        !tape.capture ||
        !tape.scientificReplay ||
        !("acceptedPublication" in session) ||
        typeof session.acceptedPublication !== "function"
      )
        return null;
      try {
        const captured = await tape.capture(session as WorkerTapeSession, accepted);
        if (captured.kind !== "captured" || !current(session, accepted)) return null;
        if (
          checkpointJson(captured.tape.initialConditions) !==
          checkpointJson(tapeStateOf(accepted.parameters))
        )
          return null;
        const metadata = {
          placementKey,
          sourceDigest: identity.sourceDigest ?? "",
          instanceId: accepted.instanceId,
          runId: accepted.runId,
        };
        const archive: WorkerReaderCheckpointRecord = captured.tape.acceptedCheckpoint
          .scientificState
          ? {
              ...metadata,
              workerReaderCheckpointVersion: 2,
              tape: workerReaderTapeJson(captured.tape),
            }
          : { ...metadata, workerReaderCheckpointVersion: 1, tape: captured.tape };
        const reference: LabReference = {
          experimentId: identity.experimentId,
          instanceId: accepted.instanceId,
          runId: accepted.runId,
          modelIdentity: identity.sourceDigest ?? "",
          compactTape: checkpointJson(archive, MAX_READER_CHECKPOINT_BYTES),
          checkpointDigest: workerReaderCheckpointDigest(archive),
        };
        return inspect(reference, identity, placementKey).kind === "checkpoint"
          ? { compactTape: reference.compactTape, checkpointDigest: reference.checkpointDigest }
          : null;
      } catch {
        return null;
      }
    },
  };
  bindings.set(tape, Object.freeze(binding));
  return binding;
}
