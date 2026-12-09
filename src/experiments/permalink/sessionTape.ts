/**
 * A laboratory's ?tape= binding: the tape it shares and the replay that restores it, for any
 * laboratory whose session applies settings on the host, synchronously (am-inst-permalink-tape-s677).
 *
 * LQ-08 was the first laboratory to read a tape (ee4de75c); this is its shape, made general. A
 * restore replays the tape through the laboratory's own session, so the validator, owner and store
 * that accept a setting by hand are the ones that restore it.
 */
import type { U64String } from "../identity/u64.ts";
import { ExperimentRuntimeError } from "../refusal.ts";
import { computeTapeDigest, quantizeFloat } from "../tape/controlTape.ts";
import { prepareTapeReplay } from "./prepareReplay.ts";
import { isScientificCheckpoint } from "./recordedExperiments.ts";
import { type ReplayOptions, type ReplayRunner, replayTape } from "./replay.ts";
import type {
  ExperimentEnvironment,
  TapeAcceptedCheckpoint,
  TapeControlEvent,
  TapeReplayResult,
  TapeV2,
} from "./types.ts";
import { sameWalkthroughSettings } from "./walkthroughActions.ts";

type ApplyOutcome = Readonly<{ kind: string; data?: unknown }>;

/** What a laboratory session must offer to be replayed. */
export type TapeSession = Readonly<{
  apply(input: unknown): ApplyOutcome;
  /** Begin a fresh accepted run in this same owner, including when all settings are unchanged. */
  startNewRun?(input: unknown): ApplyOutcome;
  getSnapshot(): Readonly<{
    pending?: boolean | undefined;
    status?: string | undefined;
    requested?: Readonly<{ runId: string; actionIndex: number }> | null | undefined;
    accepted: Readonly<{
      revisions: Readonly<{ input: number }>;
      runId?: string | undefined;
      snapshotVersion?: number | undefined;
      actionIndex?: number | undefined;
      final?: boolean | undefined;
      parameters?: object | undefined;
    }> | null;
  }>;
  acceptedParameters(): object;
}>;

export type LabTapeBinding = Readonly<{
  environment: ExperimentEnvironment;
  /** The laboratory's defaults: the shape a tape's settings are read against. */
  defaults: Readonly<Record<string, unknown>>;
  /** The laboratory's own parameter validator. */
  validate(input: unknown): ApplyOutcome;
  /** Derive selected constants from validated settings, never from a shared tape's header. */
  constantSetIdForSettings?(settings: Readonly<Record<string, unknown>>): string;
  /** A fresh session with the defaults, used to compute the checkpoint a reader will reach. */
  createSession(instanceId: string): TapeSession;
}>;

type TapeState = Record<string, number | string>;

/** A refusal's sentence, if the outcome carries one. */
export function requirementsOf(outcome: ApplyOutcome): string {
  const refusal = (outcome as { refusal?: { details?: { requirements?: unknown } } }).refusal;
  const requirements = refusal?.details?.requirements;
  return typeof requirements === "string" ? requirements : "";
}

function validatedSettings(
  binding: LabTapeBinding,
  settings: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const checked = binding.validate(settings);
  if (checked.kind !== "accepted")
    throw new ExperimentRuntimeError(
      "parameters-rejected",
      requirementsOf(checked) || "The shared settings could not be applied.",
      binding.environment.experimentId,
    );
  return checked.data && typeof checked.data === "object" && !Array.isArray(checked.data)
    ? (checked.data as Readonly<Record<string, unknown>>)
    : settings;
}

function environmentForSettings(binding: LabTapeBinding, settings: object): ExperimentEnvironment {
  return binding.constantSetIdForSettings
    ? {
        ...binding.environment,
        constantSetId: binding.constantSetIdForSettings(
          settings as Readonly<Record<string, unknown>>,
        ),
      }
    : binding.environment;
}

/**
 * Settings as a tape carries them: numbers and strings as they are, booleans as "true" or "false".
 * Null when a setting is none of these, so a laboratory never shares a state it cannot restore.
 */
