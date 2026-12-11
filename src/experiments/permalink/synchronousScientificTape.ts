import { type DigestValue, encodeFields, scientificDigest } from "../digest/scientificDigest.ts";
import type { AcceptedSnapshot, ExperimentView, PublishedResult } from "../store/instanceStore.ts";
import type { CheckpointReadoutOwner } from "./checkpointReadings.ts";
import { MAX_DECOMPRESSED_TAPE_BYTES } from "./codecCore.ts";
import { checkTapeCompatibility } from "./compatibility.ts";
import { draftTapeForSettings, environmentForSettings } from "./draftTape.ts";
import { validateTapeV2 } from "./schema.ts";
import {
  type LabTapeBinding,
  type LabTapeRestore,
  sameAcceptedTapeState,
  sameTapeSessionState,
  settingsFromTape,
  type TapeSession,
  tapeSessionState,
  tapeStateOf,
} from "./sessionTape.ts";
import type { TapeV2 } from "./types.ts";
import { sameWalkthroughSettings } from "./walkthroughActions.ts";

export type SynchronousScientificSession = TapeSession & CheckpointReadoutOwner["session"];
export type SynchronousScientificCapture =
  | Readonly<{ kind: "captured"; tape: TapeV2 }>
  | Readonly<{ kind: "unavailable"; notice: string }>;
export type SynchronousScientificRestore =
  | Exclude<LabTapeRestore, { kind: "restored" }>
  | (Extract<LabTapeRestore, { kind: "restored" }> &
      Readonly<{ state: ReturnType<typeof tapeSessionState> }>);

const unavailable = (notice: string): SynchronousScientificCapture => ({
  kind: "unavailable",
  notice,
});
const refused = (notice: string): SynchronousScientificRestore => ({
  kind: "not-restored",
  notice,
});

/** A validator may recognize optional controls (such as the selected constants), but cannot
 * supply a missing setting, normalize a value, or discard a setting in a scientific recording. */
function exactSettings(binding: LabTapeBinding, parameters: object) {
  if (Object.keys(binding.defaults).some((key) => !Object.hasOwn(parameters, key))) return null;
  const wire = tapeStateOf(parameters);
  if (!wire) return null;
  // JSON turns -0 into +0. Its accepted sign bit is part of the scientific calculation.
  if (
    Object.values(wire).some(
      (v) => typeof v === "number" && (!Number.isFinite(v) || Object.is(v, -0)),
    )
  )
    return null;
  const decoded = settingsFromTape(wire, binding.defaults);
  if (!sameWalkthroughSettings(parameters, decoded)) return null;
  const checked = binding.validate(decoded);
  if (checked.kind !== "accepted") return null;
  if (
    checked.data !== undefined &&
    (!checked.data ||
      typeof checked.data !== "object" ||
      !sameWalkthroughSettings(checked.data, decoded))
  )
    return null;
  return decoded;
}

function canRecord(binding: LabTapeBinding): boolean {
  const env = binding.environment;
  return (
    Boolean(env.artifactDigest || env.evaluatorSourceHash) &&
    env.streamVersion === "deterministic" &&
    env.allocationId === "deterministic"
  );
}

function publication(
  binding: LabTapeBinding,
  session: SynchronousScientificSession,
  allowRefused = false,
): AcceptedSnapshot | null {
  // Legacy recording adapters expose a narrower view. Require the full current owner identity.
  const view = session.getSnapshot() as ExperimentView;
  const a = view.accepted;
  const r = view.requested;
  if (
    (view.status !== "accepted" && !(allowRefused && view.status === "refused")) ||
    view.pending ||
    !a?.final ||
    !r ||
    a.experimentId !== binding.environment.experimentId ||
    r.experimentId !== a.experimentId ||
    !a.instanceId ||
    r.instanceId !== a.instanceId ||
    !a.runId ||
    r.runId !== a.runId ||
    a.parentRunId !== r.parentRunId ||
    !Number.isSafeInteger(a.actionIndex) ||
    a.actionIndex < 0 ||
    a.actionIndex !== r.actionIndex ||
    !Number.isSafeInteger(a.snapshotVersion) ||
    !a.revisions ||
    !r.revisions ||
    ![
      a.revisions.input,
      a.revisions.observer,
      a.revisions.measurement,
      a.revisions.estimator,
    ].every((revision) => Number.isSafeInteger(revision) && revision >= 0) ||
    !sameWalkthroughSettings(a.revisions, r.revisions) ||
    !a.parameters ||
    !r.parameters ||
    !sameWalkthroughSettings(a.parameters, r.parameters) ||
    !sameWalkthroughSettings(a.parameters, session.acceptedParameters()) ||
    !Number.isSafeInteger(a.stepIndex) ||
    a.stepIndex < 0 ||
    !Number.isFinite(a.simulationTime) ||
    a.simulationTime < 0 ||
    !Array.isArray(a.outputs) ||
    !a.outputs.length ||
    new Set(a.outputs.map((row) => row.quantityId)).size !== a.outputs.length
  )
    return null;
  return a;
}

