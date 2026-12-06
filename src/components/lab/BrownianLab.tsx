"use client";
import { type FormEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { getKernelListingsForInstrument } from "../../content/kernel/listings.ts";
import { LaboratoryEquations } from "../../equations/live/LaboratoryEquations.tsx";
import type { CompiledEquation } from "../../equations/viewTypes.ts";
import { createBm06BrowserChannel } from "../../experiments/bm06/browser.ts";
import {
  BM06_FIELDS as fields,
  fromBm06Draft as fromDraft,
  toBm06Draft as toDraft,
} from "../../experiments/bm06/controls.ts";
import {
  BM06_CAPTION,
  BM06_MODEL,
  BM06_OUTPUTS,
  BM06_PRESETS,
  BM06_RADIAL_EXPLANATIONS,
  type Bm06Parameters,
} from "../../experiments/bm06/definition.ts";
import { gridExecutionKind } from "../../experiments/bm06/gridExecution.ts";
import {
  BM06_GRID_PROFILES,
  BM06_STEP_COMPARISON_NOTE,
  isBm06GridProfile,
} from "../../experiments/bm06/gridProfiles.ts";
import { decodeBm06Settings } from "../../experiments/bm06/permalink.ts";
import { BM06_CURVE_PROMPT, bm06PredictionCurve } from "../../experiments/bm06/prediction.ts";
import { createBm06Session, type PreparedBm06Example } from "../../experiments/bm06/session.ts";
import { createBm06TapeBinding, createBm06WalkthroughTarget } from "../../experiments/bm06/tape.ts";
import { ExecutionChrome } from "../../experiments/labels/ExecutionChrome.tsx";
import { ExecutionLabel } from "../../experiments/labels/ExecutionLabel.tsx";
import { executionStateKindFromHostLabel } from "../../experiments/labels/executionLabelFor.ts";
import { modelNoteFromView } from "../../experiments/labels/modelNoteData.ts";
import { labelRootAttributes } from "../../experiments/labels/resultAttributes.ts";
import { useLaboratoryVisibility } from "../../experiments/lifecycle/useLaboratoryVisibility.ts";
import { LabTapeLink, useWorkerTapeLink } from "../../experiments/permalink/LabTapeLink.tsx";
import { deriveHostExecution } from "../../experiments/provenance/executionState.ts";
import { FRANKENSIM_DIFFUSION_ENGINE_SENTENCE } from "../../experiments/provenance/pinnedFrankenSim.ts";
import {
  type ApplyFailure,
  applyFailure,
  failureCode,
  failureFromThrown,
} from "../../experiments/results/applyFailure.ts";
import { instrumentRootAttributes } from "../../experiments/store/identityAttributes.ts";
import { useRetainedSession } from "../../experiments/store/retainedSession.tsx";
import { useInstrumentView } from "../../experiments/store/useExperimentSnapshot.ts";
import {
  useWorkerReaderRecovery,
  WorkerReaderRecoveryNotice,
} from "../../experiments/store/useWorkerReaderRecovery.tsx";
import { createWorkerReaderCheckpointBinding } from "../../experiments/store/workerReaderCheckpoint.ts";
import bm06Equations from "../../generated/bm06-equations.json";
import { PREDICT_PROMPTS } from "../../generated/predict-prompts.ts";
import { SessionResultWeave } from "../../reader/weave/SessionResultWeave.tsx";
import { BM06_READER_WEAVE } from "../../reader/weave/spreadingPassages.ts";
import type { WorkerChannel } from "../../workers/scheduler/hostScheduler.ts";
import { DensityProbabilityView } from "./DensityProbabilityView.tsx";
import { DistributionComparison } from "./DistributionComparison.tsx";
import type { IntervalDraft } from "./DistributionIntervalSelector.tsx";
import { DistributionPlot, GridComparison } from "./DistributionPlot.tsx";
import { ExperimentSettings } from "./ExperimentSettings.tsx";
import { gridRefusalSentences } from "./gridRefusalWords.ts";
import { KEPT_RESULT } from "./keptResult.ts";
import { LabMargin } from "./LabMargin.tsx";
import { PredictGatePanels, usePredictGate, withPredictions } from "./PredictGate.tsx";
import { PredictOverlay } from "./PredictOverlay.tsx";
import { array, display, identity, scalar } from "./presentation.ts";
import { RadialDensityComparison } from "./RadialDensityComparison.tsx";
import { ShowTheCode } from "./ShowTheCode.tsx";
import { withScripts } from "./subscripts.tsx";

/** The page asks "how likely is a tracer to finish inside this interval", so the interval
 * stays in view; the physical settings and the numerical grid go in the drawer. */
const INTERVAL_KEYS = new Set(["lower", "upper"]);
// This question concerns the accepted point-start density shown here. The other authored prompts
// concern changes to elapsed time and the numerical grid, not this first-look comparison.
const BM06_CURVE_PROMPTS = (PREDICT_PROMPTS["bm-06"] ?? []).filter(
  (prompt) => prompt.promptId === BM06_CURVE_PROMPT,
);

export type ExternalDiffusivitySource = Readonly<{
  /** How the copy button names the source to a reader. Never an instance or run id. */
  label: string;
  instanceId: string;
  runId: string;
  snapshotVersion: number;
  value: number;
}>;
export function BrownianLab({
  instanceId,
  restoreFromLocation = true,
  example,
  title = "The spreading laboratory",
  externalDiffusivitySource,
  readings = false,
  workerFactory = createBm06BrowserChannel,
}: {
  example: PreparedBm06Example;
  instanceId?: string | undefined;
  restoreFromLocation?: boolean | undefined;
  title?: string;
  /** The caption readings, shown by the /lab/bm-06/ page's first laboratory only: the Discover
   * investigation embeds this lab inside its own guided prose, and a second laboratory would
   * repeat them. */
  readings?: boolean;
  /** A named BM-01 instance's accepted snapshot, offered by a page such as the guided
   * investigation. BrownianLab never reaches out for this itself; copying remains explicit. */
  externalDiffusivitySource?: ExternalDiffusivitySource;
  workerFactory?: (() => WorkerChannel) | undefined;
}) {
  const id = useId();
  const workerTape = useMemo(
    () => createBm06TapeBinding(example, workerFactory),
    [example, workerFactory],
  );
  const readerCheckpoint = useMemo(
    () => createWorkerReaderCheckpointBinding(workerTape),
    [workerTape],
  );
  const retainedIdentity = {
    experimentId: "bm-06",
    instanceId: instanceId ?? `bm06-${id}`,
    sourceDigest: example.sourceDigest,
  };
  const session = useRetainedSession(
    retainedIdentity,
    (retainedId) => createBm06Session(retainedId, example, workerFactory),
    readerCheckpoint,
  );
  const laboratoryRegion = useLaboratoryVisibility(session);
  const serverAccepted = session.getServerSnapshot().accepted;
  if (!serverAccepted) {
    throw new Error("Missing accepted Brownian motion snapshot");
  }
  const view = useInstrumentView(session);
  const snapshot = view.accepted ?? serverAccepted;
  // Earned per snapshot (am-inst-execution-labels-5ywv): the build-time worked example every reader
  // first sees is a static worked example; only an accepted recalculation is a host calculation.
  const execution = deriveHostExecution(
    view,
    BM06_OUTPUTS,
    example.sourceDigest,
    snapshot === serverAccepted,
  );
  const executionKind = executionStateKindFromHostLabel(execution.label);
  // The grid's own label, earned by whoever this snapshot names as its stepper: the instrument
  // label above describes the analytic density, which is always a host calculation.
  const gridKind = gridExecutionKind(snapshot.outputs, snapshot === serverAccepted);
  const gridByFrankenSim = gridKind === "frankensim-accepted";
  const p = snapshot.parameters as Bm06Parameters;
  const [draft, setDraftState] = useState(() => toDraft(session.acceptedParameters()));
  const draftRevision = useRef(0);
  const walkthroughDraftRevision = useRef(0);
  const setDraft = useCallback((next: Parameters<typeof setDraftState>[0]) => {
    draftRevision.current++;
    setDraftState(next);
  }, []);
  const [ready, setReady] = useState(false),
    [dirty, setDirty] = useState(false);
  const [failure, setFailure] = useState<ApplyFailure | null>(null),
    [linkNote, setLinkNote] = useState("");
  const gate = usePredictGate("bm-06", BM06_CURVE_PROMPTS);
  const restorePredictions = useRef(gate.restore);
  restorePredictions.current = gate.restore;
  const predictionRecords = useRef(gate.records);
  predictionRecords.current = gate.records;
  const walkthroughPredictions = useRef(gate.records);
  const workerWalkthrough = useMemo(
    () =>
      createBm06WalkthroughTarget(
        workerTape,
        session,
        (parameters) => {
          if (draftRevision.current !== walkthroughDraftRevision.current) {
            setLinkNote(
              "The checkpoint result is ready. Your newer entries are still in the form; apply them when ready.",
            );
            return;
          }
          setDraftState(toDraft(parameters));
          setDirty(false);
          setFailure(null);
          setLinkNote("");
        },
        () => {
          walkthroughDraftRevision.current = draftRevision.current;
          walkthroughPredictions.current = predictionRecords.current;
        },
        (predictions) => {
          if (predictionRecords.current === walkthroughPredictions.current)
            restorePredictions.current(predictions);
        },
      ),
    [workerTape, session],
  );
  const readerRecovery = useWorkerReaderRecovery(
    retainedIdentity,
    readerCheckpoint,
    session,
    workerWalkthrough,
  );
  // Settings links remain drafts. A scientific checkpoint waits for explicit owner-backed replay.
  const tapeLink = useWorkerTapeLink(
    workerTape,
    session,
    p,
    true,
    (settings, predictions) => {
      setDraft(toDraft(settings as Bm06Parameters));
      setDirty(true);
      if (predictions) gate.restore(predictions);
    },
    workerWalkthrough,
    draftRevision,
    { restoreFromLocation },
  );
  const curvePrompt = BM06_CURVE_PROMPTS[0];
  const curveRecord = gate.records.get(BM06_CURVE_PROMPT);
  const curveChoice = curveRecord?.state === "revealed" ? curveRecord.choice : null;
  const predictionCurve = bm06PredictionCurve(snapshot);
  useEffect(() => {
    setReady(true);
    const shared = decodeBm06Settings(restoreFromLocation ? window.location.search : "");
    if (shared.kind === "settings") {
      setDraft(toDraft(shared.parameters));
      setDirty(true);
      setLinkNote(
        "Shared settings are loaded. Choose Apply settings to calculate them; the worked example is still displayed.",
      );
    } else if (shared.kind === "invalid") setLinkNote(shared.message);
    return () => session.disconnect();
  }, [session, restoreFromLocation, setDraft]);
  function reflectRequest(outcome: ReturnType<typeof session.apply>) {
    // THE REFUSAL IS KEPT (am-ig23). Flattening it here cost the code, the ranked repairs and the
    // staleness marking, while this same file's worker-refusal surface carried all three - two paths
    // disagreeing about the same refusal inside one component.
    //
    // The `kind !== "accepted"` test stays as the guard rather than `if (applyFailure(outcome))`,
    // because it is what narrows `outcome` for the `outcome.data.parameters` read below. Discriminating
    // through a helper returns the failure but tells TypeScript nothing about the outcome.
    if (outcome.kind !== "accepted") {
      const failed = applyFailure(outcome);
      if (failed) setFailure(failed);
      return;
    }
    // The worker has not accepted this result yet. Copy the issued request, not the
    // previous accepted parameters: otherwise the next edit silently loses copied D.
    setDraft(toDraft(outcome.data.parameters as Bm06Parameters));
    setFailure(null);
    setDirty(false);
    setLinkNote("");
  }
  function apply(parameters: Bm06Parameters) {
    reflectRequest(session.apply(parameters));
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      apply(fromDraft(draft));
    } catch (e) {
      setFailure(failureFromThrown(e, "Check the entered settings."));
    }
  }
  function startNewCalculation() {
    try {
      const requested = dirty
        ? fromDraft(draft)
        : ((view.requested?.parameters ?? session.acceptedParameters()) as Bm06Parameters);
      reflectRequest(session.startNewRun(requested));
    } catch (error) {
      setFailure(failureFromThrown(error, "Check the entered settings."));
    }
  }
  function preset(parameters: Bm06Parameters) {
    setDraft(toDraft(parameters));
    setDirty(true);
    setFailure(null);
  }
  function copyDiffusivity() {
    if (!externalDiffusivitySource || dirty || view.pending) return;
    reflectRequest(session.copyDiffusivityFrom(externalDiffusivitySource));
  }
  function usePhysicalDiffusivity() {
    if (dirty || view.pending) return;
    apply({
      ...session.acceptedParameters(),
      copiedDiffusivityInstanceId: "",
      copiedDiffusivityRunId: "",
      copiedDiffusivitySnapshotVersion: 0,
      copiedDiffusivityValue: 0,
    });
  }
  const acceptedDraft = toDraft(p);
  const otherSettingsEdited = Object.keys(draft).some((name) => {
    const key = name as keyof typeof draft;
    return !INTERVAL_KEYS.has(key) && draft[key] !== acceptedDraft[key];
  });
  const intervalDisabledReason = view.pending
    ? "Wait for the requested calculation before selecting another interval."
    : otherSettingsEdited
      ? "Apply the other edited settings before choosing an interval on this accepted distribution."
      : undefined;
  function editInterval(interval: IntervalDraft) {
    const next = { ...draft, ...interval };
    setDraft(next);
    setDirty(
      Object.keys(next).some(
        (key) =>
          next[key as keyof typeof next] !== acceptedDraft[key as keyof typeof acceptedDraft],
      ),
    );
  }
  function applyInterval(interval: IntervalDraft) {
    if (intervalDisabledReason) return;
    editInterval(interval);
    try {
      // The unchanged setup leaves this as a measurement action: the existing worker re-reads
      // its field instead of running the numerical grid again.
      apply(fromDraft({ ...draft, ...interval }));
    } catch (error) {
      setFailure(failureFromThrown(error, "Check the interval endpoints."));
    }
  }
  const probability = scalar(snapshot, "intervalProbability");
  const rms = scalar(snapshot, "rmsDisplacement1d");
  const checkpointNotice =
    view.status === "unavailable" && typeof view.outcome?.details?.checkpointNotice === "string"
      ? view.outcome.details.checkpointNotice
      : null;
  const announcement = view.pending
    ? "Calculating the requested settings. The last accepted result stays on screen until it is done."
    : view.status === "refused"
      ? `${view.refusal?.message ?? "Calculation refused."} The last accepted result is unchanged.`
      : view.status === "unavailable"
        ? (checkpointNotice ??
          `${view.outcome?.message ?? "Calculation unavailable."} The worked result remains readable.`)
        : view.status === "paused"
          ? "Calculation stopped. The last accepted result is unchanged."
          : `Accepted point-start result: RMS displacement ${display(rms, 1e6)} micrometres; selected interval probability ${display(probability, 100)} percent.${p.gridEnabled ? ` Numerical grid: ${BM06_GRID_PROFILES[p.gridProfile].label}.` : ""}`;
  const times = array(snapshot, "comparisonTimes"),
    spreads = array(snapshot, "comparisonRms");
  const requestFeedback =
    view.pending ||
    view.status === "refused" ||
    view.status === "unavailable" ||
    view.status === "paused";
  return (
    <section
      ref={laboratoryRegion}
      className="laboratory"
      aria-labelledby={`${id}-title`}
      data-instrument-id="bm-06"
      {...identity(snapshot)}
      data-input-revision={view.requested?.revisions.input ?? snapshot.revisions.input}
      data-accepted-input-revision={snapshot.revisions.input}
      // The interval endpoints are measurement changes: they re-read the result and leave the
      // input revision where it was, so the page says when one was accepted (dispatch 184).
      data-measurement-revision={
        view.requested?.revisions.measurement ?? snapshot.revisions.measurement
      }
      data-accepted-measurement-revision={snapshot.revisions.measurement}
      data-pending={String(view.pending)}
      {...instrumentRootAttributes(view)}
      {...labelRootAttributes(executionKind, view, "probabilityDensity")}
      data-source-digest={example.sourceDigest}
    >
      <header className="lab-heading">
        <div>
          <p className="eyebrow">An executable model</p>
          <h2 id={`${id}-title`}>{title}</h2>
        </div>
      </header>
      <noscript>
        <p className="notice">
          JavaScript is off. This is a complete worked example calculated when the site was built.
          Its graph, values, model assumptions and explanations remain available; changing the
          settings requires JavaScript.
        </p>
      </noscript>
      <p>
        Choose an interval and ask how likely a tracer starting at zero is to finish inside it.
        Changing a field only edits a request. The plot and table change together after you apply
        valid settings.
      </p>
      <WorkerReaderRecoveryNotice recovery={readerRecovery} />
      <PredictGatePanels
        gate={gate}
        reasoningHref="/papers/brownian-motion/s4/#arg-bm-diffusion-equation"
      />
      <div className="lab-columns">
        <form
          onSubmit={submit}
          aria-label="Brownian laboratory settings"
          aria-describedby={failure ? `${id}-error` : undefined}
        >
          <fieldset disabled={!ready}>
            <legend>Set up the question</legend>
            <div className="preset-list">
              {Object.entries(BM06_PRESETS).map(([key, item]) => (
                <button
                  key={key}
                  type="button"
                  className="secondary"
                  onClick={() => preset(item.parameters)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className="input-grid">
              {fields
                .slice(0, 6)
                .filter((field) => INTERVAL_KEYS.has(field.key))
                .map((field) => (
                  <div className="input-field" key={field.key}>
                    <label htmlFor={`${id}-${field.key}`}>
                      {field.label} <span>({field.unit})</span>
                    </label>
                    <input
                      id={`${id}-${field.key}`}
                      name={field.key}
                      type="text"
                      inputMode="decimal"
                      value={draft[field.key]}
                      onChange={(event) => {
                        setDraft({ ...draft, [field.key]: event.target.value });
                        setDirty(true);
                      }}
                    />
                  </div>
                ))}
            </div>
            <ExperimentSettings contents="temperature, viscosity, radius, elapsed time, numerical grid">
              <div className="input-grid">
                {fields
                  .slice(0, 6)
                  .filter((field) => !INTERVAL_KEYS.has(field.key))
                  .map((field) => (
                    <div className="input-field" key={field.key}>
                      <label htmlFor={`${id}-${field.key}`}>
                        {field.label} <span>({field.unit})</span>
                      </label>
                      <input
                        id={`${id}-${field.key}`}
                        name={field.key}
                        type="text"
                        inputMode="decimal"
                        value={draft[field.key]}
                        onChange={(event) => {
                          setDraft({ ...draft, [field.key]: event.target.value });
                          setDirty(true);
                        }}
                      />
                    </div>
                  ))}
              </div>
              <label className="check">
                <input
                  type="checkbox"
                  checked={draft.gridEnabled}
                  onChange={(event) => {
                    setDraft({ ...draft, gridEnabled: event.target.checked });
                    setDirty(true);
                  }}
                />{" "}
                Compare with a numerical grid
              </label>
              {draft.gridEnabled && (
                <div className="input-grid">
                  <div className="input-field">
                    <label htmlFor={`${id}-gridProfile`}>Grid initial distribution</label>
                    <select
                      id={`${id}-gridProfile`}
                      name="gridProfile"
                      value={draft.gridProfile}
                      onChange={(event) => {
                        const profile = event.target.value;
                        if (!isBm06GridProfile(profile)) return;
                        setDraft({ ...draft, gridProfile: profile });
                        setDirty(true);
                      }}
                    >
                      {Object.entries(BM06_GRID_PROFILES).map(([key, profile]) => (
                        <option key={key} value={key}>
                          {profile.label}
                        </option>
                      ))}
                    </select>
                    <p className="fine">
                      This initial distribution belongs to the numerical grid. The unbounded
                      density, interval probability and radial moments describe a separate tracer
                      starting at zero.
                    </p>
                  </div>
                  {fields.slice(6).map((field) => (
                    <div className="input-field" key={field.key}>
                      <label htmlFor={`${id}-${field.key}`}>
                        {field.label} <span>({field.unit})</span>
                      </label>
                      <input
                        id={`${id}-${field.key}`}
                        name={field.key}
                        type="text"
                        inputMode="decimal"
                        value={draft[field.key]}
                        onChange={(event) => {
                          setDraft({ ...draft, [field.key]: event.target.value });
                          setDirty(true);
                        }}
                      />
                    </div>
                  ))}
                </div>
              )}
              <p className="fine">
                Positive temperature, viscosity and radius; nonnegative time. Interval endpoints are
                closed. Grid: 3–4097 cells and a separate work budget. Values outside a
                calculation’s domain are refused, never clamped.
              </p>
            </ExperimentSettings>
            <div className="actions">
              <button type="submit">Apply settings</button>
              <button
                type="button"
                className="secondary"
                disabled={!view.pending}
                onClick={() => session.stop()}
              >
                Stop calculation
              </button>
              {checkpointNotice && (
                <button
                  type="button"
                  className="secondary"
                  disabled={view.pending}
                  onClick={startNewCalculation}
                >
                  Start a new calculation
                </button>
              )}
              {externalDiffusivitySource && (
                <button
                  type="button"
                  className="secondary"
                  disabled={dirty || view.pending}
                  onClick={copyDiffusivity}
                >
                  Copy D from {externalDiffusivitySource.label}
                </button>
              )}
              {p.copiedDiffusivityValue > 0 && (
                <button
                  type="button"
                  className="secondary"
                  disabled={dirty || view.pending}
                  onClick={usePhysicalDiffusivity}
                >
                  Calculate D from physical settings
                </button>
              )}
            </div>
            {(externalDiffusivitySource || p.copiedDiffusivityValue > 0) && dirty && (
              <p className="fine">Apply the edited settings before changing the source of D.</p>
            )}
            {p.copiedDiffusivityValue > 0 && (
              <p className="fine">
                Diffusivity copied from instance {p.copiedDiffusivityInstanceId}, run{" "}
                {p.copiedDiffusivityRunId}, snapshot version {p.copiedDiffusivitySnapshotVersion}: a
                one-time value, not a live link. A later change in that instance will not change
                this one. Temperature, viscosity and radius do not determine D while this copied
                value is active; choose “Calculate D from physical settings” to use them again.
              </p>
            )}
          </fieldset>
          {dirty && (
            <p className="draft-note">
              Unapplied settings. Results still describe the accepted settings shown beside them.
            </p>
          )}
          {failure && (
            /**
             * THE TYPED SURFACE (am-ig23). The `id` is kept exactly as it was, because the diffusivity
             * field's `aria-describedby` points at it: renaming the element would have detached the
             * refusal from the control it is about, which is a worse accessibility regression than the
             * missing code this change is fixing.
             */
            <div
              id={`${id}-error`}
              role="alert"
              className="notice error"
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
        </form>
        <div className="lab-results" {...identity(snapshot)}>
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
          {view.refusal && (
            <div className="notice error" aria-live="polite" data-refusal-code={view.refusal.code}>
              <h3>Requested calculation not accepted</h3>
              <p>{view.refusal.message}</p>
              {gridRefusalSentences(view.refusal).map((sentence) => (
                <p key={sentence}>{sentence}</p>
              ))}
              {view.requested && (
                <p>
                  Requested: {String(view.requested.parameters.steps)} time steps,{" "}
                  {display(view.requested.parameters.t as number)}{" "}
                  {view.requested.parameters.t === 1 ? "second" : "seconds"}. The values below
                  retain their accepted settings.
                </p>
              )}
              {view.refusal.rankedRepairs.map((repair) => (
                <button
                  type="button"
                  className="secondary"
                  key={repair.label}
                  onClick={() => {
                    if (!repair.action) return;
                    const baseParams = (view.requested?.parameters ?? p) as Bm06Parameters;
                    const corrected = {
                      ...baseParams,
                      [repair.action.parameterId]: repair.action.value,
                    } as Bm06Parameters;
                    setDraft(toDraft(corrected));
                    apply(corrected);
                  }}
                  disabled={!ready || !repair.action}
                >
                  {repair.label}
                </button>
              ))}
            </div>
          )}
          <div {...gate.response}>
            <DensityProbabilityView snapshot={snapshot}>
              <DistributionPlot
                snapshot={snapshot}
                clipId={`plot-${id.replace(/[^a-zA-Z0-9]/g, "")}`}
                intervalSelection={
                  ready
                    ? {
                        draft: { lower: draft.lower, upper: draft.upper },
                        disabledReason: intervalDisabledReason,
                        onDraft: editInterval,
                        onCommit: applyInterval,
                      }
                    : undefined
                }
              />
            </DensityProbabilityView>
            <DistributionComparison
              key={snapshot.instanceId}
              snapshot={snapshot}
              requestState={
                view.pending
                  ? "pending"
                  : failure
                    ? failure.kind === "refused"
                      ? "refused"
                      : "unavailable"
                    : requestFeedback
                      ? view.status
                      : dirty
                        ? "edited"
                        : "accepted"
              }
            />
            {curveChoice && curvePrompt?.curvePrediction && (
              <div {...identity(snapshot)} data-prediction-comparison="bm-06">
                {predictionCurve.kind === "curve" ? (
                  <PredictOverlay
                    choice={curveChoice}
                    predictionLabel="Recorded prediction"
                    resultPoints={predictionCurve.points}
                    resultLabel="Accepted point-start density"
                    valueTargets={curvePrompt.curvePrediction.valueTargets}
                    xRange={[curvePrompt.curvePrediction.x.min, curvePrompt.curvePrediction.x.max]}
                    yRange={[curvePrompt.curvePrediction.y.min, curvePrompt.curvePrediction.y.max]}
                    xLabel="Displacement / RMS distance"
                    yLabel="Density × RMS distance"
                    onClear={() => gate.clear(BM06_CURVE_PROMPT)}
                  />
                ) : (
                  <div className="notice">
                    <p>{predictionCurve.reason} Your recorded prediction is unchanged.</p>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => gate.clear(BM06_CURVE_PROMPT)}
                    >
                      Clear comparison
                    </button>
                  </div>
                )}
                <p className="fine">
                  These are samples from the accepted density above, expressed in RMS distances.
                  Changing these axes does not run another model. The original prediction stays
                  until you clear it; later settings change only the accepted result.
                </p>
              </div>
            )}
          </div>
          <div className="lab-status-row">
            <ExecutionChrome
              state={executionKind}
              view={view}
              validationRefusal={failure?.kind === "refused" ? failure.refusal : null}
              modelNote={modelNoteFromView(view, {
                notModeled: "The ballistic short-time regime and inertia.",
                showTheCodeHref: `#stc-${id}`,
              })}
            />
          </div>
          <p
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className={checkpointNotice ? "notice error" : "status-line"}
            data-calculation-recovery={checkpointNotice ? "" : undefined}
            data-predict-response={
              requestFeedback ? "shown" : gate.response["data-predict-response"]
            }
          >
            {announcement}
          </p>
          <div {...gate.response}>
            <div className="accepted-caption">
              <strong>Accepted settings</strong>
              <br />
              {display(p.T)} K · {display(p.eta, 1000)} mPa·s · radius {display(p.a, 1e6)} μm ·
              elapsed {display(p.t)} s<br />
              Constants: modern SI (2019). Viscosity is a declared input, not inferred from
              temperature.{" "}
              {p.copiedDiffusivityValue > 0
                ? "D is the explicitly copied value, not a calculation from these physical inputs."
                : "D is calculated from these physical inputs."}
            </div>
            {/*
             * THE NATURAL RATE, WHICH THIS LAB'S MANIFEST DECLARES AND A READER WAS NOT GIVEN
             * (am-inst-real-rate-mode-gtez).
             *
             * content/experiments/bm-06.yaml declares `realRate.natural: true`, `quantity:
             * displacement1d` and a `scaleBar` of 1e-6 m. bm-01 serves exactly that, in a
             * `real-rate-card` whose figure comes from the trial's own snapshot; measured in the built
             * output, bm-06's page carried no "natural rate", no "scale bar" and no "true rate" at
             * all. Two instruments declare a natural rate and one of them said so.
             *
             * The figure is read from this snapshot, never pinned: the bead's background quotes
             * Einstein's printed 0.8 micron for water at 1.35 mPa.s, and stating that at every setting
             * is the mistake bm-01's own comment records making.
             *
             * NO SPED-UP COMPARISON, unlike bm-01, because there is nothing to compare with: this lab
             * animates nothing. It draws the distribution at one elapsed time, so the honest content
             * is the physical scale of that spread and the bar it is measured against. A reader can
             * then tell whether the spread on screen is a micron or a millimetre of real water.
             *
             * Stated for the elapsed interval rather than per second, because a diffusive displacement
             * grows as the square root of time and "per second" would invite multiplying it.
             */}
            <p className="rate-annotation" data-rate-mode="natural">
              At the natural rate a tracer moves about {display(Number(rms.toPrecision(2)), 1e6)} μm
              along one axis in {display(p.t)} s (root mean square; scale bar: 1 μm)
            </p>
            <div className="table-scroll">
              <table {...identity(snapshot)}>
                <caption>One accepted calculation, in explicit units</caption>
                <tbody>
                  <tr>
                    <th scope="row">Active diffusion coefficient</th>
                    <td data-output="activeDiffusionCoefficient">
                      {display(scalar(snapshot, "activeDiffusionCoefficient"), 1e12)} μm²/s
                    </td>
                  </tr>
                  {p.copiedDiffusivityValue > 0 && (
                    <tr>
                      <th scope="row">Diffusion coefficient from physical settings (not used)</th>
                      <td data-output="diffusionCoefficient">
                        {display(scalar(snapshot, "diffusionCoefficient"), 1e12)} μm²/s
                      </td>
                    </tr>
                  )}
                  <tr>
                    <th scope="row">RMS displacement</th>
                    <td data-output="rmsDisplacement1d">{display(rms, 1e6)} μm</td>
                  </tr>
                  <tr>
                    <th scope="row">Mean square displacement</th>
                    <td>{display(scalar(snapshot, "meanSquareDisplacement1d"), 1e12)} μm²</td>
                  </tr>
                  <tr>
                    <th scope="row">Selected closed interval</th>
                    <td>
                      [{display(p.lower, 1e6)}, {display(p.upper, 1e6)}] μm
                    </td>
                  </tr>
                  <tr>
                    <th scope="row">Probability inside that interval</th>
                    <td data-output="intervalProbability">{display(probability, 100)}%</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="fine">
              Density is measured per unit length; probability is a dimensionless area. A taller
              curve is not a larger total probability.
            </p>
          </div>
        </div>
      </div>
      {p.gridEnabled && (
        <div
          className="grid-result"
          {...identity(snapshot)}
          data-grid-execution={gridKind ?? undefined}
          data-grid-profile={p.gridProfile}
          {...gate.response}
        >
          {gridKind && <ExecutionLabel state={gridKind} />}
          {gridByFrankenSim && <p className="fine">{FRANKENSIM_DIFFUSION_ENGINE_SENTENCE}</p>}
          <h3>Numerical spread: {BM06_GRID_PROFILES[p.gridProfile].label}</h3>
          <p>
            {p.gridProfile === "two-spikes"
              ? `At the start, cells ${Math.floor(p.n / 4)} and ${Math.floor((3 * p.n) / 4)} each hold half the probability. The analytic comparison uses those exact cell centers as its two starting points.`
              : p.gridProfile === "step"
                ? `At the start, cells 0 through ${Math.floor(p.n / 2) - 1} share probability one equally. The other cells start empty. The initial normalization is fixed throughout the calculation.`
                : `At the start, cell ${Math.floor(p.n / 2)} holds all the probability. The analytic comparison starts at the same cell center.`}
          </p>
          <p>
            Accepted grid: {String(p.n)} cells of width {display(p.dx, 1e6)} μm;{" "}
            {snapshot.stepIndex} steps. Time step: {display(scalar(snapshot, "gridTimeStep"))} s.
            Diffusion number: {display(scalar(snapshot, "stabilityRatio"))}.
          </p>
          <p className="notice">
            {p.gridProfile === "step" ? (
              BM06_STEP_COMPARISON_NOTE
            ) : (
              <>
                {scalar(snapshot, "wallContact") === 1
                  ? "The spread has reached the reflecting walls. Differences from the unbounded curve now include different boundary models; they are not solely numerical error."
                  : "No wall contact is detected at the declared threshold. The grid and analytic calculation still have different boundary models."}{" "}
                Maximum cell-probability difference:{" "}
                {display(scalar(snapshot, "maxCellMassDifference"))}.
              </>
            )}
          </p>
          <GridComparison snapshot={snapshot} />
        </div>
      )}
      <div {...gate.response}>
        <LaboratoryEquations
          experimentId="bm-06"
          view={view}
          execution={execution}
          payload={{
            ...bm06Equations,
            equations: bm06Equations.equations as readonly CompiledEquation[],
          }}
          validationRefusal={failure?.kind === "refused" ? failure.refusal : null}
        />
        <SessionResultWeave
          session={session}
          binding={BM06_READER_WEAVE}
          suspended={Boolean(failure)}
        />
      </div>
      {/* The four readings follow the reader's detail setting, as on every other laboratory: direct
          children of the lab root, which labShell.css's detail rules select. */}
      {readings && (
        <>
          <p data-detail="0" {...gate.response}>
            <noscript>
              <b className="reading-label">In one breath</b>
            </noscript>
            {withScripts(BM06_CAPTION.r0)}
          </p>
          <p data-detail="1" {...gate.response}>
            <noscript>
              <b className="reading-label">Full explanation</b>
            </noscript>
            {withScripts(BM06_CAPTION.r1)}
          </p>
          <p data-detail="2" hidden {...gate.response}>
            <noscript>
              <b className="reading-label">Every step</b>
            </noscript>
            {withScripts(BM06_CAPTION.r2)}
          </p>
          <LabMargin>
            <span {...gate.response}>{withScripts(BM06_CAPTION.r3)}</span>
          </LabMargin>
        </>
      )}
      <div className="lab-bottom" {...gate.response}>
        <section {...identity(snapshot)}>
          <h3>One setup, three observation times</h3>
          <table>
            <caption>Calculated from the same accepted diffusivity</caption>
            <thead>
              <tr>
                <th scope="col">Elapsed time</th>
                <th scope="col">RMS displacement</th>
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: times.length }, (_, i) => {
                const timeVal = display(times.at(i));
                return (
                  <tr key={timeVal}>
                    <th scope="row">{timeVal} s</th>
                    <td>{display(spreads.at(i), 1e6)} μm</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
        <section {...identity(snapshot)}>
          <h3>The same spread, as a 2D or 3D radius</h3>
          <p>
            A radius is not a signed coordinate: it is never negative, and the growing circumference
            (2D) or surface area (3D) of positions at a given distance changes which average is
            largest.
          </p>
          <div className="table-scroll">
            <table>
              <caption>Radial moments at the accepted diffusivity and elapsed time</caption>
              <thead>
                <tr>
                  <th scope="col">Quantity</th>
                  <th scope="col">2D radius</th>
                  <th scope="col">3D radius</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Mean radius ⟨r⟩</th>
                  <td data-output="meanRadius2d">
                    {display(scalar(snapshot, "meanRadius2d"), 1e6)} μm
                  </td>
                  <td data-output="meanRadius3d">
                    {display(scalar(snapshot, "meanRadius3d"), 1e6)} μm
                  </td>
                </tr>
                <tr>
                  <th scope="row">RMS radius √⟨r²⟩</th>
                  <td data-output="rmsRadius2d">
                    {display(scalar(snapshot, "rmsRadius2d"), 1e6)} μm
                  </td>
                  <td data-output="rmsRadius3d">
                    {display(scalar(snapshot, "rmsRadius3d"), 1e6)} μm
                  </td>
                </tr>
                <tr>
                  <th scope="row">Most likely radius</th>
                  <td data-output="mostLikelyRadius2d">
                    {display(scalar(snapshot, "mostLikelyRadius2d"), 1e6)} μm
                  </td>
                  <td>not modeled</td>
                </tr>
              </tbody>
            </table>
          </div>
          <RadialDensityComparison snapshot={snapshot} />
          <p>{BM06_RADIAL_EXPLANATIONS.meanRadius2d}</p>
          <p>{BM06_RADIAL_EXPLANATIONS.rmsRadius2d}</p>
          <p>{BM06_RADIAL_EXPLANATIONS.mostLikelyRadius2d}</p>
          <p>{BM06_RADIAL_EXPLANATIONS.meanRadius3d}</p>
          <p>{BM06_RADIAL_EXPLANATIONS.rmsRadius3d}</p>
        </section>
        <section>
          {/* These are the model's assumptions; what it leaves out is the manifest's notModeled
              list, printed by the page (src/app/lab/NotModeledLine.tsx). */}
          <h3>What this model assumes</h3>
          {BM06_MODEL.assumptions.map((note) => (
            <p key={note}>{note}</p>
          ))}
          <p>
            {gridByFrankenSim
              ? "FrankenSim stepped the numerical grid. Every other number here is a host calculation."
              : "No FrankenSim artifact is used here."}
          </p>
        </section>
      </div>
      <details>
        <summary>Show which code computes these numbers, and its fingerprint</summary>
        <p>
          Density, interval probability and displacement come from{" "}
          <code>src/physics/reference/diffusion/distributions.ts</code>.{" "}
          {gridByFrankenSim ? (
            <>
              FrankenSim's compiled <code>diffusion1d_frames</code> stepped this grid; the site's
              own stepper, <code>src/physics/reference/diffusion/ftcs.ts</code>, is its fallback.
            </>
          ) : (
            <>
              The grid comes from <code>src/physics/reference/diffusion/ftcs.ts</code>.
            </>
          )}{" "}
          One worker operation assembles all views.
        </p>
        <p className="digest">
          <code>{example.sourceDigest}</code>
        </p>
        <a href="https://github.com/Dicklesworthstone/annus-mirabilis.com/tree/main/src/physics/reference">
          Read the calculation source
        </a>
        <p className="fine">
          The source link opens current main, which may differ from this build. The digest above
          identifies the evaluator sources used by this page.
        </p>
        <ShowTheCode
          instrumentId="bm-06"
          listings={getKernelListingsForInstrument("bm-06")}
          snapshotSourceDigest={example.snapshotFunctionHash}
          producedCurrentSnapshot={true}
          snapshotFunctionName={example.snapshotFunctionName}
          uid={`stc-${id}`}
        />
      </details>
      <LabTapeLink
        link={withPredictions(tapeLink, gate)}
        workerWalkthrough={workerWalkthrough}
        sharePath="/lab/bm-06/"
      />
      {linkNote && <p className="notice">{linkNote}</p>}
    </section>
  );
}
export function BrownianComparison({ example }: { example: PreparedBm06Example }) {
  const [second, setSecond] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return (
    <>
      <BrownianLab example={example} readings />
      <div className="comparison-toggle">
        <button
          type="button"
          className="secondary"
          disabled={!ready}
          onClick={() => setSecond(!second)}
        >
          {second ? "Close the second laboratory" : "Open an independent second laboratory"}
        </button>
        <p className="fine">
          Compare two setups side by side in your reading. Each laboratory has its own settings,
          worker and accepted results.
        </p>
      </div>
      {second && (
        <BrownianLab
          example={example}
          title="An independent comparison"
          restoreFromLocation={false}
        />
      )}
    </>
  );
}