export function tapeStateOf(params: object): TapeState | null {
  const out: TapeState = {};
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "number" || typeof value === "string") out[key] = value;
    else if (typeof value === "boolean") out[key] = value ? "true" : "false";
    else return null;
  }
  return out;
}

/** A tape's settings read back against the laboratory's defaults: "true"/"false" where it keeps a boolean. */
export function settingsFromTape(
  conditions: Readonly<Record<string, number | string>>,
  defaults: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(conditions)) {
    out[key] =
      typeof defaults[key] === "boolean" && (value === "true" || value === "false")
        ? value === "true"
        : value;
  }
  return out;
}

/**
 * FNV-1a over the sorted settings: numbers quantized to 10⁻⁶, strings by character. It confirms
 * that replay reached the recorded settings; the exact values travel in the initial conditions.
 *
 * The first form, kept only to verify links shared with it (host:fnv1a:). Rounding to an absolute
 * 10⁻⁶ reads every value below 5 × 10⁻⁷ as 0, so it could not tell BM-04's 8 fN force from 12 fN,
 * nor a radius of 0.3 μm from 0.4 μm. New tapes carry tapeStateDigestV2.
 */
export function tapeStateDigest(state: TapeState, actionIndex: number): string {
  let h = (2166136261 ^ actionIndex) >>> 0;
  const mix = (code: number) => {
    h ^= code;
    h = Math.imul(h, 16777619) >>> 0;
  };
  for (const key of Object.keys(state).sort()) {
    for (let i = 0; i < key.length; i++) mix(key.charCodeAt(i));
    const value = state[key];
    if (typeof value === "string") {
      mix(0x22);
      for (let i = 0; i < value.length; i++) mix(value.charCodeAt(i));
    } else if (typeof value === "number") {
      mix(Math.round(quantizeFloat(value) * 1_000_000));
    }
  }
  return `host:fnv1a:${h.toString(16).padStart(8, "0")}`;
}

/**
 * 64-bit FNV-1a over "key=value;" for each sorted setting, a number written to 12 significant digits
 * and a string as it is, then the action index. A femtonewton force and a micrometre radius count as
 * fully as a temperature. Written host: and sixteen hex digits, which the tape schema's digest
 * pattern already admits, and which its length tells apart from LQ-08's eight.
 */
export function tapeStateDigestV2(state: TapeState, actionIndex: number): string {
  const mask = (1n << 64n) - 1n;
  let h = 0xcbf29ce484222325n;
  const mix = (text: string) => {
    for (let i = 0; i < text.length; i++) {
      h ^= BigInt(text.charCodeAt(i));
      h = (h * 0x100000001b3n) & mask;
    }
  };
  for (const key of Object.keys(state).sort()) {
    const value = state[key];
    mix(`${key}=${typeof value === "number" ? value.toPrecision(12) : `"${value}"`};`);
  }
  mix(`@${actionIndex}`);
  return `host:${h.toString(16).padStart(16, "0")}`;
}

/**
 * The three digest forms a live link may carry: v2 (host: and sixteen hex digits), the first form
 * (host:fnv1a:, shared from 4c0c2c7c until v2), and LQ-08's own before the general runner (host: and
 * eight hex digits, computeTapeDigest over its numeric settings).
 */
export type TapeDigestForm = "fnv1a64" | "fnv1a" | "lq08-legacy";

export function digestFormOf(digest: string): TapeDigestForm {
  if (digest.startsWith("host:fnv1a:")) return "fnv1a";
  if (/^host:[0-9a-f]{16}$/.test(digest)) return "fnv1a64";
  return "lq08-legacy";
}

/** A state's digest in the given form, so a replay can be compared with the link it came from. */
export function tapeStateDigestIn(
  form: TapeDigestForm,
  state: TapeState,
  actionIndex: number,
): string {
  if (form === "fnv1a64") return tapeStateDigestV2(state, actionIndex);
  if (form === "fnv1a") return tapeStateDigest(state, actionIndex);
  const numeric: Record<string, number> = {};
  for (const [key, value] of Object.entries(state))
    if (typeof value === "number") numeric[key] = value;
  return computeTapeDigest(numeric, actionIndex, 0).digest;
}