/** Mark records as well as booleans so a nested scientific record cannot imitate a boolean. */
function digestValue(value: unknown): DigestValue | null {
  if (typeof value === "number" || typeof value === "string") return value;
  if (typeof value === "boolean") return { boolean: value ? 1 : 0 };
  if (value === null) return { null: "null" };
  if (value instanceof Float64Array) return value;
  if (Array.isArray(value)) {
    const elements: DigestValue[] = [];
    for (const item of value) {
      const encoded = digestValue(item);
      if (encoded === null) return null;
      elements.push(encoded);
    }
    return elements;
  }
  if (typeof value !== "object") return null;
  const record: Record<string, DigestValue> = Object.create(null);
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined) continue;
    const encoded = digestValue(item);
    if (encoded === null) return null;
    record[key] = encoded;
  }
  return { record };
}

function outputValue(row: PublishedResult): DigestValue | null {
  if (row.status !== "value" || typeof row.value === "number") return digestValue(row);
  const value = row.value.copy();
  if (!(value instanceof Float64Array) || value.length !== row.value.length) return null;
  return digestValue({ ...row, value });
}

function scientificFields(
  binding: LabTapeBinding,
  settings: Readonly<Record<string, unknown>>,
  accepted: AcceptedSnapshot,
) {
  const environment = digestValue(environmentForSettings(binding, settings));
  const parameters = digestValue(settings);
  if (environment === null || parameters === null) return null;
  const outputs: DigestValue[] = [];
  const rows = [...accepted.outputs].sort((a, b) =>
    a.quantityId < b.quantityId ? -1 : a.quantityId > b.quantityId ? 1 : 0,
  );
  for (const row of rows) {
    const value = outputValue(row);
    if (value === null) return null;
    outputs.push(value);
  }
  // Synchronous owners calculate algebraic states. Their step and run counters track local
  // Apply actions. Physical times/intervals live in the actual settings and typed results.
  return { format: "synchronous-scientific-checkpoint-v1", environment, parameters, outputs };
}

export async function captureSynchronousScientificTape(
  binding: LabTapeBinding,
  session: SynchronousScientificSession,
): Promise<SynchronousScientificCapture> {
  try {
    if (!canRecord(binding))
      return unavailable(
        "This laboratory needs an identified deterministic evaluator to record its calculation.",
      );
    const accepted = publication(binding, session, true);
    if (!accepted)
      return unavailable("Finish the current calculation before saving its scientific checkpoint.");
    const before = tapeSessionState(session);
    const settings = exactSettings(binding, accepted.parameters);
    const draft = settings && draftTapeForSettings(binding, settings);
    if (!settings || !draft)
      return unavailable("The accepted calculation needs complete, exactly recordable settings.");
    // Copy/encode the complete immutable accepted outputs before yielding to Web Crypto.
    const fields = scientificFields(binding, settings, accepted);
    if (!fields)
      return unavailable("The accepted result has an incomplete or unsupported scientific output.");
    const { digest } = await scientificDigest(fields);
    if (
      !sameAcceptedTapeState(before, tapeSessionState(session)) ||
      !checkTapeCompatibility(draft, environmentForSettings(binding, settings)).compatible
    )
      return unavailable("The result changed while saving. Save the newly accepted calculation.");
    const tape = validateTapeV2({
      ...draft,
      acceptedCheckpoint: { acceptedActionIndex: 0, acceptedInputRevision: 0, digest },
    });
    return { kind: "captured", tape };
  } catch {
    return unavailable("The scientific checkpoint could not be captured. Calculate and try again.");
  }
}

/** Verify a fresh real owner first. Cancellation, superseding accepted work and mismatches
 * during verification never issue a command on the visible owner. */
