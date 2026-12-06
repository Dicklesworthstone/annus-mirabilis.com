"use client";
import { type FormEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { getKernelListingsForInstrument } from "../../content/kernel/listings.ts";
import { createBm05BrowserChannel } from "../../experiments/bm05/browser.ts";
import {
  BM05_FIELDS,
  fromWalkDraft,
  toWalkDraft,
  type WalkDraft,
} from "../../experiments/bm05/controls.ts";
import {
  BM05_CAPTION,
  BM05_OUTPUTS,
  type Bm05Parameters,
} from "../../experiments/bm05/definition.ts";
import { decodeBm05Settings } from "../../experiments/bm05/permalink.ts";
import { BM05_GROWTH_PROMPT } from "../../experiments/bm05/prediction.ts";
import { createBm05Session, type PreparedBm05Example } from "../../experiments/bm05/session.ts";
import { createBm05TapeBinding, createBm05WalkthroughTarget } from "../../experiments/bm05/tape.ts";
import { walkExecutionKind } from "../../experiments/bm05/walkExecution.ts";
import { ExecutionChrome } from "../../experiments/labels/ExecutionChrome.tsx";
import { executionStateKindFromHostLabel } from "../../experiments/labels/executionLabelFor.ts";
import { modelNoteFromView } from "../../experiments/labels/modelNoteData.ts";
import { labelRootAttributes } from "../../experiments/labels/resultAttributes.ts";
import { useLaboratoryVisibility } from "../../experiments/lifecycle/useLaboratoryVisibility.ts";
import { LabTapeLink, useWorkerTapeLink } from "../../experiments/permalink/LabTapeLink.tsx";
import type { TapePredictionEvent } from "../../experiments/permalink/types.ts";
import { deriveHostExecution } from "../../experiments/provenance/executionState.ts";
import { FRANKENSIM_NORMALS_ENGINE_SENTENCE } from "../../experiments/provenance/pinnedFrankenSim.ts";
import {
  type ApplyFailure,
  applyFailure,
  failureCode,
  failureFromThrown,
} from "../../experiments/results/applyFailure.ts";
import { refusalSentence } from "../../experiments/results/refusalSentence.ts";
import { instrumentRootAttributes } from "../../experiments/store/identityAttributes.ts";
import type { AcceptedSnapshot } from "../../experiments/store/instanceStore.ts";
import { useRetainedSession } from "../../experiments/store/retainedSession.tsx";
import { useInstrumentView } from "../../experiments/store/useExperimentSnapshot.ts";
import {
  useWorkerReaderRecovery,
  WorkerReaderRecoveryNotice,
} from "../../experiments/store/useWorkerReaderRecovery.tsx";
import { createWorkerReaderCheckpointBinding } from "../../experiments/store/workerReaderCheckpoint.ts";
import { PREDICT_PROMPTS } from "../../generated/predict-prompts.ts";
import { SessionResultWeave } from "../../reader/weave/SessionResultWeave.tsx";
import { BM05_READER_WEAVE } from "../../reader/weave/walkPassages.ts";
import type { WorkerChannel } from "../../workers/scheduler/hostScheduler.ts";
import { ExperimentSettings } from "./ExperimentSettings.tsx";
import { KEPT_RESULT } from "./keptResult.ts";
import { LabMargin } from "./LabMargin.tsx";
import { PredictGatePanels, usePredictGate, withPredictions } from "./PredictGate.tsx";
import { array, display, identity, result, scalar } from "./presentation.ts";
import { SeedHelp } from "./SeedHelp.tsx";
import { ShowTheCode } from "./ShowTheCode.tsx";
import { withScripts } from "./subscripts.tsx";
import { WalkPlayback } from "./WalkPlayback.tsx";
import { WalkConvergence, WalkHistogram } from "./WalkPlots.tsx";
import { WalkPrediction } from "./WalkPrediction.tsx";

const names = {
  coin: "Equal left/right jumps",
  uniform: "Uniform steps",
  gaussian: "Gaussian steps",
};
function Reading({
  snapshot,
  id,
  factor = 1,
}: {
  snapshot: AcceptedSnapshot;
  id: string;
  factor?: number;
}) {
  const r = result(snapshot, id);
  if (r.status === "value" && typeof r.value === "number")
    return (
      <span data-quantity-id={id} data-value={r.value}>
        {display(r.value, factor)}
      </span>
    );
  return (
    <span data-quantity-id={id}>
      {r.status === "not-applicable" || r.status === "outside-domain"
        ? r.reason
        : "This quantity has no numerical value for this question."}
    </span>
  );
}
// The manifest's prompt (scripts/generate-predict-prompts.mjs), one stable array for the gate. It
// replaces the lab's use of BM05_PROMPT, which bm05Manifest.test still compares with the manifest.
const BM05_PROMPTS = (PREDICT_PROMPTS["bm-05"] ?? []).filter(
  (prompt) => prompt.promptId !== BM05_GROWTH_PROMPT,
);
const BM05_GROWTH_PROMPTS = (PREDICT_PROMPTS["bm-05"] ?? []).filter(
  (prompt) => prompt.promptId === BM05_GROWTH_PROMPT,
);

export function WalkLab({
  instanceId,
  restoreFromLocation = true,
  example,
  workerFactory = createBm05BrowserChannel,
  title = "From random steps to diffusion",
  readings = true,
  highlightPaper = false,
}: {
  example: PreparedBm05Example;
  workerFactory?: (() => WorkerChannel) | undefined;
  instanceId?: string | undefined;
  restoreFromLocation?: boolean | undefined;
  title?: string;
  /** False for the optional second laboratory, so the page carries the caption readings once. */
  readings?: boolean;
  highlightPaper?: boolean;
}) {
  const id = useId();
  const workerTape = useMemo(
    () => createBm05TapeBinding(example, workerFactory),
    [example, workerFactory],
  );
  const readerCheckpoint = useMemo(
    () => createWorkerReaderCheckpointBinding(workerTape),
    [workerTape],
  );
  const retainedIdentity = {
    experimentId: "bm-05",
    instanceId: instanceId ?? `bm05-${id}`,
    sourceDigest: example.sourceDigest,
  };
  const session = useRetainedSession(
    retainedIdentity,
    (retainedId) => createBm05Session(retainedId, example, workerFactory),
    readerCheckpoint,
  );
  const laboratoryRegion = useLaboratoryVisibility(session);
  const serverAccepted = session.getServerSnapshot().accepted;
  if (!serverAccepted) {
    throw new Error("Missing accepted walk snapshot");
  }
  const view = useInstrumentView(session),
    snapshot = view.accepted ?? serverAccepted,
    p = snapshot.parameters as Bm05Parameters;
  // Earned per snapshot (am-inst-execution-labels-5ywv): the build-time worked example every reader
  // first sees is a static worked example; only an accepted recalculation is a host calculation.
  const hostKind = executionStateKindFromHostLabel(
    deriveHostExecution(view, BM05_OUTPUTS, example.sourceDigest, snapshot === serverAccepted)
      .label,
  );
  // FrankenSim only when this snapshot's walk was drawn by it (walkExecution.ts): the module being
  // loaded earns nothing, and a coin or uniform walk draws no normals.
  const drawnByFrankenSim =
    hostKind === "host-accepted" &&
    walkExecutionKind(snapshot.outputs, false) === "frankensim-accepted";
  const executionKind = drawnByFrankenSim ? "frankensim-accepted" : hostKind;
  const [draft, setDraftState] = useState(() => toWalkDraft(session.acceptedParameters())),
    [ready, setReady] = useState(false),
    [dirty, setDirty] = useState(false),
    /**
     * The typed failure of the last apply, not a string (am-ig23).
     *
     * This held `typeof r.refusal.details?.requirements === "string" ? ... : r.refusal.message`, which is the
     * sentence and nothing else; the code, the ranked repairs and the staleness marking were lost at the
     * assignment. WalkLab was the only one of the twenty-six sites that guarded against a non-string
     * requirements, so its sentence was right where sixteen others would have shown "[object Object]".
     */
    [failure, setFailure] = useState<ApplyFailure | null>(null),
    [note, setNote] = useState("");
  const draftRevision = useRef(0);
  const walkthroughDraftRevision = useRef(0);
  const setDraft = useCallback((next: WalkDraft) => {
    draftRevision.current++;
    setDraftState(next);
  }, []);
  // Predict mode (am-inst-predict-mode-ti7m): the result waits for the reader's answer.
  const gate = usePredictGate("bm-05", BM05_PROMPTS);
  // The growth comparison has its own question: answering the step-law question must not reveal
  // these numbers before the reader has had the chance to predict their trend or skip.
  const growthGate = usePredictGate("bm-05", BM05_GROWTH_PROMPTS);
  const restorePredictions = useRef((predictions: readonly TapePredictionEvent[]) => {
    gate.restore(predictions);
    growthGate.restore(predictions);
  });
  restorePredictions.current = (predictions) => {
    gate.restore(predictions);
    growthGate.restore(predictions);
  };
  const predictionRecords = useRef({ stepLaw: gate.records, growth: growthGate.records });
  predictionRecords.current = { stepLaw: gate.records, growth: growthGate.records };
  const walkthroughPredictions = useRef(predictionRecords.current);
  const workerWalkthrough = useMemo(
    () =>
      createBm05WalkthroughTarget(
        workerTape,
        session,
        (parameters) => {
          if (draftRevision.current !== walkthroughDraftRevision.current) {
            setNote(
              "The checkpoint result is ready. Your newer entries are still in the form; apply them when ready.",
            );
            return;
          }
          setDraftState(toWalkDraft(parameters));
          setDirty(false);
          setFailure(null);
          setNote("");
        },
        () => {
          walkthroughDraftRevision.current = draftRevision.current;
          walkthroughPredictions.current = predictionRecords.current;
        },
        (predictions) => {
          const previous = walkthroughPredictions.current;
          const current = predictionRecords.current;
          // Restore only questions the reader has not changed while the worker was calculating.
          restorePredictions.current(
            predictions.filter((prediction) =>
              prediction.promptId === BM05_GROWTH_PROMPT
                ? previous.growth === current.growth
                : previous.stepLaw === current.stepLaw,
            ),
          );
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
  // Ordinary settings links fill the form; recorded calculations wait for explicit restoration.
  const tapeLink = useWorkerTapeLink(
    workerTape,
    session,
    p,
    true,
    (settings, predictions) => {
      setDraft(toWalkDraft(settings as unknown as Bm05Parameters));
      setDirty(true);
      if (predictions) restorePredictions.current(predictions);
    },
    workerWalkthrough,
    draftRevision,
    { restoreFromLocation },
  );
  const growthPrompt = BM05_GROWTH_PROMPTS[0];
  const growthRecord = growthGate.records.get(BM05_GROWTH_PROMPT);
  const growthChoice = growthRecord?.state === "revealed" ? growthRecord.choice : null;
  useEffect(() => {
    setReady(true);
    const shared = decodeBm05Settings(restoreFromLocation ? window.location.search : "");
    if (shared.kind === "settings") {
      setDraft(toWalkDraft(shared.parameters));
      setDirty(true);
      setNote(
        "Shared settings are loaded as a draft. The worked example remains displayed until you apply them.",
      );
    } else if (shared.kind === "invalid") setNote(shared.message);
    return () => session.disconnect();
  }, [session, restoreFromLocation, setDraft]);
  function apply(settings: Bm05Parameters, newRun = false) {
    const r = newRun ? session.startNewRun(settings) : session.apply(settings);
    const failed = applyFailure(r);
    if (failed) {
      setFailure(failed);
      return;
    }
    setDraft(toWalkDraft(settings));
    setDirty(false);
    setFailure(null);
    setNote("");
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      apply(fromWalkDraft(draft));
    } catch (e) {
      // fromWalkDraft throws ParameterRefusalError now, so the refusal survives the throw.
      setFailure(failureFromThrown(e, "Check the settings."));
    }
  }
  function newTrial() {
    try {
      const words = crypto.getRandomValues(new Uint32Array(2));
      const high = words[0] ?? 0;
      const low = words[1] ?? 0;
      apply({ ...p, seed: ((BigInt(high) << 32n) | BigInt(low)).toString() });
    } catch (e) {
      setFailure(
        failureFromThrown(
          e,
          "A new random seed is unavailable on this device. Enter a different seed explicitly.",
        ),
      );
    }
  }
  function recoverRecording() {
    try {
      const settings = dirty
        ? fromWalkDraft(draft)
        : ((view.requested?.parameters ?? p) as Bm05Parameters);
      apply(settings, true);
    } catch (e) {
      setFailure(failureFromThrown(e, "Check the settings before starting a new recording."));
    }
  }
  const checkpointNotice =
    view.status === "unavailable" ? view.outcome?.details?.checkpointNotice : null;
  const announcement = view.pending
    ? "Recording or re-observing the requested trial. Accepted results stay on screen until it is done."
    : view.status === "refused"
      ? `${view.refusal?.message ?? "The calculation was refused."} The accepted trial is unchanged.`
      : view.status === "unavailable"
        ? `${view.outcome?.message ?? "The calculation is unavailable."} The accepted example remains readable.`
        : view.status === "paused"
          ? "Calculation stopped. The accepted trial is unchanged."
          : `Accepted ${names[p.kernel]}: ${p.walkers} walkers after ${p.n} steps, model mean square ${display(scalar(snapshot, "modelMeanSquare"), 1e12)} square micrometres.`;
  const bins = array(snapshot, "histogramCounts"),
    edges = array(snapshot, "histogramEdges"),
    exact = array(snapshot, "histogramExact"),
    gaussian = array(snapshot, "histogramGaussian");
  const intervals = array(snapshot, "continuumIntervals"),
    fixed = array(snapshot, "fixedStepCoefficients"),
    scales = array(snapshot, "fixedRatioSteps"),
    ratios = array(snapshot, "fixedRatioCoefficients");
  return (
    <section
      ref={laboratoryRegion}
      className="laboratory"
      aria-labelledby={`${id}-title`}
      data-instrument-id="bm-05"
      {...identity(snapshot)}
      data-input-revision={view.requested?.revisions.input ?? snapshot.revisions.input}
      data-accepted-input-revision={snapshot.revisions.input}
      data-pending={String(view.pending)}
      {...instrumentRootAttributes(view)}
      {...labelRootAttributes(executionKind, view, "sampleRms")}
      data-selected-step={p.n}
      data-kernel={p.kernel}
      data-recording-draws={scalar(snapshot, "recordingDraws")}
      data-request-draws={scalar(snapshot, "requestDraws")}
      data-replayed-draws={scalar(snapshot, "replayedDraws")}
    >
      <header className="lab-heading">
        <div>
          <p className="eyebrow">The independent-step argument</p>
          <h2 id={`${id}-title`}>{title}</h2>
        </div>
      </header>
      <noscript>
        <p className="notice">
          JavaScript is off. This seeded worked example includes the traces, exact four-step
          probabilities and comparison tables. Changing the settings requires JavaScript.
        </p>
      </noscript>
      <p>
        A coin gives only two possible next steps; a uniform law fills an interval; a Gaussian law
        has tails. Keep their step variance equal, and ask what survives after many independent
        steps.
      </p>
      <WorkerReaderRecoveryNotice recovery={readerRecovery} />
      <PredictGatePanels gate={gate} />
      <div className="lab-columns">
        <div>
          <form onSubmit={submit} noValidate>
            <fieldset disabled={!ready}>
              <legend>Choose a step law and observe</legend>
              <div className="input-grid">
                <div className="input-field">
                  <label htmlFor={`${id}-kernel`}>Step law</label>
                  <select
                    id={`${id}-kernel`}
                    name="kernel"
                    value={draft.kernel}
                    onChange={(e) => {
                      setDraft({ ...draft, kernel: e.target.value });
                      setDirty(true);
                    }}
                  >
                    {Object.entries(names).map(([key, name]) => (
                      <option key={key} value={key}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="input-field">
                  <label htmlFor={`${id}-n`}>Observe after (whole steps)</label>
                  <input
                    id={`${id}-n`}
                    name="n"
                    type="text"
                    inputMode="numeric"
                    value={draft.n}
                    onChange={(e) => {
                      setDraft({ ...draft, n: e.target.value });
                      setDirty(true);
                    }}
                  />
                </div>
              </div>
              <ExperimentSettings contents="step size, timing, walkers, recorded steps, seed, bias example">
                <div className="input-grid">
                  {BM05_FIELDS.map(([key, label, unit]) => (
                    <div className="input-field" key={key}>
                      <label htmlFor={`${id}-${key}`}>
                        {label} <span>({unit})</span>
                      </label>
                      <input
                        id={`${id}-${key}`}
                        name={key}
                        type="text"
                        inputMode="decimal"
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
                    <label htmlFor={`${id}-bias`}>
                      Right-step probability in the separate bias example
                    </label>
                    <input
                      id={`${id}-bias`}
                      name="bias"
                      type="text"
                      inputMode="decimal"
                      value={draft.bias}
                      onChange={(e) => {
                        setDraft({ ...draft, bias: e.target.value });
                        setDirty(true);
                      }}
                    />
                  </div>
                </div>
                <p className="fine">
                  All three sampled laws have the stated step RMS. The bias example below is
                  analytical only and does not change the recorded walk. The uniform finite-step
                  comparison admits at most 400 observed steps.
                </p>
              </ExperimentSettings>
              <div className="actions">
                <button type="submit">Apply walk settings</button>
                <button
                  type="button"
                  className="secondary"
                  disabled={!view.pending}
                  onClick={() => session.stop()}
                >
                  Stop calculation
                </button>
              </div>
            </fieldset>
          </form>
          {dirty && (
            <p className="draft-note">
              These edits are a draft. The graph and numbers still describe the accepted trial.
            </p>
          )}
          {failure && (
            /* THE TYPED SURFACE for a refusal raised while validating the form (am-ig23): the code a gate can
               find, and the admissible value the schema already supplies, beside the sentence a reader reads. */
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
          <div className="actions">
            {[4, 16, 64, 400].map((n) => (
              <button
                key={n}
                type="button"
                className="secondary"
                disabled={!ready || n > p.runSteps}
                onClick={() => apply({ ...p, n })}
              >
                Observe {n} steps
              </button>
            ))}
          </div>
          <p className="fine">
            Observation buttons use the accepted setup, not unsubmitted draft edits. They return to
            the same trial, not a fresh sample.
          </p>
          <div className="actions">
            <button type="button" className="secondary" disabled={!ready} onClick={newTrial}>
              New independent trial
            </button>
          </div>
          {note && <p className="notice">{note}</p>}
          <LabTapeLink
            link={withPredictions(tapeLink, {
              predictions: [...gate.predictions, ...growthGate.predictions],
            })}
            workerWalkthrough={workerWalkthrough}
            sharePath="/lab/bm-05/"
          />
          <p className="fine">
            Keeping a seed across step-law changes is a reproducible comparison, not a claim of
            independent trials. Shared links load settings only; they never start a calculation.
          </p>
        </div>
        {typeof checkpointNotice === "string" && (
          <div className="notice error" data-recording-recovery>
            <p role="status" aria-live="polite" aria-atomic="true">
              {checkpointNotice}
            </p>
            <button
              type="button"
              className="secondary"
              disabled={!ready}
              onClick={recoverRecording}
            >
              Start a new recording with these settings
            </button>
            <p className="fine">
              Uses your current entries, including the seed. The accepted result stays readable
              until the new recording is ready.
            </p>
          </div>
        )}
        {/*
            OUTSIDE THE PREDICT GATE, BECAUSE A HIDDEN LABEL IS NOT A LABEL (am-ig23).
            This block sat inside `div.lab-results`, which `html[data-detail] [data-predict-response="awaiting"]`
            gives `display: none` while a prediction is armed. That is right for the response plot, which
            AGENTS.md says must be hidden "before the first change". It is wrong for a refusal: measured on the
            built export, the repair button was in the DOM with its only hiding ancestor the gated region, so a
            reader who entered an inadmissible value saw nothing happen at all. A descendant cannot un-hide
            itself from an ancestor's display:none, so the structure has to change rather than the CSS.
          */}
        {view.outcome?.outcome === "budget-exhausted" && (
          <div className="notice error">
            <p>
              {typeof view.outcome.details?.reason === "string"
                ? view.outcome.details.reason
                : "Reduce the walker count or recorded steps. This preview never silently reduces a trial."}
            </p>
            <button type="button" className="secondary" onClick={() => apply(p)}>
              Restore accepted settings
            </button>
          </div>
        )}
        {/*
            OUTSIDE THE PREDICT GATE, BECAUSE A HIDDEN LABEL IS NOT A LABEL (am-ig23).
            This block sat inside `div.lab-results`, which `html[data-detail] [data-predict-response="awaiting"]`
            gives `display: none` while a prediction is armed. That is right for the response plot, which
            AGENTS.md says must be hidden "before the first change". It is wrong for a refusal: measured on the
            built export, the repair button was in the DOM with its only hiding ancestor the gated region, so a
            reader who entered an inadmissible value saw nothing happen at all. A descendant cannot un-hide
            itself from an ancestor's display:none, so the structure has to change rather than the CSS.
          */}
        {view.refusal && (
          <div className="notice error" data-refusal-code={view.refusal.code}>
            {/* data-refusal-code, because a reason a reader can read and a code a gate can find are two
                  different obligations and this surface met only the first. refusalSentence prefers the
                  validator's specific requirement over the code's generic message (am-ig23). */}
            <p>{refusalSentence(view.refusal)}</p>
            <button type="button" className="secondary" onClick={() => apply(p)}>
              Restore accepted settings
            </button>
          </div>
        )}
        {/*
            THE STALENESS MARKING, OUT OF THE PREDICT GATE WITH THE REASON IT BELONGS TO (am-ig23).

            The two notices above were lifted out of `div.lab-results` so a refused reader is told WHY.
            This row was not, so the same reader was told why and NOT told that the numbers still on
            screen are from the previous settings. Measured across all 33 laboratories: 27 render an
            execution chrome and exactly TWO - this one and bm-08 - had it inside a gated region,
            because those two spread `gate.response` on the whole results region while the other 25 gate
            the response-showing children.

            `validationRefusal` is new here. Without it `deriveCurrencyState` reads the STORE's refusal,
            which is empty when a parameter schema refused the form before anything reached the worker,
            so bm-05's form refusal marked nothing stale even once it was visible. CameraLab has carried
            the override since the first pass on this bead; this is the same argument in the same shape.
          */}
        <div className="lab-status-row">
          <ExecutionChrome
            state={executionKind}
            view={view}
            validationRefusal={failure?.kind === "refused" ? failure.refusal : null}
            modelNote={modelNoteFromView(view, {
              notModeled: "A continuous Langevin path; only independent steps of a chosen law.",
              showTheCodeHref: `#stc-${id}`,
            })}
          />
        </div>
        <div className="lab-results" {...gate.response}>
          <WalkHistogram snapshot={snapshot} />
          <table {...identity(snapshot)}>
            <caption>Step law and whole-ensemble spread</caption>
            <thead>
              <tr>
                <th scope="col">Quantity</th>
                <th scope="col">Accepted value</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Step variance (μm²)</th>
                <td>
                  <Reading snapshot={snapshot} id="stepSecondMoment" factor={1e12} />
                </td>
              </tr>
              <tr>
                <th scope="row">Step fourth moment (μm⁴)</th>
                <td>
                  <Reading snapshot={snapshot} id="stepFourthMoment" factor={1e24} />
                </td>
              </tr>
              <tr>
                <th scope="row">Diffusion coefficient (μm²/s)</th>
                <td>
                  <Reading snapshot={snapshot} id="diffusionCoefficient" factor={1e12} />
                </td>
              </tr>
              <tr>
                <th scope="row">Sample signed mean (μm)</th>
                <td>
                  <Reading snapshot={snapshot} id="sampleMean" factor={1e6} />
                </td>
              </tr>
              <tr>
                <th scope="row">Sample mean square (μm²)</th>
                <td>
                  <Reading snapshot={snapshot} id="sampleMeanSquare" factor={1e12} />
                </td>
              </tr>
              <tr>
                <th scope="row">Model mean square (μm²)</th>
                <td>
                  <Reading snapshot={snapshot} id="modelMeanSquare" factor={1e12} />
                </td>
              </tr>
              <tr>
                <th scope="row">Model RMS displacement (μm)</th>
                <td>
                  <Reading snapshot={snapshot} id="modelRms" factor={1e6} />
                </td>
              </tr>
            </tbody>
          </table>
          {typeof checkpointNotice !== "string" && (
            <p className="status-line" role="status" aria-live="polite" aria-atomic="true">
              {announcement}
            </p>
          )}
          <p className="accepted-caption">
            Accepted trial: {names[p.kernel]}; seed {p.seed}; {p.walkers} walkers; step RMS{" "}
            {display(p.stepRms, 1e6)} μm; interval {display(p.tau)} s. Observed after {p.n} of{" "}
            {p.runSteps} recorded steps. Elapsed time:{" "}
            <Reading snapshot={snapshot} id="elapsedTime" /> s.
          </p>
          <h3>Two reasons the histogram is not a perfect bell</h3>
          {p.n === 0 ? (
            <p className="notice">
              Before any steps, all walkers are at zero. There is no finite-width Gaussian or
              standardized shape comparison.
            </p>
          ) : (
            <>
              <p>
                For coin and uniform steps, a finite number of steps leaves a{" "}
                <strong>shape gap</strong>, even with infinitely many walkers. Gaussian steps are
                the exception: their sums are Gaussian already. A finite number of walkers adds{" "}
                <strong>sampling variation</strong>. Neither is hidden by renormalizing the
                histogram.
              </p>
              <table {...identity(snapshot)}>
                <caption>Largest cumulative-probability gap, not a visual fit score</caption>
                <tbody>
                  <tr>
                    <th scope="row">Sample-to-Gaussian gap</th>
                    <td>
                      <Reading snapshot={snapshot} id="kolmogorovDistance" />
                    </td>
                  </tr>
                  <tr>
                    <th scope="row">Finite-step shape gap</th>
                    <td>
                      <Reading snapshot={snapshot} id="shapeTerm" />
                    </td>
                  </tr>
                  <tr>
                    <th scope="row">Sampling allowance</th>
                    <td>
                      <Reading snapshot={snapshot} id="samplingTerm" />
                    </td>
                  </tr>
                  <tr>
                    <th scope="row">Shape plus sampling allowance</th>
                    <td>
                      <Reading snapshot={snapshot} id="agreementBound" />
                    </td>
                  </tr>
                </tbody>
              </table>
              <p>
                {scalar(snapshot, "withinBound") === 1
                  ? "This sample is within the declared shape-plus-sampling allowance."
                  : "This sample lies outside the declared shape-plus-sampling allowance; the result is retained, not redrawn."}{" "}
                The sampling allowance has 99.9% coverage for one prespecified comparison under the
                model, not simultaneous coverage over every trial or observation.
              </p>
            </>
          )}
          {p.kernel === "coin" && p.n <= 16 && (
            <details open>
              <summary>Exact coin probabilities after {p.n} steps</summary>
              <table>
                <caption>
                  Binomial counts out of {scalar(snapshot, "coinDenominator")} equally likely paths
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Displacement (μm)</th>
                    <th scope="col">Exact fraction</th>
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: array(snapshot, "coinPositions").length }, (_, i) => {
                    const pos = array(snapshot, "coinPositions").at(i);
                    return (
                      <tr key={`coin-pos-${pos}`}>
                        <th scope="row">{display(pos, 1e6)}</th>
                        <td>
                          {array(snapshot, "coinNumerators").at(i)} /{" "}
                          {scalar(snapshot, "coinDenominator")}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </details>
          )}
          <details>
            <summary>Read the histogram as counts and probabilities</summary>
            <div className="table-scroll">
              <table>
                <caption>
                  Every bin has the same boundaries for all three columns; the last right endpoint
                  is included
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Interval (μm)</th>
                    <th scope="col">Count</th>
                    <th scope="col">Finite-step probability</th>
                    <th scope="col">
                      {p.n === 0 ? "Point-mass probability" : "Gaussian probability"}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: bins.length }, (_, i) => (
                    <tr key={`bin-${edges.at(i)}-${edges.at(i + 1)}`}>
                      <th scope="row">
                        {display(edges.at(i), 1e6)} to {display(edges.at(i + 1), 1e6)}
                      </th>
                      <td>{bins.at(i)}</td>
                      <td>{display(exact.at(i))}</td>
                      <td>{display(gaussian.at(i))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          <WalkPlayback snapshot={snapshot} />
          <PredictGatePanels gate={growthGate} />
          <div {...growthGate.response} data-predict-response-for={BM05_GROWTH_PROMPT}>
            {growthChoice && growthPrompt?.curvePrediction && (
              <WalkPrediction
                snapshot={snapshot}
                choice={growthChoice}
                axes={growthPrompt.curvePrediction}
                onClear={() => growthGate.clear(BM05_GROWTH_PROMPT)}
              />
            )}
            <WalkConvergence snapshot={snapshot} />
          </div>
        </div>
      </div>
      <div {...gate.response}>
        <SessionResultWeave
          session={session}
          binding={BM05_READER_WEAVE}
          suspended={Boolean(failure)}
          announcementsEnabled={gate.open}
          highlightPaper={highlightPaper}
        />
      </div>
      {/* The four readings follow the reader's detail setting, as on every other laboratory: direct
          children of the lab root, which labShell.css's detail rules select. */}
      {readings && (
        <>
          <p data-detail="0">
            <noscript>
              <b className="reading-label">In one breath</b>
            </noscript>
            {withScripts(BM05_CAPTION.r0)}
          </p>
          <p data-detail="1">
            <noscript>
              <b className="reading-label">Full explanation</b>
            </noscript>
            {withScripts(BM05_CAPTION.r1)}
          </p>
          <p data-detail="2" hidden>
            <noscript>
              <b className="reading-label">Every step</b>
            </noscript>
            {withScripts(BM05_CAPTION.r2)}
          </p>
          <LabMargin>{withScripts(BM05_CAPTION.r3)}</LabMargin>
        </>
      )}
      <section className="reading walk-assumptions" {...identity(snapshot)}>
        <h3>Change an assumption, not just a slider</h3>
        <p>
          The next three comparisons are analytical. No biased-coin or Cauchy trajectory is drawn by
          this instrument.
        </p>
        <details open>
          <summary>Remove symmetry: biased left/right jumps</summary>
          <p>
            With right-step probability {display(p.bias)}, the mean step is{" "}
            <Reading snapshot={snapshot} id="biasedMean" factor={1e6} /> μm. Drift speed is{" "}
            <Reading snapshot={snapshot} id="biasedDrift" factor={1e6} /> μm/s. The
            centered-variance coefficient is{" "}
            <Reading snapshot={snapshot} id="biasedCenteredDiffusion" factor={1e12} /> μm²/s.
          </p>
          <p>
            <Reading snapshot={snapshot} id="biasedDiffusion" factor={1e12} />
            {p.bias === 0.5
              ? " μm²/s: at equal left/right probabilities the symmetry condition is restored."
              : ""}
          </p>
          <button
            type="button"
            className="secondary"
            disabled={!ready}
            onClick={() => apply({ ...p, bias: p.bias === 0.5 ? 0.6 : 0.5 })}
          >
            {p.bias === 0.5 ? "Compare a biased coin" : "Restore equal left/right probability"}
          </button>
        </details>
        <details>
          <summary>Remove finite variance: Cauchy steps</summary>
          <p>
            <Reading snapshot={snapshot} id="cauchyDiffusion" />
          </p>
          <p>
            That failure belongs to the pure-diffusion argument, not to the existence of a
            mathematical Cauchy walk. This preview does not simulate that different transport law.
          </p>
        </details>
        <details>
          <summary>Shrink the interval: what must stay fixed?</summary>
          <p>
            <Reading snapshot={snapshot} id="continuumLimit" />
          </p>
          <div className="table-scroll">
            <table>
              <caption>Two limiting procedures, calculated from the accepted step scale</caption>
              <thead>
                <tr>
                  <th scope="col">Interval (s)</th>
                  <th scope="col">Keep step fixed: coefficient (μm²/s)</th>
                  <th scope="col">Reduce step RMS to (μm)</th>
                  <th scope="col">Keep ratio fixed: coefficient (μm²/s)</th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: intervals.length }, (_, i) => (
                  <tr key={`interval-${intervals.at(i)}`}>
                    <th scope="row">{display(intervals.at(i))}</th>
                    <td>{display(fixed.at(i), 1e12)}</td>
                    <td>{display(scales.at(i), 1e6)}</td>
                    <td>{display(ratios.at(i), 1e12)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        <details>
          <summary>Model, trial identity, and numerical limits</summary>
          <p>
            Independent symmetric steps with finite variance are assumed. The fixed jumps are a
            mathematical bridge, not a microscopic theory of tracer collisions. Real tracers need a
            justified coarse-graining time before independence can be assumed. The three step laws
            are matched by variance, not fourth moment.
          </p>
          <p>
            Twenty traces and a bounded set of all-walker checkpoints are retained. A cached
            observation reads its checkpoint; another observation replays identical counter-indexed
            draws. Neither creates a different realization. This accepted calculation used{" "}
            <Reading snapshot={snapshot} id="requestDraws" /> random draws, including{" "}
            <Reading snapshot={snapshot} id="replayedDraws" /> replayed draws. The full trial
            identifies <Reading snapshot={snapshot} id="recordingDraws" /> draws and currently
            retains <Reading snapshot={snapshot} id="retainedBytes" /> bytes.
          </p>
          <p>
            The work ceiling is five million walker-steps and the private-recording ceiling is eight
            MiB. The uniform finite-step shape calculation is bounded to 400 observed steps. Its
            numerical result is not an interval-arithmetic enclosure.{" "}
            {drawnByFrankenSim
              ? `${FRANKENSIM_NORMALS_ENGINE_SENTENCE} The site's code sums the steps and computes every statistic; its normals agree with the host's within 64 ulps, not bitwise.`
              : "Gaussian draws use the host calculation; cross-engine bitwise parity and FrankenSim WASM conformance are not claimed."}
          </p>
          <p>
            These are model calculations, not experimental evidence. Historical constants and the
            full control-tape format remain in preparation.
          </p>
          <ShowTheCode
            instrumentId="bm-05"
            listings={getKernelListingsForInstrument("bm-05")}
            snapshotSourceDigest={example.snapshotFunctionHash}
            producedCurrentSnapshot={true}
            snapshotFunctionName={example.snapshotFunctionName}
            uid={`stc-${id}`}
          />
        </details>
      </section>
    </section>
  );
}
export function WalkComparison({ example }: { example: PreparedBm05Example }) {
  const [second, setSecond] = useState(false);
  return (
    <>
      <WalkLab example={example} />
      <div className="actions">
        <button type="button" className="secondary" onClick={() => setSecond(!second)}>
          {second ? "Close second walk laboratory" : "Open an independent walk laboratory"}
        </button>
      </div>
      {second && <WalkLab example={example} title="A separate walk trial" readings={false} />}
    </>
  );
}