/**
 * Replays a tape through the laboratory's own session. A setting it refuses stops the replay, and
 * refusalSentence() keeps the laboratory's sentence for it, since replayTape's notice carries the
 * raw error.
 */
export function createSessionReplayRunner(
  binding: LabTapeBinding,
  session: TapeSession,
  form: TapeDigestForm = "fnv1a64",
): ReplayRunner & Readonly<{ refusalSentence(): string; hasApplied(): boolean }> {
  let actionIndex = 0;
  let refusal = "";
  let applied = false;
  const current = () => tapeStateOf(session.acceptedParameters()) ?? {};
  const apply = (
    patch: Record<string, unknown>,
    base: object = session.acceptedParameters(),
    newRun = false,
  ) => {
    const settings = { ...base, ...patch };
    const expected = newRun ? validatedSettings(binding, settings) : settings;
    applied = true;
    const outcome = newRun ? session.startNewRun?.(expected) : session.apply(expected);
    if (outcome?.kind !== "accepted") {
      refusal = (outcome && requirementsOf(outcome)) || "The shared settings could not be applied.";
      throw new ExperimentRuntimeError(
        "parameters-rejected",
        refusal,
        binding.environment.experimentId,
      );
    }
    if (newRun) {
      const view = session.getSnapshot();
      if (
        view.pending ||
        view.accepted?.final !== true ||
        !view.accepted.parameters ||
        !sameWalkthroughSettings(view.accepted.parameters, expected) ||
        !sameWalkthroughSettings(session.acceptedParameters(), expected)
      ) {
        refusal = "The new run did not accept the complete recorded settings.";
        throw new ExperimentRuntimeError(
          "new-run-not-accepted",
          refusal,
          binding.environment.experimentId,
        );
      }
    }
  };
  return {
    refusalSentence: () => refusal,
    hasApplied: () => applied,
    get environment() {
      return environmentForSettings(binding, session.acceptedParameters());
    },
    ...(binding.constantSetIdForSettings
      ? {
          environmentForReplay(
            conditions: Readonly<Record<string, number | string>>,
            events: readonly TapeControlEvent[],
          ) {
            let settings = validatedSettings(binding, {
              ...binding.defaults,
              ...settingsFromTape(conditions, binding.defaults),
            });
            for (const event of events) {
              settings = validatedSettings(binding, {
                ...settings,
                ...settingsFromTape({ [event.paramId]: event.value }, binding.defaults),
              });
            }
            return environmentForSettings(binding, settings);
          },
        }
      : {}),
    getAcceptedRunId: () => session.getSnapshot().accepted?.runId ?? null,
    applyInitialConditions(conditions) {
      // Omitted settings mean the laboratory defaults, never this reader's previous experiment.
      apply(settingsFromTape(conditions, binding.defaults), binding.defaults);
      actionIndex = 0;
    },
    ...(session.startNewRun
      ? {
          startNewRun(conditions: Record<string, number | string>) {
            apply(settingsFromTape(conditions, binding.defaults), binding.defaults, true);
            actionIndex = 0;
          },
        }
      : {}),
    applyEvent(event) {
      apply(settingsFromTape({ [event.paramId]: event.value }, binding.defaults));
      actionIndex = event.actionIndex;
    },
    getAcceptedCheckpoint(): TapeAcceptedCheckpoint {
      return {
        acceptedActionIndex: actionIndex,
        acceptedInputRevision: session.getSnapshot().accepted?.revisions.input ?? 0,
        digest: tapeStateDigestIn(form, current(), actionIndex),
      };
    },
    getCurrentState() {
      return current();
    },
  };
}

/**
 * The tape for a set of accepted settings, with the checkpoint a fresh laboratory reaches by
 * replaying it. Null when a setting cannot travel in a tape, or the laboratory refuses it.
 */
