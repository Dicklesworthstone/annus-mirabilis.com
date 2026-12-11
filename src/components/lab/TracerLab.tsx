"use client";
import {
  type FormEvent,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { getKernelListingsForInstrument } from "../../content/kernel/listings.ts";
import { useJourneyRecordingPublisher } from "../../discovery/JourneyRecordingContext.tsx";
import { EquationScope } from "../../equations/EquationScope.tsx";
import { SemanticEquation } from "../../equations/SemanticEquation.tsx";
import type { CompiledEquation } from "../../equations/viewTypes.ts";
import { createBm01BrowserChannel } from "../../experiments/bm01/browser.ts";
import {
  BM01_FIELDS,
  fromTracerDraft,
  type TracerDraft,
  toTracerDraft,
} from "../../experiments/bm01/controls.ts";
import { BM01_CAPTION, type Bm01Parameters } from "../../experiments/bm01/definition.ts";
import { decodeBm01Settings } from "../../experiments/bm01/permalink.ts";
import { createBm01Session, type PreparedBm01Example } from "../../experiments/bm01/session.ts";
import { createBm01TapeBinding, createBm01WalkthroughTarget } from "../../experiments/bm01/tape.ts";
import { ExecutionChrome } from "../../experiments/labels/ExecutionChrome.tsx";
import { modelNoteFromView } from "../../experiments/labels/modelNoteData.ts";
import { labelRootAttributes } from "../../experiments/labels/resultAttributes.ts";
import { useLaboratoryVisibility } from "../../experiments/lifecycle/useLaboratoryVisibility.ts";
import { LabTapeLink, useWorkerTapeLink } from "../../experiments/permalink/LabTapeLink.tsx";
import type { ExecutionStateKind } from "../../experiments/provenance/executionState.ts";
import { FRANKENSIM_BROWNIAN_ENGINE_SENTENCE } from "../../experiments/provenance/pinnedFrankenSim.ts";
import {
  type ApplyFailure,
  applyFailure,
  failureCode,
  failureFromThrown,
} from "../../experiments/results/applyFailure.ts";
import { instrumentRootAttributes } from "../../experiments/store/identityAttributes.ts";
import type { AcceptedSnapshot } from "../../experiments/store/instanceStore.ts";
import { useInstrumentView } from "../../experiments/store/useExperimentSnapshot.ts";
import {
  useWorkerReaderRecovery,
  WorkerReaderRecoveryNotice,
} from "../../experiments/store/useWorkerReaderRecovery.tsx";
import { createWorkerReaderCheckpointBinding } from "../../experiments/store/workerReaderCheckpoint.ts";
import equationPayload from "../../generated/bm01-equations.json";
import { PLAYBACK_MANIFESTS } from "../../generated/playback.ts";
import { PREDICT_PROMPTS } from "../../generated/predict-prompts.ts";
import type { WorkerChannel } from "../../workers/scheduler/hostScheduler.ts";
import { ExperimentSettings } from "./ExperimentSettings.tsx";
import { KEPT_RESULT } from "./keptResult.ts";
import { LabMargin } from "./LabMargin.tsx";
import { PredictGatePanels, usePredictGate, withPredictions } from "./PredictGate.tsx";
import { array, display, identity, result, scalar } from "./presentation.ts";
import { SeedHelp } from "./SeedHelp.tsx";
import { equationsByListing, ShowTheCode } from "./ShowTheCode.tsx";
import { withScripts } from "./subscripts.tsx";
import { TracerPlayback } from "./TracerPlayback.tsx";
import { PLOT_KINDS, TracerHistogram, TracerScaling } from "./TracerPlots.tsx";

const BM01_PROMPTS = PREDICT_PROMPTS["bm-01"] ?? [];
/** The sample moments' engine sentence: host arithmetic over the tracer positions, whichever engine drew them. */
const TRACER_SUMMARY_SENTENCE = "Host calculation, summarizing the tracer positions above.";

function SamplingBand({
  snapshot,
  id,
  factor,
}: {
  snapshot: AcceptedSnapshot;
  id: string;
  factor: number;
}) {
  const band = result(snapshot, id);
  if (band.status === "value") {
    const limits = array(snapshot, id);
    return (
      <>
        {display(limits.at(0), factor)} to {display(limits.at(1), factor)}
      </>
    );
  }
  return (
    <>
      {band.status === "underdetermined"
        ? "Use more than one tracer for a sampling comparison."
        : band.status === "analytic-limit"
          ? "At the starting point, the spread is zero."
          : "No sampling band is available."}
    </>
  );
}
export function TracerLab({
  example,
  instanceId: explicitInstanceId,
  title = "The tracer ensemble",
  equationScope,
  equationScopeLabel,
  session: sharedSession,
  visibilityRegion,
  linked = true,
  journeyRecording = false,
  workerFactory = createBm01BrowserChannel,
}: {
  example: PreparedBm01Example;
  instanceId?: string | undefined;
  title?: string;
  equationScope?: string | undefined;
  equationScopeLabel?: string | undefined;
  /**
   * A session owned by the component that embeds the lab, so that something beside it reads the
   * same accepted snapshot (the Brownian journey's check against the world). Omitted, the lab
   * owns its own, as on /lab/bm-01/. Either way there is one owner per instance.
   */
  session?: ReturnType<typeof createBm01Session> | undefined;
  /** A shared owner's full control region, including controls beside the laboratory. */
  visibilityRegion?: RefObject<HTMLElement | null>;
  /**
   * Whether this laboratory reads shared tape or legacy settings links and offers a tape link.
   * Reader clarifications and the page's optional second ensemble keep an independent setup.
   */
  linked?: boolean;
  /** Publish only the primary journey check's accepted recording for source detours. */
  journeyRecording?: boolean;
  workerFactory?: (() => WorkerChannel) | undefined;
}) {
  const generatedId = useId();
  const id = explicitInstanceId ?? generatedId;
  const [session] = useState(
    () =>
      sharedSession ??
      createBm01Session(explicitInstanceId ?? `bm01-${id}`, example, workerFactory),
  );
  const serverAccepted = session.getServerSnapshot().accepted;
  if (!serverAccepted) {
    throw new Error("Missing accepted tracer snapshot");
  }
  const view = useInstrumentView(session),
    snapshot = view.accepted ?? serverAccepted,
    p = snapshot.parameters as Bm01Parameters;
  const [draft, setDraftState] = useState(() => toTracerDraft(session.acceptedParameters())),
    [ready, setReady] = useState(false),
    [dirty, setDirty] = useState(false),
    [failure, setFailure] = useState<ApplyFailure | null>(null),
    [note, setNote] = useState(""),
    [zoom, setZoom] = useState(1);
  const laboratoryRegion = useLaboratoryVisibility(session, visibilityRegion);
  const draftRevision = useRef(0);
  const walkthroughDraftRevision = useRef(0);
  const setDraft = useCallback((next: TracerDraft) => {
    draftRevision.current++;
    setDraftState(next);
  }, []);
  const acceptedDraft = useRef(toTracerDraft(p));
  useEffect(() => {
    if (!sharedSession || view.pending) return;
    const previous = acceptedDraft.current;
    const next = toTracerDraft(p);
    acceptedDraft.current = next;
    // Another view can apply this owner. Follow it only while the form still represents the
    // previous accepted settings; never replace a newer draft or a submitted pending setup.
    setDraftState((current) =>
      (Object.keys(previous) as (keyof TracerDraft)[]).every(
        (key) => current[key] === previous[key],
      )
        ? next
        : current,
    );
  }, [p, sharedSession, view.pending]);
  const workerTape = useMemo(
    () => createBm01TapeBinding(example, workerFactory),
    [example, workerFactory],
  );
  const readerCheckpoint = useMemo(
    () => createWorkerReaderCheckpointBinding(workerTape),
    [workerTape],
  );
  const workerWalkthrough = useMemo(
    () =>
      createBm01WalkthroughTarget(
        workerTape,
        session,
        (parameters) => {
          if (draftRevision.current !== walkthroughDraftRevision.current) {
            setNote(
              "The checkpoint result is ready. Your newer entries are still in the form; apply them when ready.",
            );
            return;
          }
          setDraftState(toTracerDraft(parameters));
          setDirty(false);
          setFailure(null);
          setNote("");
        },
        () => {
          walkthroughDraftRevision.current = draftRevision.current;
        },
      ),
    [workerTape, session],
  );
  const readerRecovery = useWorkerReaderRecovery(
    {
      experimentId: "bm-01",
      instanceId: explicitInstanceId ?? `bm01-${id}`,
      sourceDigest: example.sourceDigest,
    },
    readerCheckpoint,
    session,
    workerWalkthrough,
  );
  // Ordinary settings links fill the form; recorded calculations wait for explicit restoration.
  const tapeLink = useWorkerTapeLink(
    workerTape,
    session,
    p,
    linked,
    (settings) => {
      setDraft(toTracerDraft(settings as unknown as Bm01Parameters));
      setDirty(true);
    },
    workerWalkthrough,
    draftRevision,
  );
  useJourneyRecordingPublisher("bm-01", tapeLink, journeyRecording && failure === null);
  // The tracer paths and the controls come first; the spread the prompts ask about waits.
  const gate = usePredictGate("bm-01", BM01_PROMPTS);
  useEffect(() => {
    setReady(true);
    if (linked) {
      const shared = decodeBm01Settings(window.location.search);
      if (shared.kind === "settings") {
        setDraft(toTracerDraft(shared.parameters));
        setDirty(true);
        setNote(
          "Shared settings are loaded as a draft. The worked example remains displayed until you apply them.",
        );
      } else if (shared.kind === "invalid") setNote(shared.message);
    }
    return () => session.disconnect();
  }, [linked, session, setDraft]);
  function apply(settings: Bm01Parameters) {
    const r = session.apply(settings);
    // THE REFUSAL IS KEPT, NOT FLATTENED (am-ig23). This read the requirements string or the message and
    // handed a sentence to setError, which threw away the refusal's CODE, its RANKED REPAIRS and the
    // staleness marking - three of the four things AGENTS.md's refusal contract asks for. The sentence
    // was right and a reader saw it; nothing else survived, and no gate could find the code on the page.
    const failed = applyFailure(r);
    if (failed) {
      setFailure(failed);
      return;
    }
    setDraft(toTracerDraft(settings));
    setDirty(false);
    setFailure(null);
    setNote("");
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      apply(fromTracerDraft(draft));
    } catch (e) {
      setFailure(failureFromThrown(e, "Check the settings."));
    }
  }
  function newTrial() {
    try {
      const words = crypto.getRandomValues(new Uint32Array(2));
      const w0 = words[0];
      const w1 = words[1];
      if (w0 !== undefined && w1 !== undefined) {
        apply({ ...p, seed: ((BigInt(w0) << 32n) | BigInt(w1)).toString() });
      }
    } catch (e) {
      setFailure(
        failureFromThrown(
          e,
          "A new random seed is unavailable on this device. Enter a different seed explicitly.",
        ),
      );
    }
  }
  const checkpointNotice =
    view.status === "unavailable" ? view.outcome?.details?.checkpointNotice : null;
  const announcement = view.pending
    ? "Recording or remeasuring the requested trial. The accepted result stays on screen until it is done."
    : view.status === "refused"
      ? `${view.refusal?.message ?? "Trial refused."} The accepted trial is unchanged.`
      : view.status === "unavailable"
        ? `${view.outcome?.message ?? "Calculation unavailable."} The accepted example remains readable.`
        : view.status === "paused"
          ? "Calculation stopped. The accepted trial is unchanged."
          : `Accepted synthetic trial: ${p.M} tracers, ${display(p.interval)} ${p.interval === 1 ? "second" : "seconds"}, coordinate mean ${display(scalar(snapshot, "sampleMean"), 1e6)} micrometres and coordinate RMS ${display(scalar(snapshot, "sampleRms"), 1e6)} micrometres.`;
  const edges = array(snapshot, "histogramEdges"),
    counts = array(snapshot, "histogramCounts");
  const isStatic = snapshot === session.getServerSnapshot().accepted;
  const primaryOwner = (
    snapshot.outputs as readonly { quantityId: string; ownerId: string }[] | undefined
  )?.find((o) => o.quantityId === "tracerPositions")?.ownerId;
  const isFrankenSim = primaryOwner === "fs-wasm.brownian_frames";
  const executionKind: ExecutionStateKind = isStatic
    ? "static-example"
    : view.status === "unavailable"
      ? "unavailable"
      : isFrankenSim
        ? "frankensim-accepted"
        : "host-accepted";
  const constantSetId = p.constantSetId;
  const constantSetLabel =
    constantSetId === "einstein-1905-brownian-printed"
      ? "Einstein 1905 (Annalen der Physik)"
      : "modern SI 2019";

  const execution = {
    label: isStatic ? ("static" as const) : ("host" as const),
    text: isStatic
      ? "Static worked example"
      : isFrankenSim
        ? "Ideal model, computed with FrankenSim"
        : "Ideal model, host calculation",
    sourceDigest: example.sourceDigest,
    owners: [
      ...new Set(
        (snapshot.outputs as readonly { ownerId: string }[] | undefined)?.map((o) => o.ownerId) ??
          [],
      ),
    ],
  };
  const editQuantity = (quantityId: string) => {
    const name = (
      {
        temperature: "T",
        viscosity: "eta",
        particleRadius: "a",
        observationInterval: "interval",
      } as Record<string, string>
    )[quantityId];
    if (name) document.getElementById(`${id}-${name}`)?.focus();
  };
  return (
    <EquationScope
      slots={[{ slot: "primary", experimentId: "bm-01", view, execution }]}
      editQuantity={editQuantity}
      scope={equationScope}
      scopeLabel={equationScopeLabel}
      lessonTitles={equationPayload.foundationTitles}
    >
      <section
        ref={laboratoryRegion}
        className="laboratory"
        aria-labelledby={`${id}-title`}
        data-instrument-id="bm-01"
        data-paper="brownian-motion"
        {...identity(snapshot)}
        data-input-revision={view.requested?.revisions.input ?? snapshot.revisions.input}
        data-accepted-input-revision={snapshot.revisions.input}
        data-pending={String(view.pending)}
        {...instrumentRootAttributes(view)}
        {...labelRootAttributes(executionKind, view, "tracerPositions")}
        data-recording-draws={scalar(snapshot, "recordingDraws")}
        data-recording-reused={scalar(snapshot, "reusedRecording")}
      >
        <header className="lab-heading">
          <div>
            <p className="eyebrow">A reproducible trial</p>
            <h2 id={`${id}-title`}>{title}</h2>
          </div>
        </header>
        <noscript>
          <p className="notice">
            JavaScript is off. The traces, histogram, tables and explanations below are a seeded
            worked example computed when this edition was built. Changing the settings requires
            JavaScript.
          </p>
        </noscript>
        <p>
          Compare the movement of individual tracers with the statistics of the whole ensemble.
          Changing when or how you observe the trial does not generate different paths.
        </p>
        <WorkerReaderRecoveryNotice recovery={readerRecovery} />
        <div className="lab-columns">
          <div>
            <PredictGatePanels gate={gate} />
            <div className="actions">
              <button
                type="button"
                className="secondary"
                disabled={!ready || p.H < 1}
                onClick={() => apply({ ...p, interval: 1 })}
              >
                Observe at 1 second
              </button>
              <button
                type="button"
                className="secondary"
                disabled={!ready || p.H < 4}
                onClick={() => apply({ ...p, interval: 4 })}
              >
                Observe at 4 seconds
              </button>
            </div>
            <p className="fine">
              These buttons use the accepted trial, not unsaved draft edits. The requested time must
              lie on its recording grid.
            </p>
            <div className="actions">
              <button type="button" className="secondary" disabled={!ready} onClick={newTrial}>
                New independent trial
              </button>
              <button
                type="button"
                className="secondary"
                disabled={!ready}
                onClick={() => apply({ ...p, eta: p.eta * 2 })}
              >
                Double viscosity, same seed
              </button>
            </div>
            <p className="fine">
              Same-seed viscosity comparisons use common random numbers, not independent trials.
            </p>
            <ExperimentSettings contents="constants, temperature, viscosity, radius, tracers, timing, seed">
              <form onSubmit={submit} noValidate>
                <fieldset disabled={!ready}>
                  <legend>Record and observe</legend>
                  <div className="input-grid">
                    <div className="input-field">
                      <label htmlFor={`${id}-constantSetId`}>Constant set</label>
                      <select
                        id={`${id}-constantSetId`}
                        name="constantSetId"
                        value={draft.constantSetId}
                        onChange={(e) => {
                          setDraft({ ...draft, constantSetId: e.target.value });
                          setDirty(true);
                        }}
                      >
                        <option value="modern-si-2019">Modern SI 2019</option>
                        <option value="einstein-1905-brownian-printed">
                          Einstein's 1905 values
                        </option>
                      </select>
                    </div>
                    {BM01_FIELDS.map(([key, label, unit]) => (
                      <div className="input-field" key={key}>
                        <label htmlFor={`${id}-${key}`}>
                          {label} <span>({unit})</span>
                        </label>
                        <input
                          id={`${id}-${key}`}
                          name={key}
                          inputMode="decimal"
                          type="text"
                          value={draft[key]}
                          onChange={(e) => {
                            setDraft({ ...draft, [key]: e.target.value });
                            setDirty(true);
                          }}
                        />
                      </div>
                    ))}
                    <div className="input-field">
                      <label htmlFor={`${id}-seed`}>Trial seed</label>
                      <input
                        id={`${id}-seed`}
                        name="seed"
                        aria-describedby={`${id}-seed-help`}
                        type="text"
                        inputMode="numeric"
                        value={draft.seed}
                        onChange={(e) => {
                          setDraft({ ...draft, seed: e.target.value });
                          setDirty(true);
                        }}
                      />
                      <SeedHelp id={`${id}-seed-help`} />
                    </div>
                    <div className="input-field">
                      <label htmlFor={`${id}-axis`}>Signed coordinate</label>
                      <select
                        id={`${id}-axis`}
                        name="axis"
                        value={draft.axis}
                        onChange={(e) => {
                          setDraft({ ...draft, axis: e.target.value });
                          setDirty(true);
                        }}
                      >
                        <option value="0">x</option>
                        <option value="1">y</option>
                        <option value="2">z</option>
                      </select>
                    </div>
                    <div className="input-field">
                      <label htmlFor={`${id}-d`}>Coordinates in the total distance</label>
                      <select
                        id={`${id}-d`}
                        name="d"
                        value={draft.d}
                        onChange={(e) => {
                          setDraft({ ...draft, d: e.target.value });
                          setDirty(true);
                        }}
                      >
                        <option value="1">One: x</option>
                        <option value="2">Two: x and y</option>
                        <option value="3">Three: x, y and z</option>
                      </select>
                    </div>
                    <div className="input-field">
                      <label htmlFor={`${id}-statistic`}>Statistic to compare over time</label>
                      <select
                        id={`${id}-statistic`}
                        name="statistic"
                        value={draft.statistic}
                        onChange={(e) => {
                          setDraft({ ...draft, statistic: e.target.value });
                          setDirty(true);
                        }}
                      >
                        {Object.entries(PLOT_KINDS).map(([key, kind]) => (
                          <option key={key} value={key}>
                            {kind.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <p className="fine">
                    The preview records at most 8 MiB of latent paths. Its default is 400 tracers
                    for 10 seconds at 0.02-second resolution. Larger requests are refused, never
                    silently reduced.
                  </p>
                  <div className="actions">
                    <button type="submit">Apply trial settings</button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => session.stop()}
                      disabled={!view.pending}
                    >
                      Stop calculation
                    </button>
                  </div>
                </fieldset>
              </form>
            </ExperimentSettings>
            {dirty && (
              <p className="draft-note">
                These edits are a draft. Graphs and numbers still describe the accepted trial below.
              </p>
            )}
            {failure && (
              /**
               * THE TYPED SURFACE (am-ig23), matching the worker-refusal surface further down rather than
               * disagreeing with it inside one file. `data-refusal-code` is what a browser check keys on
               * and what makes a refusal auditable after the fact; the ranked repairs are the admissible
               * boundary AGENTS.md asks a refusal to offer, and bm01's parameter schema already supplies
               * them. Before this, a refusal raised while validating the form took the codeless path and
               * one raised by the worker took the typed one, twenty lines apart.
               */
              <div
                className="notice error"
                role="alert"
                data-refusal-code={failureCode(failure)}
                data-apply-failure={failure.kind}
              >
                <p>
                  {failure.text} {KEPT_RESULT}
                </p>
                {failure.kind === "refused"
                  ? failure.refusal.rankedRepairs.map((repair) => {
                      const action = repair.action;
                      if (!action) return null;
                      return (
                        <button
                          key={`validation-${action.parameterId}-${repair.label}`}
                          type="button"
                          className="secondary"
                          onClick={() => apply({ ...p, [action.parameterId]: action.value })}
                        >
                          {repair.label}
                        </button>
                      );
                    })
                  : null}
              </div>
            )}
          </div>
          <div className="lab-results">
            {/*
            ROLE ALERT, BECAUSE A REFUSAL A READER CANNOT SEE IS A REFUSAL THEY NEVER RECEIVE
            (dispatch 519). Driven on the built export: the notice carries the code, a 428
            character sentence, two admissible repairs and the kept settings, and NO live-region
            ancestor at all, so a reader pressing Apply is told nothing and the experiment
            appears to have done nothing.

            POLITE, ruled by the orchestrator in dispatch 521 and reversible in one word. The reasoning:
                a typed refusal after a press is a REQUESTED SUMMARY, and AGENTS.md's live-region rule
                distinguishes those from ambient change; a reader who has just pressed a control is
                already attending to its outcome, where assertive exists to interrupt someone reading
                something else; and polite queues where assertive would talk over a second committed
                state. CHOSEN BY REASONING, NOT BY TESTING: no disabled reader has heard it, and that
                is a human gate. The earlier draft argued the other way: it is the outcome of the reader's own
            press and they are waiting for it; it is COMMITTED and discrete, one per apply rather
            than a stream, so AGENTS.md's warning that "a 60 Hz animation never produces a 60 Hz
            live-region stream" does not bite here; and the form error a few lines above already
            announces itself this way, as do SR-01, ME-01 and ME-03.
            */}
            {typeof checkpointNotice === "string" && (
              <p
                className="notice error"
                role="status"
                aria-live="polite"
                aria-atomic="true"
                data-recording-recovery
              >
                {checkpointNotice}
              </p>
            )}
            {view.refusal && (
              <div
                className="notice error"
                aria-live="polite"
                data-refusal-code={view.refusal.code}
              >
                <p>
                  {view.refusal.message} {KEPT_RESULT}
                </p>
                {view.refusal.rankedRepairs.map((repair) => {
                  const action = repair.action;
                  if (!action) return null;
                  return (
                    <button
                      key={`${repair.label}-${action.parameterId}`}
                      type="button"
                      className="secondary"
                      onClick={() => {
                        const baseParams = (view.requested?.parameters ?? p) as Bm01Parameters;
                        apply({
                          ...baseParams,
                          [action.parameterId]: action.value,
                        });
                      }}
                    >
                      {repair.label}
                    </button>
                  );
                })}
              </div>
            )}
            <TracerPlayback
              snapshot={snapshot}
              zoom={zoom}
              manifest={PLAYBACK_MANIFESTS["bm-01"]}
            />
            <div className="lab-status-row">
              <ExecutionChrome
                state={executionKind}
                view={view}
                validationRefusal={failure?.kind === "refused" ? failure.refusal : null}
                modelNote={modelNoteFromView(view, {
                  notModeled: "Molecular collisions (no collision bath owns the displacement).",
                  showTheCodeHref: `#stc-${id}`,
                  roles: {
                    tracerPositions: "primary",
                    sampleMean: "secondary",
                    sampleMeanAbsolute: "secondary",
                    sampleMeanSquare: "secondary",
                    sampleRms: "secondary",
                    sampleMeanNorm: "secondary",
                    sampleMeanSquareNorm: "secondary",
                    sampleRmsNorm: "secondary",
                  },
                  // The execution label in words; the model note names the code after it
                  // ("Computed in <code>diffusion.ensembleMoments</code>"), so no id is repeated.
                  engineSentences: {
                    tracerPositions: isFrankenSim
                      ? FRANKENSIM_BROWNIAN_ENGINE_SENTENCE
                      : "Host calculation, by the site's own reference code.",
                    sampleMean: TRACER_SUMMARY_SENTENCE,
                    sampleMeanAbsolute: TRACER_SUMMARY_SENTENCE,
                    sampleMeanSquare: TRACER_SUMMARY_SENTENCE,
                    sampleRms: TRACER_SUMMARY_SENTENCE,
                    sampleMeanNorm: TRACER_SUMMARY_SENTENCE,
                    sampleMeanSquareNorm: TRACER_SUMMARY_SENTENCE,
                    sampleRmsNorm: TRACER_SUMMARY_SENTENCE,
                  },
                })}
              />
            </div>
            {typeof checkpointNotice !== "string" && (
              <p
                className="status-line"
                role="status"
                aria-live="polite"
                aria-atomic="true"
                {...gate.response}
              >
                {announcement}
              </p>
            )}
            <p className="accepted-caption">
              Accepted trial: seed {p.seed}; {p.M} tracers; {display(p.T)} K; viscosity{" "}
              {display(p.eta, 1e3)} mPa·s; radius {display(p.a, 1e6)} μm. Observe at{" "}
              {display(p.interval)} s in a {display(p.H)}-second recording. Constants:{" "}
              <span data-constant-set-id={constantSetId}>{constantSetLabel}</span>.
            </p>
            <div className="real-rate-card" data-real-rate-card="true">
              <div className="rate-indicators">
                {/* From this trial's accepted snapshot, not a fixed figure: the line used to read
                    "~0.8 μm per second" at every setting, Einstein's printed value for water at
                    1.35 mPa·s, while this lab's own default gives 0.93 μm in 1 s. A displacement
                    grows as the square root of time, so it is stated for an interval, not per second. */}
                <span className="rate-annotation" data-rate-mode="natural" {...gate.response}>
                  In the accepted observation a tracer's typical displacement is{" "}
                  {display(Number(scalar(snapshot, "rmsDisplacement1d").toPrecision(2)), 1e6)} μm
                  along one axis in {display(p.interval)} s (root mean square; {constantSetLabel}).
                </span>
              </div>
            </div>
            <div className="actions">
              <button
                type="button"
                className="secondary"
                disabled={!ready}
                onClick={() => setZoom(zoom === 1 ? 2 : 1)}
              >
                Toggle view magnification
              </button>
              <span className="fine">View only: no calculation or new draws.</span>
            </div>
            <TracerHistogram snapshot={snapshot} response={gate.response} />
            <table {...identity(snapshot)} {...gate.response}>
              <caption>
                Whole-ensemble statistics: signed coordinate {["x", "y", "z"][p.axis]}, total over{" "}
                {p.d} coordinate{p.d > 1 ? "s" : ""}
              </caption>
              <tbody>
                <tr>
                  <th scope="row">Diffusion coefficient (model)</th>
                  <td
                    data-output="diffusionCoefficient"
                    data-quantity-id="diffusionCoefficient"
                    className="equation-quantity"
                  >
                    {display(scalar(snapshot, "diffusionCoefficient"), 1e12)} μm²/s
                  </td>
                </tr>
                <tr>
                  <th scope="row">Signed mean (sample)</th>
                  <td data-output="sampleMean">
                    {display(scalar(snapshot, "sampleMean"), 1e6)} μm{" "}
                    <span
                      className="fine constant-set-annotation"
                      data-constant-set-id={constantSetId}
                    >
                      ({constantSetLabel})
                    </span>
                  </td>
                </tr>
                <tr>
                  <th scope="row">Mean absolute coordinate displacement</th>
                  <td>
                    {display(scalar(snapshot, "sampleMeanAbsolute"), 1e6)} μm{" "}
                    <span
                      className="fine constant-set-annotation"
                      data-constant-set-id={constantSetId}
                    >
                      ({constantSetLabel})
                    </span>
                  </td>
                </tr>
                <tr>
                  <th scope="row">Mean-square coordinate displacement</th>
                  <td>{display(scalar(snapshot, "sampleMeanSquare"), 1e12)} μm²</td>
                </tr>
                <tr>
                  <th scope="row">Coordinate RMS (sample / model)</th>
                  <td data-output="sampleRms">
                    {display(scalar(snapshot, "sampleRms"), 1e6)} /{" "}
                    <span data-quantity-id="rmsDisplacement1d" className="equation-quantity">
                      {display(scalar(snapshot, "rmsDisplacement1d"), 1e6)} μm
                    </span>{" "}
                    <span
                      className="fine constant-set-annotation"
                      data-constant-set-id={constantSetId}
                    >
                      ({constantSetLabel})
                    </span>
                  </td>
                </tr>
                <tr>
                  <th scope="row">Mean distance (sample / model)</th>
                  <td>
                    {display(scalar(snapshot, "sampleMeanNorm"), 1e6)} /{" "}
                    {display(scalar(snapshot, "modelMeanNorm"), 1e6)} μm{" "}
                    <span
                      className="fine constant-set-annotation"
                      data-constant-set-id={constantSetId}
                    >
                      ({constantSetLabel})
                    </span>
                  </td>
                </tr>
                <tr>
                  <th scope="row">Total mean square (sample / model)</th>
                  <td data-output="sampleMeanSquareNorm">
                    {display(scalar(snapshot, "sampleMeanSquareNorm"), 1e12)} /{" "}
                    {display(scalar(snapshot, "modelSecondMoment"), 1e12)} μm²
                  </td>
                </tr>
                <tr>
                  <th scope="row">Apparent coordinate speed (sample / model)</th>
                  <td data-output="apparentSpeed">
                    {p.interval === 0
                      ? "Needs a positive interval"
                      : `${display(scalar(snapshot, "sampledApparentSpeed"), 1e6)} / ${display(scalar(snapshot, "modelApparentSpeed"), 1e6)} μm/s`}
                  </td>
                </tr>
              </tbody>
            </table>
            <details>
              <summary>Sampling bands under the model</summary>
              <p className="fine">
                99.9% per comparison, not a simultaneous guarantee across the table or repeated
                observations. These ranges are calculated from the model variance, not estimated
                from the observed sample, and are not uncertainties of the model itself.
              </p>
              <p>
                Signed coordinate mean (μm):{" "}
                <SamplingBand snapshot={snapshot} id="meanBand" factor={1e6} />
              </p>
              <p>
                Total mean square (μm²):{" "}
                <SamplingBand snapshot={snapshot} id="secondMomentBand" factor={1e12} />
              </p>
            </details>
          </div>
        </div>
        {/* The four readings follow the reader's detail setting, as on every other laboratory: direct
            children of the lab root, which labShell.css's detail rules select. */}
        <p data-detail="0">
          <noscript>
            <b className="reading-label">In one breath</b>
          </noscript>
          {withScripts(BM01_CAPTION.r0)}
        </p>
        <p data-detail="1">
          <noscript>
            <b className="reading-label">Full explanation</b>
          </noscript>
          {withScripts(BM01_CAPTION.r1)}
        </p>
        <p data-detail="2" hidden>
          <noscript>
            <b className="reading-label">Every step</b>
          </noscript>
          {withScripts(BM01_CAPTION.r2)}
        </p>
        <LabMargin>{withScripts(BM01_CAPTION.r3)}</LabMargin>
        <section
          id={`${id}-model`}
          className="live-equation-group"
          aria-label="Equations for this accepted trial"
        >
          <h3>Inspect the model behind this trial</h3>
          <p>
            These equations describe the same accepted trial as the plots and table. Select a symbol
            or an operation to see what it means; model predictions are not sample estimates.
          </p>
          {(equationPayload.equations as readonly CompiledEquation[]).map((e) => (
            <SemanticEquation key={e.id} equation={e} />
          ))}
        </section>
        <div className="lab-bottom">
          <TracerScaling snapshot={snapshot} response={gate.response} />
          <section>
            <h3>What is, and is not, being simulated</h3>
            <p>
              These synthetic paths are Gaussian independent increments for dilute spherical tracers
              in a homogeneous Newtonian liquid. They do not simulate individual molecular
              collisions, inertia, interactions, sedimentation, walls, localization error or motion
              blur.
            </p>
            <p>
              Low Reynolds number and observation times long compared with momentum relaxation are
              assumed, not verified from fluid and particle data. Lines between samples are a
              drawing convention; they do not define an instantaneous Brownian speed.
            </p>
            <p>
              The three latent coordinates are recorded together. Axis, dimension, observation and
              statistic changes reuse those coordinates. The histogram and statistics use every
              tracer, including those outside the view.
            </p>
            {isFrankenSim ? (
              <p>
                FrankenSim computed these positions in a worker. Its integer random draws follow the
                same pinned Philox mapping as the host calculation, and its Gaussian conversion uses
                FrankenSim’s own math functions, so a host calculation of the same trial agrees to
                within a few units in the last place, not bitwise.
              </p>
            ) : (
              <p>
                No FrankenSim WASM artifact produced this trial. Integer random draws follow the
                pinned Philox mapping; Gaussian conversion uses this host’s math functions and is
                not claimed bitwise identical across browser engines.
              </p>
            )}
            <p className="fine">
              Logical recording draws: {scalar(snapshot, "recordingDraws")}.{" "}
              {scalar(snapshot, "reusedRecording") === 1
                ? "This measurement reused the existing recording with no new draws."
                : "This result was assembled from a newly generated deterministic recording."}
            </p>
            <p className="fine digest">Evaluator source digest: {example.sourceDigest}</p>
            <ShowTheCode
              instrumentId="bm-01"
              listings={getKernelListingsForInstrument("bm-01")}
              equations={equationsByListing(
                getKernelListingsForInstrument("bm-01"),
                equationPayload.equations as readonly CompiledEquation[],
              )}
              explorerHref={`#${id}-model`}
              snapshotSourceDigest={example.snapshotFunctionHash}
              producedCurrentSnapshot={true}
              snapshotFunctionName={example.snapshotFunctionName}
              uid={`stc-${id}`}
            />
          </section>
        </div>
        <details>
          <summary>Every histogram count, including tails</summary>
          <table>
            <caption>
              Coordinate intervals in μm; half-open bins, with the final endpoint included
            </caption>
            <thead>
              <tr>
                <th>Interval</th>
                <th>Count</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Below the plotted range</th>
                <td>{scalar(snapshot, "underflow")}</td>
              </tr>
              {Array.from({ length: counts.length }, (_, i) => {
                const low = edges.at(i);
                const high = edges.at(i + 1);
                return (
                  <tr key={`bin-${low}-${high}`}>
                    <th scope="row">
                      {display(low, 1e6)} to {display(high, 1e6)}
                    </th>
                    <td>{counts.at(i)}</td>
                  </tr>
                );
              })}
              <tr>
                <th scope="row">Above the plotted range</th>
                <td>{scalar(snapshot, "overflow")}</td>
              </tr>
              <tr>
                <th scope="row">Total, including both tails</th>
                <td>{p.M}</td>
              </tr>
            </tbody>
          </table>
        </details>
        {note && <p className="notice">{note}</p>}
        {linked && (
          <LabTapeLink
            link={withPredictions(tapeLink, gate)}
            workerWalkthrough={workerWalkthrough}
          />
        )}
      </section>
    </EquationScope>
  );
}
export function TracerComparison({ example }: { example: PreparedBm01Example }) {
  const [second, setSecond] = useState(false);
  return (
    <>
      <TracerLab example={example} />
      <div className="comparison-toggle">
        <p className="fine">
          Separate controls and workers; both start with the same worked-example seed. Choose a new
          trial to compare independently seeded realizations.
        </p>
        <button type="button" className="secondary" onClick={() => setSecond(!second)}>
          {second ? "Close the second tracer ensemble" : "Open a second separate ensemble"}
        </button>
      </div>
      {second && (
        <TracerLab
          example={example}
          title="A separate tracer ensemble"
          equationScope="compare"
          equationScopeLabel="comparison ensemble"
          linked={false}
        />
      )}
    </>
  );
}
