"use client";
import { type FormEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { getKernelListingsForInstrument } from "../../content/kernel/listings.ts";
import { useInvestigationWitness } from "../../discovery/investigation/context.tsx";
import { createBm04BrowserChannel } from "../../experiments/bm04/browser.ts";
import { BM04_FIELDS, fromBm04Draft, toBm04Draft } from "../../experiments/bm04/controls.ts";
import { bm04DataCsv } from "../../experiments/bm04/dataExport.ts";
import {
  BM04_CAPTION,
  BM04_OUTPUTS,
  BM04_PRESETS,
  type Bm04Parameters,
} from "../../experiments/bm04/definition.ts";
import { decodeBm04Settings } from "../../experiments/bm04/permalink.ts";
import { createBm04Session, type PreparedBm04Example } from "../../experiments/bm04/session.ts";
import { createBm04TapeBinding, createBm04WalkthroughTarget } from "../../experiments/bm04/tape.ts";
import { ExecutionChrome } from "../../experiments/labels/ExecutionChrome.tsx";
import { executionStateKindFromHostLabel } from "../../experiments/labels/executionLabelFor.ts";
import { labelRootAttributes } from "../../experiments/labels/resultAttributes.ts";
import { useLaboratoryVisibility } from "../../experiments/lifecycle/useLaboratoryVisibility.ts";
import { LabTapeLink, useWorkerTapeLink } from "../../experiments/permalink/LabTapeLink.tsx";
import { deriveHostExecution } from "../../experiments/provenance/executionState.ts";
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
import { PREDICT_PROMPTS } from "../../generated/predict-prompts.ts";
import { BM04_READER_WEAVE } from "../../reader/weave/driftPassages.ts";
import { SessionResultWeave } from "../../reader/weave/SessionResultWeave.tsx";
import type { WorkerChannel } from "../../workers/scheduler/bm04Scheduler.ts";
import {
  DensityProfilePlot,
  FluxBalancePlot,
  ForceCancellationPanel,
} from "./DriftDiffusionPlots.tsx";
import { ExperimentSettings } from "./ExperimentSettings.tsx";
import { KEPT_RESULT } from "./keptResult.ts";
import { LabMargin } from "./LabMargin.tsx";
import { PredictGatePanels, usePredictGate, withPredictions } from "./PredictGate.tsx";
import { array, display, identity, result, scalar } from "./presentation.ts";
import { ShowTheCode } from "./ShowTheCode.tsx";
import { withScripts } from "./subscripts.tsx";

type ForceComparison = Readonly<{
  parameters: Bm04Parameters;
  diffusion: number;
  drift: number;
  identity: ReturnType<typeof identity>;
}>;

// The manifest's prompts (scripts/generate-predict-prompts.mjs), one stable array for the gate. They
// replace the lab's use of BM04_PROMPT and add the manifest's second prompt, kicks off.
const BM04_PROMPTS = PREDICT_PROMPTS["bm-04"] ?? [];

export function DriftDiffusionLab({
  example,
  title = "The drift-diffusion balance laboratory",
  instanceId,
  restoreFromLocation = true,
  highlightPaper = false,
  workerFactory = createBm04BrowserChannel,
}: {
  example: PreparedBm04Example;
  title?: string;
  instanceId?: string | undefined;
  restoreFromLocation?: boolean | undefined;
  highlightPaper?: boolean;
  workerFactory?: (() => WorkerChannel) | undefined;
}) {
  const id = useId();
  const workerTape = useMemo(
    () => createBm04TapeBinding(example, workerFactory),
    [example, workerFactory],
  );
  const readerCheckpoint = useMemo(
    () => createWorkerReaderCheckpointBinding(workerTape),
    [workerTape],
  );
  const retainedIdentity = {
    experimentId: "bm-04",
    instanceId: instanceId ?? `bm04-${id}`,
    sourceDigest: example.sourceDigest,
  };
  const session = useRetainedSession(
    retainedIdentity,
    (retainedId) => createBm04Session(retainedId, example, workerFactory),
    readerCheckpoint,
  );
  const region = useLaboratoryVisibility(session);
  const view = useInstrumentView(session);
  const snapshot =
    view.accepted ??
    session.getServerSnapshot().accepted ??
    (session.getSnapshot().accepted as NonNullable<typeof view.accepted>);
  const p = snapshot.parameters as unknown as Bm04Parameters;

  const [draft, setDraftState] = useState(() => toBm04Draft(session.acceptedParameters()));
  const draftRevision = useRef(0);
  const walkthroughDraftRevision = useRef(0);
  const setDraft = useCallback((next: Parameters<typeof setDraftState>[0]) => {
    draftRevision.current++;
    setDraftState(next);
  }, []);
  const [ready, setReady] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [failure, setFailure] = useState<ApplyFailure | null>(null);
  const [linkNote, setLinkNote] = useState("");
  // Predict mode (am-inst-predict-mode-ti7m): the result waits for the reader's answer.
  const gate = usePredictGate("bm-04", BM04_PROMPTS);
  const [comparison, setComparison] = useState<ForceComparison | null>(null);
  const [exportNote, setExportNote] = useState("");
  useInvestigationWitness("bm-04", session, example.sourceDigest, failure !== null);

  const workerWalkthrough = useMemo(
    () =>
      createBm04WalkthroughTarget(
        workerTape,
        session,
        (parameters) => {
          // A checkpoint may finish after the reader has typed a new, unapplied setting.
          if (draftRevision.current !== walkthroughDraftRevision.current) {
            setLinkNote(
              "The checkpoint result is ready. Your newer entries are still in the form; apply them when ready.",
            );
            return;
          }
          setDraftState(toBm04Draft(parameters));
          setDirty(false);
          setFailure(null);
          setLinkNote("");
          setExportNote("");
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
  // Ordinary links load the form. Scientific recordings wait for explicit, verified restoration.
  const tapeLink = useWorkerTapeLink(
    workerTape,
    session,
    p,
    true,
    (settings) => {
      setDraft(toBm04Draft(settings as unknown as Bm04Parameters));
      setDirty(true);
    },
    workerWalkthrough,
    draftRevision,
    { restoreFromLocation },
  );
  useEffect(() => {
    setReady(true);
    const shared = decodeBm04Settings(restoreFromLocation ? window.location.search : "");
    if (shared.kind === "settings") {
      setDraft(toBm04Draft(shared.parameters));
      setDirty(true);
      setLinkNote(
        "Shared settings are loaded. Choose Apply settings to calculate them; the worked example is still displayed.",
      );
    } else if (shared.kind === "invalid") {
      setLinkNote(shared.message);
    }
    return () => session.disconnect();
  }, [session, restoreFromLocation, setDraft]);

  function apply(parameters: Bm04Parameters) {
    const outcome = session.apply(parameters);
    if (outcome.kind !== "accepted") {
      // THE REFUSAL IS KEPT (am-ig23): the code, the ranked repairs and the staleness marking all
      // survived the validator and were discarded at this assignment. Widened from `=== "refused"` to
      // `!== "accepted"` at the same time, because an execution OUTCOME previously fell through this
      // branch and was treated as an accepted apply.
      const failed = applyFailure(outcome);
      if (failed) setFailure(failed);
      return;
    }
    setFailure(null);
    setDirty(false);
    setLinkNote("");
    setExportNote("");
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      apply(fromBm04Draft(draft));
    } catch (e) {
      setFailure(failureFromThrown(e, "Check the entered settings."));
    }
  }

  function preset(parameters: Bm04Parameters) {
    setDraft(toBm04Draft(parameters));
    setDirty(true);
    setFailure(null);
  }

  function compareForce() {
    setComparison({
      parameters: { ...p },
      diffusion: scalar(snapshot, "diffusionCoefficient"),
      drift: scalar(snapshot, "driftVelocity"),
      identity: identity(snapshot),
    });
    const next = { ...p, F: p.F * 2 };
    setDraft(toBm04Draft(next));
    setDirty(true);
    // Submit the accepted SI parameters directly: a display-unit round trip must
    // not change temperature, radius or viscosity in a one-variable comparison.
    apply(next);
  }

  function downloadData() {
    let url: string | undefined;
    try {
      const csv = bm04DataCsv(snapshot, example.sourceDigest);
      url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "bm-04-accepted-data.csv";
      document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
      }
      setExportNote(
        "CSV prepared from the displayed accepted run, including every cell, its parameters and provenance.",
      );
    } catch (e) {
      setExportNote(e instanceof Error ? e.message : "The accepted data could not be exported.");
    } finally {
      if (url) {
        const objectUrl = url;
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      }
    }
  }

  const primaryResult = result(snapshot, "densityProfile");
  const diffCoeff = scalar(snapshot, "diffusionCoefficient");
  const steadyState = scalar(snapshot, "steadyState");
  const drift = scalar(snapshot, "driftVelocity");
  const isComparison =
    comparison !== null &&
    (Object.keys(comparison.parameters) as (keyof Bm04Parameters)[]).every((key) =>
      key === "F" ? p.F === comparison.parameters.F * 2 : p[key] === comparison.parameters[key],
    );

  const problem = view.status === "refused" || view.status === "unavailable";
  const announcement = view.pending
    ? "Calculating the requested drift-diffusion balance. The last accepted result stays on screen until it is done."
    : view.status === "refused"
      ? `${view.refusal?.message ?? "Calculation refused."} The last accepted result is unchanged.`
      : view.status === "unavailable"
        ? `${view.outcome?.message ?? "Calculation unavailable."} The worked result remains readable.`
        : `Accepted result: Drift-diffusion balance steady state ${steadyState === 1 ? "reached" : "transient"}; diffusivity ${display(diffCoeff, 1e12)} μm²/s.`;

  const densityArray = array(snapshot, "densityProfile");
  const osmoticArray = array(snapshot, "osmoticProfile");
  const cells = p.cells;
  const dx = (p.W * 1e6) / cells;

  // Earned per snapshot (am-inst-execution-labels-5ywv): the build-time example is a static worked
  // example, an accepted recalculation a host calculation.
  const executionKind = executionStateKindFromHostLabel(
    deriveHostExecution(
      view,
      BM04_OUTPUTS,
      example.sourceDigest,
      snapshot === session.getServerSnapshot().accepted,
    ).label,
  );
  return (
    <section
      ref={region}
      className="laboratory"
      aria-labelledby={`${id}-title`}
      data-instrument-id="bm-04"
      {...identity(snapshot)}
      data-input-revision={view.requested?.revisions.input ?? 1}
      data-accepted-input-revision={snapshot.revisions.input}
      data-pending={String(view.pending)}
      {...instrumentRootAttributes(view)}
      {...labelRootAttributes(executionKind, view, "densityProfile")}
      data-source-digest={example.sourceDigest}
      data-result-status={primaryResult.status}
      {...(view.refusal ? { "data-refusal-code": view.refusal.code } : {})}
    >
      <header className="lab-heading">
        <div>
          <p className="eyebrow">An executable model</p>
          <h2 id={`${id}-title`}>{title}</h2>
        </div>
      </header>
      <WorkerReaderRecoveryNotice recovery={readerRecovery} />
      <div className="lab-status-row">
        <ExecutionChrome
          state={executionKind}
          view={view}
          validationRefusal={failure?.kind === "refused" ? failure.refusal : null}
        />
      </div>

      <noscript>
        <p className="notice">
          JavaScript is off. This is a complete worked example calculated when the site was built.
          Its graph, values, model assumptions and explanations remain available; changing the
          settings requires JavaScript.
        </p>
      </noscript>

      <PredictGatePanels gate={gate} />
      {/* The test with twice the force: it reads the accepted run, so it waits with the result. The
          explanation it opened with is the manifest prompt's, shown once the reader answers. */}
      <details className="bm04-compare" {...gate.response}>
        <summary>Test it: calculate with twice the force</summary>
        <p>
          The accepted run has thermal D = {display(diffCoeff, 1e12)} μm²/s and drift velocity{" "}
          {display(drift, 1e6)} μm/s. With mismatched kicks, the chosen kick strength is a separate
          model assumption; a transient profile is not an equilibrium measurement.
        </p>
        <button
          type="button"
          className="secondary"
          onClick={compareForce}
          disabled={!ready || view.pending || p.F === 0 || !Number.isFinite(p.F * 2)}
        >
          Calculate with twice the accepted force
        </button>
        {p.F === 0 && (
          <p>First apply a nonzero force: doubling zero does not create a comparison.</p>
        )}
        {comparison && (
          <div {...identity(snapshot)} data-baseline-run-id={comparison.identity["data-run-id"]}>
            {isComparison ? (
              <div className="table-wrapper">
                <table className="data-table">
                  <caption>Two accepted runs; only the applied force changed</caption>
                  <thead>
                    <tr>
                      <th scope="col">Quantity</th>
                      <th scope="col">Baseline</th>
                      <th scope="col">Double force</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row">Force (fN)</th>
                      <td>{display(comparison.parameters.F, 1e15)}</td>
                      <td>{display(p.F, 1e15)}</td>
                    </tr>
                    <tr>
                      <th scope="row">Thermal D (μm²/s)</th>
                      <td>{display(comparison.diffusion, 1e12)}</td>
                      <td>{display(diffCoeff, 1e12)}</td>
                    </tr>
                    <tr>
                      <th scope="row">Drift velocity (μm/s)</th>
                      <td>{display(comparison.drift, 1e6)}</td>
                      <td>{display(drift, 1e6)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            ) : (
              <p>
                The comparison appears when the doubled-force run is accepted. A refusal keeps the
                baseline unchanged; changing another parameter invalidates this comparison.
              </p>
            )}
          </div>
        )}
        <p>
          The explanation is available with or without a prediction. These are model consequences,
          not experimental proof.
        </p>
      </details>

      <div className="lab-columns">
        <form
          onSubmit={submit}
          aria-label="Drift-diffusion laboratory settings"
          aria-describedby={failure ? `${id}-error` : undefined}
        >
          <fieldset disabled={!ready}>
            <legend>Set up the experiment</legend>
            <p className="fine">
              In §3 Einstein calculates how fast particles diffuse by setting a directional drag
              force against their random spreading. Compare the fluxes, change the force, or turn
              the kicks off to test Nägeli’s hypothesis.
            </p>
            <div className="preset-list">
              {Object.entries(BM04_PRESETS).map(([key, item]) => (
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
            <ExperimentSettings contents="force, kick strength, temperature, viscosity, radius, box, grid, time step, initial profile">
              <div className="input-grid">
                {BM04_FIELDS.map((field) => (
                  <div className="input-field" key={field.key}>
                    <label htmlFor={`${id}-${field.key}`}>
                      {field.label} {field.unit ? <span>({field.unit})</span> : null}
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
                <div className="input-field">
                  <label htmlFor={`${id}-profile`}>Initial profile</label>
                  <select
                    id={`${id}-profile`}
                    name="profile"
                    value={draft.profile}
                    onChange={(event) => {
                      setDraft({
                        ...draft,
                        profile: event.target.value as Bm04Parameters["profile"],
                      });
                      setDirty(true);
                    }}
                  >
                    <option value="uniform">Uniform distribution</option>
                    <option value="step">Step concentration</option>
                    <option value="equilibrium">Osmotic equilibrium</option>
                    <option value="spike">Point source at the centre</option>
                  </select>
                </div>
              </div>
              <div className="button-row">
                <button type="submit" disabled={!dirty && !failure}>
                  Apply settings
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setDraft(toBm04Draft(example.parameters));
                    setDirty(true);
                    setFailure(null);
                  }}
                >
                  Reset to defaults
                </button>
              </div>
            </ExperimentSettings>
            {failure && (
              /**
               * THE TYPED SURFACE (am-ig23): the code a gate can find beside the reason a reader can
               * read, and the ranked repairs this lab's parameter schema already supplies.
               */
              <div
                id={`${id}-error`}
                className="form-error"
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
            {linkNote && <p className="form-note">{linkNote}</p>}
            <LabTapeLink
              link={withPredictions(tapeLink, gate)}
              sharePath="/lab/bm-04/"
              workerWalkthrough={workerWalkthrough}
            />
          </fieldset>
        </form>
        <div className="lab-results" {...gate.response}>
          {/* A refusal is read before the plots it leaves unchanged; an accepted result is
              summarised after the plots it describes. */}
          {problem ? (
            <p role="status" className="notice">
              {announcement}
            </p>
          ) : null}
          <DensityProfilePlot snapshot={snapshot} widthMicrons={p.W * 1e6} />
          <FluxBalancePlot snapshot={snapshot} />
          {problem ? null : (
            <p role="status" className="notice" data-results="calculation">
              {announcement}
            </p>
          )}
          <ForceCancellationPanel
            snapshot={snapshot}
            forceFemtonewtons={p.F * 1e15}
            kickMultiplier={p.m}
          />
        </div>
      </div>

      <section
        className="lab-table-section"
        aria-label="Accepted concentration data"
        {...identity(snapshot)}
      >
        <h3>Inspect and export the accepted dataset</h3>
        <p>
          All {cells} cells are available below (cell width Δx = {display(dx, 1)} μm). The numerical
          profile is a normalized coordinate probability density; its cell masses sum to one. The
          osmotic reference is evaluated at cell centers.
        </p>
        {(dirty || view.pending) && (
          <p className="notice">
            The table and export use the displayed accepted result, not unapplied or pending
            settings.
          </p>
        )}
        <button type="button" className="secondary" disabled={!ready} onClick={downloadData}>
          Download accepted data (CSV)
        </button>
        {exportNote && (
          <p role="status" className="form-note">
            {exportNote}
          </p>
        )}
        <details>
          <summary>Full cell dataset ({cells} rows)</summary>
          {/*
            Measured at 320px with the disclosure open, on the build of 2026-10-27 (am-a14x):
            scrollWidth 273 against clientWidth 254, so 19px of this table is off-screen, and at
            1280px it fits exactly (1150/1150). The overflow is identical with scripts on and off.
            What differs is the keyboard route: with scripts, formulaOverflow.inline.ts gives this
            box tabindex="0" and the derived name "Scrollable table: ..."; without them nothing
            does, so a reader with no JavaScript had no way to reach those 19px. Authoring the stop
            is what makes the two readers equal, which is the sixth product outcome in AGENTS.md.
            The sibling wrapper in sr08/FieldFrameChangeLab.tsx is measured to FIT at both widths
            in both states and must keep no tabIndex: a stop on a box that does not scroll is the
            harm the ratchet's own header warns about.
          */}
          <section
            className="table-wrapper"
            aria-label="Full cell dataset, scroll horizontally if needed"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be focusable (WCAG 2.1.1); see the comment above.
            tabIndex={0}
          >
            <table className="data-table">
              <caption>
                Accepted numerical density and thermodynamic reference, including every spatial cell
              </caption>
              <thead>
                <tr>
                  <th scope="col">Cell</th>
                  <th scope="col">Position x (μm)</th>
                  <th scope="col">Numerical density (m⁻¹)</th>
                  <th scope="col">Osmotic density (m⁻¹)</th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: cells }, (_, i) => {
                  const x = (i + 0.5) * dx;
                  return (
                    <tr key={x}>
                      <td>{i + 1}</td>
                      <td>{display(x, 1)}</td>
                      <td>{display(densityArray.at(i), 1)}</td>
                      <td>{display(osmoticArray.at(i), 1)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        </details>
      </section>
      <div {...gate.response}>
        <SessionResultWeave
          session={session}
          binding={BM04_READER_WEAVE}
          suspended={Boolean(failure)}
          announcementsEnabled={gate.open}
          highlightPaper={highlightPaper}
        />
      </div>
      {/* The four readings follow the reader's detail setting, as on every other laboratory: direct
          children of the lab root, which labShell.css's detail rules select. */}
      <p data-detail="0">
        <noscript>
          <b className="reading-label">In one breath</b>
        </noscript>
        {withScripts(BM04_CAPTION.r0)}
      </p>
      <p data-detail="1">
        <noscript>
          <b className="reading-label">Full explanation</b>
        </noscript>
        {withScripts(BM04_CAPTION.r1)}
      </p>
      <p data-detail="2" hidden>
        <noscript>
          <b className="reading-label">Every step</b>
        </noscript>
        {withScripts(BM04_CAPTION.r2)}
      </p>
      <LabMargin>{withScripts(BM04_CAPTION.r3)}</LabMargin>

      {/* The reader can read the evaluator that produced these numbers (am-f3e4). */}
      <ShowTheCode instrumentId="bm-04" listings={getKernelListingsForInstrument("bm-04")} />
    </section>
  );
}