export function tapeForSettings(binding: LabTapeBinding, params: object): TapeV2 | null {
  const state = tapeStateOf(params);
  if (!state) return null;
  const runner = createSessionReplayRunner(
    binding,
    binding.createSession(`${binding.environment.experimentId}-tape-checkpoint`),
  );
  let env: ExperimentEnvironment;
  try {
    runner.applyInitialConditions(state);
    env = runner.environment;
  } catch {
    return null;
  }
  const tape: TapeV2 = {
    tapeVersion: 2,
    experimentId: env.experimentId,
    mode: env.mode,
    modelIdentity: {
      modelId: env.modelId,
      modelVersion: env.modelVersion,
      ...(env.artifactDigest === undefined ? {} : { artifactDigest: env.artifactDigest }),
      ...(env.evaluatorSourceHash === undefined
        ? {}
        : { evaluatorSourceHash: env.evaluatorSourceHash }),
    },
    constantSetId: env.constantSetId,
    seed: "0" as U64String,
    streamVersion: env.streamVersion,
    allocationId: env.allocationId,
    initialConditions: state,
    events: [],
    acceptedCheckpoint: runner.getAcceptedCheckpoint(),
  };
  return Object.freeze(tape);
}

export type LabTapeRestore =
  | Readonly<{ kind: "absent" }>
  | Readonly<{ kind: "restored"; predictions?: TapeV2["predictions"] }>
  | Readonly<{
      kind: "not-restored";
      notice: string;
      /** The original identity remains intact; only an explicit action may calculate a new run. */
      newRun?: TapeNewRunRequest;
    }>;

export type TapeNewRunRequest = Readonly<{
  tape: TapeV2;
  resolve?: ReplayRunner["resolveTeachingTape"];
}>;

/**
 * Verify on a fresh session, then apply the exact verified controls to the live one. Expected
 * failures leave its accepted snapshot, revisions and run identity untouched; restoring the old
 * parameters AFTER a failed replay is not equivalent to never disturbing that run.
 */
export function replayTapeOnSession(
  binding: LabTapeBinding,
  session: TapeSession,
  tape: TapeV2,
  options?: ReplayOptions,
  resolve?: ReplayRunner["resolveTeachingTape"],
): TapeReplayResult & Readonly<{ predictions?: TapeV2["predictions"] }> {
  let trial: ReturnType<typeof createSessionReplayRunner>;
  const form = digestFormOf(tape.acceptedCheckpoint.digest);
  try {
    trial = createSessionReplayRunner(
      binding,
      binding.createSession(`${binding.environment.experimentId}-replay-preflight`),
      form,
    );
  } catch (err: unknown) {
    return {
      kind: "invalid",
      reason: "replay-preparation-failed",
      notice: `The replay could not be checked without changing your experiment: ${String(err)}`,
    };
  }
  if (resolve) trial.resolveTeachingTape = resolve;
  const prepared = prepareTapeReplay(tape, trial, options);
  if (prepared.kind !== "prepared") {
    const sentence = trial.refusalSentence();
    return prepared.kind === "invalid" && sentence
      ? { ...prepared, notice: `This shared state could not be restored. ${sentence}` }
      : prepared;
  }
  const before = { ...session.acceptedParameters() };
  const runner = createSessionReplayRunner(binding, session, form);
  const result = replayTape(prepared.tape, runner, { forceNewRun: prepared.isNewRun });
  if (result.kind === "success") {
    const predictions = result.isNewRun ? undefined : prepared.tape.predictions;
    return predictions?.length ? { ...result, predictions } : result;
  }
  if (!runner.hasApplied()) return result;
  // A live-session failure after a successful rehearsal is unexpected. Keep the failure visible,
  // and attempt to recover the previous settings rather than leaving a half-applied walkthrough.
  try {
    const recovered = session.apply(before);
    if (recovered.kind !== "accepted") {
      return {
        kind: "invalid",
        reason: "replay-recovery-failed",
        notice: `${result.notice} The previous settings could not be recovered. ${requirementsOf(recovered)}`,
      };
    }
  } catch (err: unknown) {
    return {
      kind: "invalid",
      reason: "replay-recovery-failed",
      notice: `${result.notice} The previous settings could not be recovered: ${String(err)}`,
    };
  }
  const sentence = runner.refusalSentence();
  return result.kind === "invalid" && sentence
    ? { ...result, notice: `This shared state could not be restored. ${sentence}` }
    : result;
}

