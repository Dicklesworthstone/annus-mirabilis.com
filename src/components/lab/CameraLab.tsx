"use client";
import {
  type FormEvent,
  type SetStateAction,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { getKernelListingsForInstrument } from "../../content/kernel/listings.ts";
import { createBm08BrowserChannel } from "../../experiments/bm08/browser.ts";
import {
  type CameraDraft,
  fromCameraDraft,
  toCameraDraft,
} from "../../experiments/bm08/controls.ts";
import { BM08_CAPTION, type Bm08Parameters } from "../../experiments/bm08/definition.ts";
import { cameraObservationCsv } from "../../experiments/bm08/export.ts";
import { decodeBm08Settings } from "../../experiments/bm08/permalink.ts";
import { createBm08Session, type PreparedBm08Example } from "../../experiments/bm08/session.ts";
import { createBm08TapeBinding, createBm08WalkthroughTarget } from "../../experiments/bm08/tape.ts";
import { ExecutionChrome } from "../../experiments/labels/ExecutionChrome.tsx";
import { modelNoteFromView } from "../../experiments/labels/modelNoteData.ts";
import { executionLabelAttributes } from "../../experiments/labels/resultAttributes.ts";
import { useLaboratoryVisibility } from "../../experiments/lifecycle/useLaboratoryVisibility.ts";
import { LabTapeLink, useWorkerTapeLink } from "../../experiments/permalink/LabTapeLink.tsx";
import {
  type ApplyFailure,
  applyFailure,
  failureCode,
  failureFromThrown,
} from "../../experiments/results/applyFailure.ts";
import { refusalSentence } from "../../experiments/results/refusalSentence.ts";
import { instrumentRootAttributes } from "../../experiments/store/identityAttributes.ts";
import { useRetainedSession } from "../../experiments/store/retainedSession.tsx";
import { useInstrumentView } from "../../experiments/store/useExperimentSnapshot.ts";
import {
  useWorkerReaderRecovery,
  WorkerReaderRecoveryNotice,
} from "../../experiments/store/useWorkerReaderRecovery.tsx";
import { createWorkerReaderCheckpointBinding } from "../../experiments/store/workerReaderCheckpoint.ts";
import { PREDICT_PROMPTS } from "../../generated/predict-prompts.ts";
import { AcceptedEvidenceWorkbench } from "../../reasoning/infer/AcceptedEvidenceWorkbench.tsx";
import type { WorkerChannel } from "../../workers/scheduler/hostScheduler.ts";
import { CameraMomentTable } from "./CameraMomentTable.tsx";
import { CameraCoverage, CameraPath, CameraSpeed } from "./CameraPlots.tsx";
import { InferenceInterval as Interval, InferenceValue as Value } from "./InferencePlots.tsx";
import { KEPT_RESULT } from "./keptResult.ts";
import { LabMargin } from "./LabMargin.tsx";
import { PredictGatePanels, usePredictGate, withPredictions } from "./PredictGate.tsx";
import { array, display, identity, scalar } from "./presentation.ts";
import { SEED_MAX_READABLE, SeedHelp } from "./SeedHelp.tsx";
import { ShowTheCode } from "./ShowTheCode.tsx";
import { withScripts } from "./subscripts.tsx";

// The manifest's prompt (scripts/generate-predict-prompts.mjs), one stable array for the gate.
const BM08_PROMPTS = PREDICT_PROMPTS["bm-08"] ?? [];

export function CameraLab({
  example,
  title = "What did the camera change?",
  readings = true,
  instanceId,
  restoreFromLocation = true,
  workerFactory = createBm08BrowserChannel,
}: {
  example: PreparedBm08Example;
  title?: string;
  instanceId?: string | undefined;
  restoreFromLocation?: boolean | undefined;
  /** False for the optional second laboratory, so the page carries the caption readings once. */
  readings?: boolean;
  workerFactory?: (() => WorkerChannel) | undefined;
}) {
  const id = useId();
  const workerTape = useMemo(
    () => createBm08TapeBinding(example, workerFactory),
    [example, workerFactory],
  );
  const readerCheckpoint = useMemo(
    () => createWorkerReaderCheckpointBinding(workerTape),
    [workerTape],
  );
  const retainedIdentity = {
    experimentId: "bm-08",
    instanceId: instanceId ?? `bm08-${id}`,
    sourceDigest: example.sourceDigest,
  };
  const session = useRetainedSession(
    retainedIdentity,
    (retainedId) => createBm08Session(retainedId, example, workerFactory),
    readerCheckpoint,
  );
  const region = useLaboratoryVisibility(session);
  // Predict mode (am-inst-predict-mode-ti7m): the result waits for the reader's answer.
  const gate = usePredictGate("bm-08", BM08_PROMPTS);
  const view = useInstrumentView(session);
  const [draft, setDraftState] = useState(() => toCameraDraft(session.acceptedParameters())),
    [ready, setReady] = useState(false),
    [dirty, setDirty] = useState(false),
    /**
     * The typed failure of the last apply, NOT a string (am-ig23).
     *
     * This was `useState("")` holding `String(r.refusal.details?.requirements ?? r.refusal.message)`, which
     * is the sentence and nothing else. The code, the ranked repairs and the staleness marking were all
     * lost at that assignment, while the same component renders all three correctly for a WORKER refusal a
     * few hundred lines below. Keeping the refusal lets both paths reach one surface.
     */
    [failure, setFailure] = useState<ApplyFailure | null>(null),
    [note, setNote] = useState("");
  const draftRevision = useRef(0);
  const walkthroughDraftRevision = useRef(0);
  const setDraft = useCallback((next: SetStateAction<CameraDraft>) => {
    draftRevision.current++;
    setDraftState(next);
  }, []);
  const workerWalkthrough = useMemo(
    () =>
      createBm08WalkthroughTarget(
        workerTape,
        session,
        (parameters) => {
          if (draftRevision.current !== walkthroughDraftRevision.current) {
            setNote(
              "The checkpoint result is ready. Your newer entries are still in the form; apply them when ready.",
            );
            return;
          }
          setDraftState(toCameraDraft(parameters));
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
    retainedIdentity,
    readerCheckpoint,
    session,
    workerWalkthrough,
  );
  // A shared ?tape= link puts its settings in the form and starts no worker; Apply runs them.
  // Read here, above the early return below, from the accepted snapshot itself. It carries no
  // coverage experiments, as the older link did not: a reader runs those deliberately.
  const acceptedParameters = (view.accepted ?? session.getServerSnapshot().accepted)?.parameters;
  const shareable = useMemo(
    () => (acceptedParameters ? { ...acceptedParameters, coverageTrials: 0 } : undefined),
    [acceptedParameters],
  );
  const tapeLink = useWorkerTapeLink(
    workerTape,
    session,
    shareable,
    true,
    (settings) => {
      setDraft(toCameraDraft(settings as unknown as Bm08Parameters));
      setDirty(true);
    },
    workerWalkthrough,
    draftRevision,
    { restoreFromLocation },
  );
  useEffect(() => {
    setReady(true);
    const link = decodeBm08Settings(restoreFromLocation ? window.location.search : "");
    if (link.kind === "settings") {
      setDraft(toCameraDraft(link.parameters));
      setDirty(true);
      setNote(
        "Shared camera settings are loaded as a draft. Apply them explicitly; the static example has not changed and no worker has started.",
      );
    } else if (link.kind === "invalid") setNote(link.message);
    return () => session.disconnect();
  }, [session, restoreFromLocation, setDraft]);
  const serverAccepted = session.getServerSnapshot().accepted;
  const snapshot = view.accepted ?? serverAccepted;
  if (!snapshot) return null;
  const p = snapshot.parameters as Bm08Parameters;
  const isStatic = snapshot === serverAccepted;
  function edit(key: keyof CameraDraft, text: string) {
    setDraft((d) => ({ ...d, [key]: text }));
    setDirty(true);
  }
  function apply(settings: Bm08Parameters) {
    const r = session.apply(settings);
    const failed = applyFailure(r);
    if (failed) {
      setFailure(failed);
      return;
    }
    setDraft(toCameraDraft(settings));
    setDirty(false);
    setFailure(null);
    setNote("");
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      apply({ ...fromCameraDraft(draft), coverageTrials: 0 });
    } catch (e) {
      // A ParameterRefusalError carries the whole refusal through the throw, so the typed surface above
      // gets its code and its repairs instead of a sentence (am-ig23).
      setFailure(failureFromThrown(e, "Check the camera settings."));
    }
  }
  function newTrial() {
    try {
      const seed = crypto.getRandomValues(new Uint32Array(2));
      const high = seed[0] ?? 0;
      const low = seed[1] ?? 0;
      apply({
        ...p,
        seed: ((BigInt(high) << 32n) | BigInt(low)).toString(),
        coverageTrials: 0,
      });
    } catch (e) {
      setFailure(
        failureFromThrown(
          e,
          `Type a physical seed of your own to start a new path: any whole number from 0 to ${SEED_MAX_READABLE}.`,
        ),
      );
    }
  }
  function exportFrames() {
    if (!snapshot) return;
    const url = URL.createObjectURL(
      new Blob([cameraObservationCsv(snapshot, example.sourceDigest)], {
        type: "text/csv;charset=utf-8",
      }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `bm08-camera-${p.seed}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  // What the same seed brings back, for each of the three seeds (SeedHelp.tsx).
  const seedReplays: Partial<Record<keyof CameraDraft, string>> = {
    seed: "physical path",
    noiseSeed: "camera noise",
    clickSeed: "stationary clicks",
  };
  const field = (key: keyof CameraDraft, label: string) => {
    const replays = seedReplays[key];
    return (
      <div className="input-field">
        <label key={key} htmlFor={`${id}-${key}`}>
          {label}
        </label>
        <input
          id={`${id}-${key}`}
          name={key}
          type="text"
          inputMode={key.endsWith("Seed") || key === "seed" ? "numeric" : "decimal"}
          aria-describedby={replays ? `${id}-${key}-help` : undefined}
          value={draft[key]}
          onChange={(e) => edit(key, e.target.value)}
        />
        {replays ? <SeedHelp id={`${id}-${key}-help`} replays={replays} /> : null}
      </div>
    );
  };
  const checkpointNotice =
    view.status === "unavailable" ? view.outcome?.details?.checkpointNotice : null;
  const status = view.pending
    ? "Calculating. Every displayed value still belongs to the accepted camera settings."
    : view.status === "refused"
      ? "Request refused. The accepted path, observations and estimates are unchanged."
      : view.status === "unavailable"
        ? `${view.outcome?.message ?? "Execution unavailable."} Accepted observations remain readable.`
        : view.status === "paused"
          ? "Calculation stopped. Accepted observations are unchanged."
          : isStatic
            ? "Static worked example. No calculation has started in this browser."
            : `Accepted ${p.M + 1} camera frames. ${scalar(snapshot, "reusedRecording") ? "The retained latent path was reused." : "A latent path was recorded."}`;
  const times = array(snapshot, "times"),
    observed = array(snapshot, "positions"),
    latent = array(snapshot, "idealPositions"),
    blurred = array(snapshot, "blurredPositions"),
    clicks = array(snapshot, "stationaryClicks"),
    speedTimes = array(snapshot, "speedTimes");
  const coordColumns = [
    { name: "x", axis: 0 },
    { name: "y", axis: 1 },
  ].slice(0, p.d);
  const clickRows = Array.from({ length: p.clicks }, (_, i) => ({
    clickNumber: i + 1,
    offset: i * p.d,
  }));
  const frameRows = Array.from({ length: times.length }, (_, i) => ({
    frameNumber: i + 1,
    time: times.at(i) ?? 0,
    offset: i * p.d,
  }));
  const speedColumns = [
    { key: "idealSpeeds", factor: 1e6 },
    { key: "cameraSpeeds", factor: 1e6 },
    { key: "speedRatios", factor: 1 },
  ] as const;
  const speedRows = Array.from({ length: 6 }, (_, i) => ({
    rowKey: `speed-row-${i + 1}`,
    time: speedTimes.at(i) ?? 0,
    offset: i,
  }));
  return (
    <section
      ref={region}
      className="laboratory camera-lab"
      aria-labelledby={`${id}-title`}
      data-instrument-id="bm-08"
      {...identity(snapshot)}
      {...instrumentRootAttributes(view)}
      {...executionLabelAttributes(isStatic ? "static-example" : "host-accepted")}
      data-recording-draws={scalar(snapshot, "recordingDraws")}
      data-request-draws={scalar(snapshot, "requestDraws")}
      data-measurement-draws={scalar(snapshot, "measurementDraws")}
      data-coverage-draws={scalar(snapshot, "coverageDraws")}
      data-latent-witness={array(snapshot, "latentWitness").copy().join(",")}
    >
      <header className="lab-heading">
        <div>
          <p className="eyebrow">Observe, then infer</p>
          <h2 id={`${id}-title`}>{title}</h2>
        </div>
      </header>
      <noscript>
        <p className="notice">
          JavaScript is off. The calculated observations, estimator comparison, model predictions
          and explanation remain readable. Changing the camera requires JavaScript.
        </p>
      </noscript>
      <WorkerReaderRecoveryNotice recovery={readerRecovery} />
      <PredictGatePanels gate={gate} />
      <div className="lab-columns">
        <div>
          <form onSubmit={submit} noValidate>
            <fieldset disabled={!ready}>
              <legend>1 · Re-observe the same path</legend>
              <div className="input-grid">
                {field("M", "Displacements (3–1000)")}
                <div className="input-field">
                  <label htmlFor={`${id}-dt`}>Frame spacing (s)</label>
                  <select
                    id={`${id}-dt`}
                    name="dt"
                    value={draft.dt}
                    onChange={(e) => edit("dt", e.target.value)}
                  >
                    {[1, 2, 3, 4].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="input-field">
                  <label htmlFor={`${id}-d`}>Observed coordinates</label>
                  <select
                    id={`${id}-d`}
                    name="d"
                    value={draft.d}
                    onChange={(e) => edit("d", e.target.value)}
                  >
                    <option value="1">One: x</option>
                    <option value="2">Two: x and y</option>
                  </select>
                </div>
                {field("exposure", "Uniform exposure (s; multiples of 0.25)")}
                {field("sigma", "Localization standard deviation (μm)")}
                {field("stageDrift", "Stage drift in x (μm/s)")}
                {field("noiseSeed", "Camera-noise seed")}
              </div>
              <p className="fine">
                Exposure starts at each frame time and cannot exceed the spacing. Noise, stage
                drift, coordinates and frame selection leave the retained physical path unchanged.
              </p>
            </fieldset>
            <fieldset disabled={!ready}>
              <legend>2 · Declare what is known about noise</legend>
              <div className="input-grid">
                <div className="input-field">
                  <label className="wide" htmlFor={`${id}-noiseMethod`}>
                    Pair-interval noise procedure
                  </label>
                  <select
                    id={`${id}-noiseMethod`}
                    name="noiseMethod"
                    value={draft.noiseMethod}
                    onChange={(e) => edit("noiseMethod", e.target.value)}
                  >
                    <option value="stationary">
                      Estimate from independent stationary-feature clicks
                    </option>
                    <option value="known">
                      Declare the synthetic noise variance exactly known
                    </option>
                  </select>
                </div>
                {field("clicks", "Stationary clicks (5–200)")}
                {field("clickSeed", "Stationary-click seed")}
                {field("coverage", "Target interval coverage (%)")}
              </div>
              <p className="fine">
                Changing the statistical procedure alone reuses the same observations. Stationary
                clicks have independent errors and an unknown constant feature location; they are
                not clicks on the moving particle.
              </p>
            </fieldset>
            <details className="experiment-settings">
              <summary>3 · Change the physical setup</summary>
              <fieldset disabled={!ready}>
                <legend>These changes start a new physical run</legend>
                <div className="input-grid">
                  {field("D", "Generating diffusivity (μm²/s)")}
                  {field("flowDrift", "Fluid drift in x (μm/s)")}
                  {field("seed", "Physical seed")}
                </div>
                <p className="fine">
                  Fluid drift belongs to the physical path. Stage drift belongs to the measurement.
                  Either produces apparent drift, but only the first changes this recording.
                </p>
              </fieldset>
            </details>
            <div className="actions">
              <button disabled={!ready} type="submit">
                Apply camera settings
              </button>
              <button
                disabled={!ready || !view.pending}
                type="button"
                className="secondary"
                onClick={() => session.stop()}
              >
                Stop calculation
              </button>
            </div>
            {dirty && (
              <p className="fine">
                Unapplied draft. The graphs and tables still describe the accepted settings.
              </p>
            )}
            {failure && (
              /**
               * THE TYPED SURFACE, for a refusal raised while validating the form (am-ig23).
               *
               * This was `<p className="notice error" role="alert">{error} {KEPT_RESULT}</p>` with no
               * `data-refusal-code` and no repairs, while the worker-refusal surface below carried both. A
               * reader entering an exposure of 0.3 s got the right sentence and no offer of the nearest
               * admissible value, and no gate could find the code `off-replay-grid` anywhere on the page.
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
          </form>
          <div className="actions camera-presets">
            <button
              type="button"
              disabled={!ready}
              className="secondary"
              onClick={() =>
                apply({ ...p, sigma: 0, exposure: 0, stageDrift: 0, coverageTrials: 0 })
              }
            >
              No camera error · same path
            </button>
            <button
              type="button"
              disabled={!ready}
              className="secondary"
              onClick={() =>
                apply({ ...p, sigma: 0.4e-6, exposure: 0, stageDrift: 0, coverageTrials: 0 })
              }
            >
              Noise only · same path
            </button>
            <button
              type="button"
              disabled={!ready}
              className="secondary"
              onClick={() =>
                apply({ ...p, sigma: 0, exposure: p.dt, stageDrift: 0, coverageTrials: 0 })
              }
            >
              Exposure only · same path
            </button>
            <button
              type="button"
              disabled={!ready}
              className="secondary"
              onClick={() => apply({ ...p, stageDrift: 0.5e-6, coverageTrials: 0 })}
            >
              Add stage drift · same path
            </button>
          </div>
          <p className="fine">
            Comparisons use accepted settings, not unfinished drafts. Reset stage drift with a
            camera-error comparison; fluid drift remains an explicit physical input.
          </p>
          <div className="actions">
            <button type="button" disabled={!ready} className="secondary" onClick={newTrial}>
              New independent physical trial
            </button>
            <button type="button" disabled={!ready} className="secondary" onClick={exportFrames}>
              Download accepted camera frames
            </button>
          </div>
          {note && <p className="notice">{note}</p>}
          <LabTapeLink
            link={withPredictions(tapeLink, gate)}
            workerWalkthrough={workerWalkthrough}
            sharePath="/lab/bm-08/"
          />
        </div>
        {/*
            OUTSIDE THE PREDICT GATE, BECAUSE A HIDDEN LABEL IS NOT A LABEL (am-ig23).
            This block sat inside `div.lab-results`, which `html[data-detail] [data-predict-response="awaiting"]`
            gives `display: none` while a prediction is armed. That is right for the response plot, which
            AGENTS.md says must be hidden "before the first change". It is wrong for a refusal: measured on the
            built export, the repair button was in the DOM with its only hiding ancestor the gated region, so a
            reader who entered an inadmissible value saw nothing happen at all. A descendant cannot un-hide
            itself from an ancestor's display:none, so the structure has to change rather than the CSS.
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
          <div className="notice error" aria-live="polite" data-refusal-code={view.refusal.code}>
            <p>{refusalSentence(view.refusal)}</p>
            {view.refusal.rankedRepairs.map((repair) => {
              const action = repair.action;
              if (!action) return null;
              const requestedParams =
                (view.requested?.parameters as Bm08Parameters | undefined) ?? p;
              return (
                <button
                  key={`${action.parameterId}-${repair.label}`}
                  type="button"
                  className="secondary"
                  onClick={() =>
                    apply({
                      ...requestedParams,
                      [action.parameterId]: action.value,
                    })
                  }
                >
                  {repair.label}
                </button>
              );
            })}
            <button type="button" className="secondary" onClick={() => apply(p)}>
              Restore accepted settings
            </button>
          </div>
        )}
        {/*
            THE STALENESS MARKING, OUT OF THE PREDICT GATE WITH THE REASON IT BELONGS TO (am-ig23).

            The notices above were lifted out of `div.lab-results` so a refused reader is told WHY. This
            row was not, so the same reader was told why and NOT told that the numbers still on screen
            are from the previous settings - two thirds of a museum label. Driven in Chromium: the check
            waited 63 times on `[data-currency-state="refused"][data-refusal-code="off-replay-grid"]`
            and each time the locator resolved to a HIDDEN element.

            Measured across all 33 laboratories before moving it: 27 render an execution chrome and
            exactly TWO - this one and bm-05 - had it inside a gated region, because those two spread
            `gate.response` on the whole results region while the other 25 gate the response-showing
            children (bm-01's histogram and table, lq-08's plot). So this is two labs disagreeing with a
            settled convention, not a reader-facing choice: the execution label, the currency and the
            model note are what a reader needs in order to PREDICT well, and they say nothing about what
            the response is.
          */}
        <div className="lab-status-row">
          <ExecutionChrome
            state={isStatic ? "static-example" : "host-accepted"}
            view={view}
            validationRefusal={failure?.kind === "refused" ? failure.refusal : null}
            modelNote={modelNoteFromView(view, {
              notModeled:
                "Higher-order optical aberrations; only uniform exposure blur and Gaussian localization error.",
            })}
          />
        </div>
        <div className="lab-results camera-results" {...gate.response}>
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
          <CameraPath snapshot={snapshot} />
          <h3>Four estimates, different assumptions</h3>
          <table>
            <caption>Accepted diffusivity estimates (μm²/s)</caption>
            <tbody>
              {(
                [
                  ["Generating value", "modelDiffusion"],
                  ["Ignore camera error and drift", "naiveD"],
                  ["Fit drift, but ignore camera error", "centeredD"],
                  ["Covariance estimate; known synthetic drift removed", "covarianceD"],
                  ["Disjoint pairs; noise and exposure corrected", "pairD"],
                ] as const
              ).map(([label, key]) => (
                <tr key={key}>
                  <th scope="row">{label}</th>
                  <td>
                    <Value snapshot={snapshot} id={key} factor={1e12} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {typeof checkpointNotice !== "string" && (
            <p className="status-line" role="status" aria-live="polite" aria-atomic="true">
              {status}
            </p>
          )}
          <p className="accepted-caption">
            Accepted physical seed {p.seed}; D = {display(p.D, 1e12)} μm²/s; {p.M + 1} frames in{" "}
            {p.d} coordinate{p.d === 1 ? "" : "s"}; spacing {display(p.dt)} s; exposure{" "}
            {display(p.exposure)} s; localization error {display(p.sigma, 1e6)} μm. Stage drift{" "}
            {display(p.stageDrift, 1e6)} μm/s; fluid drift {display(p.flowDrift, 1e6)} μm/s.
          </p>
          <p className="fine">
            The covariance estimate uses the explicitly known synthetic drift, not a secretly fitted
            mean. It has no general confidence interval here. The pair procedure fits drift within
            its disjoint pairs and does not use generating D. Negative unconstrained estimates
            remain visible as diagnostics.
          </p>
          <h3>Which intervals are actually valid?</h3>
          <div className="camera-intervals">
            <h4>Ignoring the camera and drift</h4>
            <p>
              <Interval snapshot={snapshot} id="naiveInterval" factor={1e12} />
            </p>
            <h4>Fitting drift only</h4>
            <p>
              <Interval snapshot={snapshot} id="centeredInterval" factor={1e12} />
            </p>
            <h4>Disjoint pairs, with a camera model</h4>
            <p className="camera-pair-result">
              <Interval snapshot={snapshot} id="pairInterval" factor={1e12} />
            </p>
            <p>
              {display(p.coverage, 100)}% target coverage; μm²/s.{" "}
              {p.noiseMethod === "known"
                ? "Exact Gaussian model procedure conditional on the declared synthetic noise variance."
                : "Conservative procedure combining stationary-click noise uncertainty with disjoint-pair variance uncertainty."}
            </p>
            <p className="fine">
              <Value snapshot={snapshot} id="pairCount" /> disjoint pairs;{" "}
              <Value snapshot={snapshot} id="pairDegrees" /> residual degrees of freedom.{" "}
              {scalar(snapshot, "pairLowerClipped")
                ? "The set was intersected with nonnegative diffusivity. A boundary value is not evidence of zero diffusion."
                : ""}
            </p>
          </div>
        </div>
      </div>
      {/* The how-to follows the instrument; above it, it came between a phone's heading and the result. */}
      <div {...gate.response}>
        <AcceptedEvidenceWorkbench
          snapshot={snapshot}
          sourceDigest={example.sourceDigest}
          ready={ready && gate.open}
        />
      </div>
      <p>
        A noisy image is not a new physical trajectory. Keep one wandering particle and change how
        it is observed. Then compare the estimates that ignore camera error with a procedure that
        accounts for it.
      </p>
      {/* This section and the next answer the prompt (the neighbouring steps' correlation, the
          naive D, the apparent spread), so they wait with the results. The coverage run below
          does not, and its button stays. */}
      <section className="grid-result camera-results" {...gate.response}>
        <h3>Look for the camera’s fingerprint</h3>
        <p>
          Neighboring displacements share a localization error with opposite signs. Exposure
          averaging creates a different correlation. A variance alone cannot distinguish these
          effects.
        </p>
        <CameraMomentTable snapshot={snapshot} />
        <p className="fine">
          The last column is a large-sample MA(1) approximation for the moment estimates, not a
          confidence interval for D. It is particularly unreliable for very small samples. Expected
          naive D under this camera:{" "}
          <Value snapshot={snapshot} id="naiveExpectation" factor={1e12} /> μm²/s.
        </p>
        <details>
          <summary>Inspect stationary clicks and inferred noise</summary>
          <p>
            Stationary-click variance:{" "}
            <Value snapshot={snapshot} id="stationaryNoiseVariance" factor={1e12} /> μm².
            Covariance-based noise estimate:{" "}
            <Value snapshot={snapshot} id="covarianceNoiseVariance" factor={1e12} /> μm². Noise
            bounds used by the pair procedure:{" "}
            <Interval snapshot={snapshot} id="noiseInterval" factor={1e12} /> μm². In exact-noise
            mode the two bounds are the declared value; otherwise they consume half the allowed
            error probability.
          </p>
          <div className="table-scroll">
            <table>
              <caption>Independent stationary-feature positions (μm)</caption>
              <thead>
                <tr>
                  <th scope="col">Click</th>
                  {coordColumns.map((col) => (
                    <th key={`coord-header-${col.name}`} scope="col">
                      {col.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {clickRows.map((row) => (
                  <tr key={`stationary-click-${row.clickNumber}`}>
                    <th scope="row">{row.clickNumber}</th>
                    {coordColumns.map((col) => (
                      <td key={`click-val-${col.name}`}>
                        {display(clicks.at(row.offset + col.axis) ?? 0, 1e6)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        <details>
          <summary>Read all accepted frame positions</summary>
          <div className="table-scroll">
            <table data-camera-frames>
              <caption>
                Every selected coordinate; exposure-start time in seconds, positions in μm
              </caption>
              <thead>
                <tr>
                  <th scope="col">Start</th>
                  <th scope="col">Coordinate</th>
                  <th scope="col">Latent start</th>
                  <th scope="col">Exposure average</th>
                  <th scope="col">Camera position</th>
                </tr>
              </thead>
              <tbody>
                {frameRows.flatMap((frame) =>
                  coordColumns.map((col) => (
                    <tr key={`frame-${frame.frameNumber}-${col.name}`}>
                      <th scope="row">{display(frame.time)}</th>
                      <td>{col.name}</td>
                      <td>{display(latent.at(frame.offset + col.axis) ?? 0, 1e6)}</td>
                      <td>{display(blurred.at(frame.offset + col.axis) ?? 0, 1e6)}</td>
                      <td>{display(observed.at(frame.offset + col.axis) ?? 0, 1e6)}</td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
        </details>
      </section>
      <section className="grid-result camera-results" {...gate.response}>
        <h3>Faster pictures need not reveal a physical speed</h3>
        <p>
          This separate analytical comparison holds the accepted diffusivity and localization error
          fixed, sets exposure to zero, and varies a hypothetical observation interval. It does not
          create extra frames on the retained quarter-second grid. Neither curve is an instantaneous
          velocity.
        </p>
        <CameraSpeed snapshot={snapshot} />
        <p>
          Noise-only crossover interval: <Value snapshot={snapshot} id="speedCrossover" /> s. At
          positive exposure, blur also changes the spread; that is not part of this zero-exposure
          comparison.
        </p>
        <table>
          <caption>Analytical zero-exposure comparison, not additional sampled data</caption>
          <thead>
            <tr>
              <th scope="col">Spacing (s)</th>
              <th scope="col">Ideal (μm/s)</th>
              <th scope="col">With noise (μm/s)</th>
              <th scope="col">Ratio</th>
            </tr>
          </thead>
          <tbody>
            {speedRows.map((row) => (
              <tr key={row.rowKey}>
                <th scope="row">{display(row.time)}</th>
                {speedColumns.map((col) => (
                  <td key={col.key}>
                    {display(array(snapshot, col.key).at(row.offset) ?? 0, col.factor)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="grid-result camera-results">
        <h3>Does the interval procedure cover the generating value?</h3>
        <p>
          Compare 100 other hypothetical paths under the same physical and camera settings. The
          dashed comparison deliberately applies the naive formula even where it is invalid; a
          pleasing interval is not evidence that its assumptions hold.
        </p>
        <div className="actions">
          <button
            type="button"
            disabled={!ready || view.pending}
            onClick={() => apply({ ...p, coverageTrials: 100 })}
          >
            Run 100 camera experiments
          </button>
          <button
            type="button"
            disabled={!ready || view.pending || p.coverageTrials === 0}
            className="secondary"
            onClick={() => apply({ ...p, coverageTrials: 0 })}
          >
            Hide repeated experiments
          </button>
        </div>
        {p.coverageTrials > 0 && (
          <p className="camera-coverage-counts">
            Naive covers: <Value snapshot={snapshot} id="coverageNaiveCount" /> / {p.coverageTrials}
            . Noise-aware pairs cover: <Value snapshot={snapshot} id="coveragePairCount" /> /{" "}
            {p.coverageTrials}. Empty pair sets:{" "}
            <Value snapshot={snapshot} id="coverageEmptyCount" />.
          </p>
        )}
        <CameraCoverage snapshot={snapshot} />
        <p className="fine">
          Every trial, including misses and empty sets, is retained. Changing the noise procedure
          reuses the same hypothetical identities. The primary path and camera observations are not
          replaced. A realized coverage fraction need not equal the target.
        </p>
      </section>
      <details className="camera-provenance">
        <summary>Accepted identity, random streams and limits</summary>
        <p>
          Computed by the host reference evaluator <code>inference.bm08</code>.
        </p>
        <p>
          Retained path and bridge draws: <Value snapshot={snapshot} id="recordingDraws" />. New
          latent work for this request: <Value snapshot={snapshot} id="requestDraws" />.
          Camera/click stream evaluations: <Value snapshot={snapshot} id="measurementDraws" />.
          Hypothetical experiment draws: <Value snapshot={snapshot} id="coverageDraws" />. Retained
          latent bytes: <Value snapshot={snapshot} id="retainedBytes" />.
        </p>
        <p className="fine">
          Source identity: <code>{example.sourceDigest}</code>. Two latent coordinates and exact
          Brownian subinterval averages are retained on 4,112 quarter-second intervals. Frame errors
          have separate timestamp-indexed streams. Remeasurement may evaluate the same noise draws
          again; it does not create a new latent trajectory. No irregular timing, overlapping
          exposure, censoring, empirical import or arbitrary camera likelihood is admitted. This is
          host arithmetic, not audited WASM or historical evidence.
        </p>
      </details>

      {/* The four readings follow the reader's detail setting, as on every other laboratory: direct
          children of the lab root, which labShell.css's detail rules select. */}
      {readings && (
        <>
          <p data-detail="0">
            <noscript>
              <b className="reading-label">In one breath</b>
            </noscript>
            {withScripts(BM08_CAPTION.r0)}
          </p>
          <p data-detail="1">
            <noscript>
              <b className="reading-label">Full explanation</b>
            </noscript>
            {withScripts(BM08_CAPTION.r1)}
          </p>
          <p data-detail="2" hidden>
            <noscript>
              <b className="reading-label">Every step</b>
            </noscript>
            {withScripts(BM08_CAPTION.r2)}
          </p>
          <LabMargin>{withScripts(BM08_CAPTION.r3)}</LabMargin>
        </>
      )}
      {/* The reader can read the evaluator that produced these numbers (am-f3e4). Outside the
          readings fragment above, so it is there whether or not the readings are. */}
      <ShowTheCode instrumentId="bm-08" listings={getKernelListingsForInstrument("bm-08")} />
    </section>
  );
}
export function CameraComparison({ example }: { example: PreparedBm08Example }) {
  const [second, setSecond] = useState(false);
  return (
    <>
      <CameraLab example={example} />
      <div className="comparison-toggle">
        <button type="button" className="secondary" onClick={() => setSecond((v) => !v)}>
          {second ? "Close the second camera" : "Open a separate camera laboratory"}
        </button>
        <p>Each placement has its own accepted settings, worker and observations.</p>
      </div>
      {second && (
        <CameraLab example={example} title="A separately controlled camera" readings={false} />
      )}
    </>
  );
}