export async function restoreSynchronousScientificTape(
  binding: LabTapeBinding,
  session: SynchronousScientificSession,
  input: TapeV2,
  options: Readonly<{
    signal?: AbortSignal | undefined;
    /** Optional host guard for unfinished form work that is not part of the accepted snapshot. */
    isCurrent?: (() => boolean) | undefined;
  }> = {},
): Promise<SynchronousScientificRestore> {
  try {
    const before = tapeSessionState(session);
    const interrupted = () => {
      if (options.signal?.aborted)
        return refused(
          "The scientific checkpoint restore was canceled. Your experiment is unchanged.",
        );
      if (options.isCurrent?.() === false)
        return refused(
          "Your settings changed while the checkpoint was checked. Your current experiment and unfinished edits have been kept.",
        );
      const now = tapeSessionState(session);
      if (now.identity.pending || !sameTapeSessionState(before, now))
        return refused(
          "The laboratory changed while the checkpoint was checked. Your current experiment is unchanged.",
        );
      return null;
    };
    const stopped = interrupted();
    if (stopped) return stopped;
    if (!canRecord(binding))
      return refused("This laboratory cannot verify a deterministic scientific checkpoint.");
    if (new TextEncoder().encode(JSON.stringify(input)).byteLength > MAX_DECOMPRESSED_TAPE_BYTES)
      return refused("This scientific checkpoint exceeds the recording size limit.");
    const tape = validateTapeV2(input);
    if (
      tape.experimentId !== binding.environment.experimentId ||
      tape.mode !== binding.environment.mode
    )
      return refused(
        "This scientific checkpoint belongs to another laboratory or laboratory mode.",
      );
    if (
      tape.seed !== "0" ||
      tape.streamVersion !== "deterministic" ||
      tape.allocationId !== "deterministic" ||
      tape.acceptedCheckpoint.scientificState !== undefined ||
      tape.events.length !== 0 ||
      tape.teachingTapeRef !== undefined ||
      tape.acceptedCheckpoint.acceptedActionIndex !== 0 ||
      tape.acceptedCheckpoint.acceptedInputRevision !== 0 ||
      !/^host:sha256:[a-f0-9]{64}$/.test(tape.acceptedCheckpoint.digest)
    )
      return refused(
        "This recording needs one complete deterministic calculation and its scientific SHA-256 checkpoint.",
      );
    const settings = exactSettings(
      binding,
      settingsFromTape(tape.initialConditions, binding.defaults),
    );
    if (!settings || !sameWalkthroughSettings(tapeStateOf(settings) ?? {}, tape.initialConditions))
      return refused(
        "This scientific checkpoint needs its complete original calculation settings.",
      );
    const compatible = checkTapeCompatibility(tape, environmentForSettings(binding, settings));
    if (!compatible.compatible)
      return {
        kind: "not-restored",
        notice: compatible.notice + " " + compatible.repair,
        newRun: { tape },
      };
    const trial = binding.createSession(binding.environment.experimentId + "-scientific-replay");
    if (trial.apply(settings).kind !== "accepted")
      return refused("The laboratory does not accept the recorded settings.");
    const prepared = publication(binding, trial);
    if (!prepared || !sameWalkthroughSettings(prepared.parameters, settings))
      return refused("The laboratory did not reproduce the complete accepted calculation.");
    const fields = scientificFields(binding, settings, prepared);
    if (!fields)
      return refused(
        "The laboratory did not produce complete scientific outputs for verification.",
      );
    const { digest } = await scientificDigest(fields);
    const superseded = interrupted();
    if (superseded) return superseded;
    if (!checkTapeCompatibility(tape, environmentForSettings(binding, settings)).compatible)
      return refused("The evaluator changed during verification. Your experiment is unchanged.");
    if (digest !== tape.acceptedCheckpoint.digest)
      return {
        kind: "not-restored",
        notice:
          "The laboratory's complete results do not match the recorded scientific checkpoint. Your experiment is unchanged.",
        newRun: { tape },
      };
    // Synchronous publication and comparison share one turn. A differing live result must
    // never be described as a verified recovery, even if isolated preflight succeeded.
    if (session.apply(settings).kind !== "accepted")
      return refused("The verified calculation could not be applied to the visible laboratory.");
    const live = publication(binding, session);
    if (!live || !sameWalkthroughSettings(live.parameters, settings))
      return refused("The visible laboratory did not accept the verified calculation.");
    const expected = encodeFields(fields);
    const liveFields = scientificFields(binding, settings, live);
    if (!liveFields)
      return refused("The visible laboratory produced incomplete scientific outputs.");
    const actual = encodeFields(liveFields);
    if (
      actual.length !== expected.length ||
      !actual.every((byte, index) => byte === expected[index])
    )
      return refused(
        "The visible laboratory produced a different scientific result. This checkpoint was not restored.",
      );
    return {
      kind: "restored",
      state: tapeSessionState(session),
      ...(tape.predictions?.length ? { predictions: tape.predictions } : {}),
    };
  } catch {
    return refused("The scientific checkpoint could not be verified.");
  }
}