/** A current-model calculation must create and accept a new run in the existing live owner. */
export function calculateNewRun(
  binding: LabTapeBinding,
  session: TapeSession,
  parameters: object,
):
  | Readonly<{ kind: "calculated"; runId: string }>
  | Readonly<{ kind: "not-restored"; notice: string }> {
  if (!session.startNewRun)
    return {
      kind: "not-restored",
      notice: "This laboratory cannot begin an explicitly new identified run.",
    };
  const tape = tapeForSettings(binding, parameters);
  if (!tape)
    return {
      kind: "not-restored",
      notice:
        requirementsOf(binding.validate(parameters)) ||
        "This laboratory does not accept the recorded settings.",
    };
  const result = replayTapeOnSession(binding, session, tape, { forceNewRun: true });
  if (result.kind === "success" && result.isNewRun && result.runId)
    return { kind: "calculated", runId: result.runId };
  return {
    kind: "not-restored",
    notice:
      result.kind === "success"
        ? "The laboratory did not accept a new identified run."
        : result.notice,
  };
}

/** Calculate a refused shared checkpoint under today's model without verifying its old result. */
export function calculateTapeAsNewRun(
  binding: LabTapeBinding,
  session: TapeSession,
  request: TapeNewRunRequest,
): ReturnType<typeof calculateNewRun> {
  const result = replayTapeOnSession(
    binding,
    session,
    request.tape,
    { forceNewRun: true, stopAtCheckpoint: true },
    request.resolve,
  );
  if (result.kind === "success" && result.isNewRun && result.runId)
    return { kind: "calculated", runId: result.runId };
  return {
    kind: "not-restored",
    notice:
      result.kind === "success"
        ? "The laboratory did not accept a new identified run."
        : result.notice,
  };
}

/** Restore a decoded tape; a resolver is required only when it references an authored walkthrough. */
export function restoreTape(
  binding: LabTapeBinding,
  session: TapeSession,
  tape: TapeV2,
  resolve?: ReplayRunner["resolveTeachingTape"],
): LabTapeRestore {
  if (tape.experimentId !== binding.environment.experimentId) {
    return {
      kind: "not-restored",
      notice: `This shared state could not be restored: it was recorded in another laboratory, ${tape.experimentId}.`,
    };
  }
  const replayed = replayTapeOnSession(binding, session, tape, undefined, resolve);
  if (replayed.kind === "success")
    return {
      kind: "restored",
      ...(replayed.predictions?.length ? { predictions: replayed.predictions } : {}),
    };
  return {
    kind: "not-restored",
    notice: replayed.kind === "refusal" ? `${replayed.notice} ${replayed.repair}` : replayed.notice,
    ...(replayed.kind === "refusal" ? { newRun: { tape, ...(resolve ? { resolve } : {}) } } : {}),
  };
}

/** Copy semantic identities, including observer changes and an unchanged-settings new run. */
export function tapeSessionState(session: TapeSession) {
  const view = session.getSnapshot();
  return {
    identity: {
      hasAccepted: view.accepted !== null,
      runId: view.accepted?.runId,
      snapshotVersion: view.accepted?.snapshotVersion,
      actionIndex: view.accepted?.actionIndex,
      requestedRunId: view.requested?.runId,
      requestedActionIndex: view.requested?.actionIndex,
      status: view.status,
      pending: view.pending === true,
    },
    revisions: { ...view.accepted?.revisions },
    parameters: { ...session.acceptedParameters() },
  };
}

export function sameTapeSessionState(
  left: ReturnType<typeof tapeSessionState>,
  right: ReturnType<typeof tapeSessionState>,
): boolean {
  return (
    sameWalkthroughSettings(left.identity, right.identity) &&
    sameWalkthroughSettings(left.revisions, right.revisions) &&
    sameWalkthroughSettings(left.parameters, right.parameters)
  );
}

/** A refused draft can change execution status while the verified accepted state remains. */
export function sameAcceptedTapeState(
  left: ReturnType<typeof tapeSessionState>,
  right: ReturnType<typeof tapeSessionState>,
): boolean {
  return (
    left.identity.hasAccepted === right.identity.hasAccepted &&
    left.identity.runId === right.identity.runId &&
    left.identity.snapshotVersion === right.identity.snapshotVersion &&
    left.identity.actionIndex === right.identity.actionIndex &&
    sameWalkthroughSettings(left.revisions, right.revisions) &&
    sameWalkthroughSettings(left.parameters, right.parameters)
  );
}

export type LabTapeUrlRestore =
  | Exclude<LabTapeRestore, { kind: "restored" }>
  | (Extract<LabTapeRestore, { kind: "restored" }> &
      Readonly<{ tape: TapeV2; state: ReturnType<typeof tapeSessionState> }>);

/**
 * Reads ?tape= from the page's address and restores it; "absent" when there is none.
 * A successful restore retains the validated record and the owner state it actually reached.
 * Cancellation and newer laboratory actions both retire an unfinished asynchronous restore.
 */
export async function restoreTapeFromUrl(
  binding: LabTapeBinding,
  session: TapeSession,
  href: string,
  signal?: AbortSignal,
): Promise<LabTapeUrlRestore> {
  // A URL, not the string: a bare string with no "?" is read as a tape itself (extractTapeParam),
  // so every ordinary page load would report a link it could not restore.
  let address: URL;
  try {
    address = new URL(href);
  } catch {
    return { kind: "absent" };
  }
  if (!address.searchParams.has("tape")) return { kind: "absent" };
  const canceled: LabTapeUrlRestore = {
    kind: "not-restored",
    notice: "The shared state restore was canceled. Your experiment is unchanged.",
  };
  if (signal?.aborted) return canceled;
  // Adapters may return fresh snapshot objects; compare their copied semantic identities.
  const initial = tapeSessionState(session);
  const interrupted = (): LabTapeUrlRestore | null => {
    if (signal?.aborted) return canceled;
    const current = tapeSessionState(session);
    if (current.identity.pending || !sameTapeSessionState(initial, current))
      return {
        kind: "not-restored",
        notice:
          "The shared state was not applied because the laboratory has changed or is still calculating. Your current experiment is unchanged.",
      };
    return null;
  };
  let stopped = interrupted();
  if (stopped) return stopped;
  // Ordinary laboratory visits need neither the codec nor the authored catalogue.
  let restoring = false;
  try {
    const { decodeTapePermalinkInBrowser } = await import("./browserCodec.ts");
    stopped = interrupted();
    if (stopped) return stopped;
    const decoded = await decodeTapePermalinkInBrowser(address);
    stopped = interrupted();
    if (stopped) return stopped;
    if (decoded.kind === "absent") return { kind: "absent" };
    if (decoded.kind === "invalid") return { kind: "not-restored", notice: decoded.notice };
    let resolve: ReplayRunner["resolveTeachingTape"];
    if (decoded.tape.teachingTapeRef) {
      const catalogue = await import("./teachingTapeCatalogue.ts");
      stopped = interrupted();
      if (stopped) return stopped;
      resolve = catalogue.resolveTeachingTape;
    }
    if (isScientificCheckpoint(decoded.tape.acceptedCheckpoint)) {
      const { restoreSynchronousScientificTape } = await import("./synchronousScientificTape.ts");
      stopped = interrupted();
      if (stopped) return stopped;
      restoring = true;
      const result = await restoreSynchronousScientificTape(binding, session, decoded.tape, {
        signal,
      });
      return result.kind === "restored" ? { ...result, tape: decoded.tape } : result;
    }
    // Preserve the state reached here before a newer action can supersede this replay.
    restoring = true;
    const restored = restoreTape(binding, session, decoded.tape, resolve);
    return restored.kind === "restored"
      ? { ...restored, tape: decoded.tape, state: tapeSessionState(session) }
      : restored;
  } catch (err: unknown) {
    if (signal?.aborted) return canceled;
    stopped = restoring ? null : interrupted();
    if (stopped) return stopped;
    return {
      kind: "not-restored",
      notice: `The shared state could not be loaded: ${String(err)}`,
    };
  }
}
