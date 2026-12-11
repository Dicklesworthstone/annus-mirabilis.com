"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useJourneyRecordingPublisher } from "../../../discovery/JourneyRecordingContext.tsx";
import { ExecutionChrome } from "../../../experiments/labels/ExecutionChrome.tsx";
import { executionStateKindFromHostLabel } from "../../../experiments/labels/executionLabelFor.ts";
import { modelNoteFromView } from "../../../experiments/labels/modelNoteData.ts";
import { labelRootAttributes } from "../../../experiments/labels/resultAttributes.ts";
import {
  LQ08_CAPTION,
  LQ08_DEFAULTS,
  LQ08_HISTORICAL_CHECK,
  LQ08_NOT_MODELED,
  LQ08_OUTPUTS,
  LQ08_PRESETS,
  type Lq08Parameters,
} from "../../../experiments/lq08/definition.ts";
import type { MillikanOverlayResult } from "../../../experiments/lq08/millikan.ts";
import { lq08RangeSentence } from "../../../experiments/lq08/parameters.ts";
import { createLq08Session, type PreparedLq08Example } from "../../../experiments/lq08/session.ts";
import { LQ08_TAPE } from "../../../experiments/lq08/tape.ts";
import { LabTapeLink, useLabTapeLink } from "../../../experiments/permalink/LabTapeLink.tsx";
import { deriveHostExecution } from "../../../experiments/provenance/executionState.ts";
import {
  type ApplyFailure,
  applyFailure,
  failureCode,
} from "../../../experiments/results/applyFailure.ts";
import { instrumentRootAttributes } from "../../../experiments/store/identityAttributes.ts";
import type { PublishedResult } from "../../../experiments/store/instanceStore.ts";
import preparedLq08Example from "../../../generated/lq08-example.json";
import { PREDICT_PROMPTS } from "../../../generated/predict-prompts.ts";
import { LQ08_READER_WEAVE } from "../../../reader/weave/photoelectricPassages.ts";
import { SessionResultWeave } from "../../../reader/weave/SessionResultWeave.tsx";
import { AcceptedStatus } from "../AcceptedStatus.tsx";
import { ExperimentSettings } from "../ExperimentSettings.tsx";
import { KEPT_RESULT } from "../keptResult.ts";
import { PredictGatePanels, usePredictGate, withPredictions } from "../PredictGate.tsx";
import { fixed, identity } from "../presentation.ts";
import { Sci } from "../Sci.tsx";
import { SliderField } from "../SliderField.tsx";
import { withScripts } from "../subscripts.tsx";
import { Lq08LiveEquations } from "./Lq08LiveEquations.tsx";
import { MillikanFigure6Panel } from "./MillikanFigure6Panel.tsx";
import { PhotoelectricControlledComparison } from "./PhotoelectricControlledComparison.tsx";
import {
  CurrentVoltagePlot,
  EnergyLadderPlot,
  StoppingPotentialPlot,
} from "./PhotoelectricPlot.tsx";
import "./photoelectricLab.css";

import { getKernelListingsForInstrument } from "../../../content/kernel/listings.ts";
import { useInstrumentView } from "../../../experiments/store/useExperimentSnapshot.ts";
import { LabMargin } from "../LabMargin.tsx";
import { ShowTheCode } from "../ShowTheCode.tsx";
export type PhotoelectricLabProps = Readonly<{
  example?: PreparedLq08Example | undefined;
  /** Millikan's 1916 points, or why they are withheld: built on the server from the record. */
  millikan?: MillikanOverlayResult | undefined;
  /** False for the optional second laboratory, so the page carries the caption readings once. */
  readings?: boolean;
  /**
   * Whether this laboratory offers sharing, recordings and walkthroughs. The optional second
   * laboratory keeps these controls off.
   */
  linked?: boolean;
  /** Capture the primary journey check without enabling its sharing controls or URL restoration. */
  journeyRecording?: boolean;
  /** Reader placements keep sharing and recordings without restoring the paper's URL. */
  restoreFromLocation?: boolean;
  /**
   * Whether this laboratory asks its prompts before showing what they ask about. The optional
   * second laboratory is opened for a comparison, after the first has asked, so it does not.
   */
  predict?: boolean;
  /** Only the primary reader placement may annotate the surrounding paper. */
  highlightPaper?: boolean;
  /**
   * A session owned by the component that embeds the lab, so that something beside it reads the
   * same accepted snapshot (the light-quanta journey's check against the world). Omitted, the lab
   * owns its own, as on /lab/lq-08/.
   */
  session?: ReturnType<typeof createLq08Session> | undefined;
  /** An embedded investigation captures the main owner; the optional comparison owns another run. */
  showComparison?: boolean;
  /** Notify an enclosing investigation when form validation stops before reaching the owner. */
  onValidationStateChange?: ((state: "invalid" | "restored") => void) | undefined;
}>;

// The three prompts come from the manifest, content/experiments/lq-08.yaml, through the generated
// module; this file kept its own copy of them until 2026-09-24.
const LQ08_PROMPTS = PREDICT_PROMPTS["lq-08"] ?? [];
const NO_PROMPTS: typeof LQ08_PROMPTS = [];

/** Presets, in the order a reader meets the argument, named for what they set up. */
const PRESET_ORDER = [
  ["intensityProbe", "Green light, 600 THz, on a 2.0 eV metal"],
  ["subThreshold", "Red light, 450 THz, below the threshold"],
  ["twoMetals", "A metal with a 3.0 eV work function"],
  ["historicalCheck", "Einstein’s §8 check: 1.03 × 10¹⁵ Hz, no escape work"],
] as const satisfies readonly (readonly [keyof typeof LQ08_PRESETS, string])[];

type FieldKey =
  | "incidentPower"
  | "frequency"
  | "workFunction"
  | "quantumEfficiency"
  | "collectorPotential";

/** Display units for the typed fields: the value shown is the SI value divided by `scale`. */
const FIELDS: Readonly<Record<FieldKey, { label: string; scale: number; digits: number }>> = {
  incidentPower: { label: "Lamp power", scale: 1e-3, digits: 3 },
  frequency: { label: "Frequency ν", scale: 1e12, digits: 1 },
  workFunction: { label: "Work function Φ", scale: 1, digits: 2 },
  quantumEfficiency: { label: "Quantum efficiency", scale: 1, digits: 3 },
  collectorPotential: { label: "Collector potential", scale: 1, digits: 2 },
};

function shown(key: FieldKey, params: Lq08Parameters): string {
  const field = FIELDS[key];
  return String(Number((params[key] / field.scale).toFixed(field.digits)));
}

/** The values table: each output in the reader's words, with the unit it is shown in. */
const VALUE_ROWS: readonly {
  id: string;
  label: string;
  unit: string;
  scale?: number;
}[] = [
  { id: "quantumEnergy", label: "Energy of one quantum, hν", unit: "eV", scale: 1.602176634e-19 },
  { id: "thresholdFrequency", label: "Threshold frequency, Φ/h", unit: "THz", scale: 1e12 },
  {
    id: "maxKineticEnergy",
    label: "Largest electron energy, hν − Φ",
    unit: "eV",
    scale: 1.602176634e-19,
  },
  { id: "stoppingPotentialMagnitude", label: "Stopping potential", unit: "V" },
  { id: "quantumRate", label: "Quanta arriving each second", unit: "per second" },
  { id: "emissionRate", label: "Electrons freed each second", unit: "per second" },
  { id: "photocurrent", label: "Current at this collector potential", unit: "μA", scale: 1e-6 },
];

function ValueCell({
  out,
  unit,
  scale = 1,
  upperBound,
}: {
  out: PublishedResult | undefined;
  unit: string;
  scale?: number | undefined;
  upperBound?: number | undefined;
}) {
  if (!out) return <>Not reported</>;
  if (out.status === "value" && typeof out.value === "number") {
    const v = out.value / scale;
    const text =
      v !== 0 && (Math.abs(v) >= 1e4 || Math.abs(v) < 1e-3) ? (
        <Sci value={v} digits={3} />
      ) : (
        String(Number(v.toPrecision(4)))
      );
    return (
      <>
        {text} {unit}
      </>
    );
  }
  if (out.status === "underdetermined" && upperBound !== undefined) {
    return (
      <>
        At most <Sci value={upperBound / scale} digits={3} /> {unit}; the actual value is not
        determined.
      </>
    );
  }
  if (out.status === "not-applicable") return <>Not applicable: {out.reason}</>;
  if ("reason" in out) return <>{String(out.reason)}</>;
  return <>Not determined by these settings</>;
}

export function PhotoelectricLab({
  example,
  millikan,
  readings = true,
  linked = true,
  journeyRecording = false,
  restoreFromLocation = true,
  predict = true,
  highlightPaper = false,
  session: sharedSession,
  showComparison = true,
  onValidationStateChange,
}: PhotoelectricLabProps) {
  const instanceId = useId();
  const session = useMemo(
    () => sharedSession ?? createLq08Session(instanceId, example),
    [sharedSession, instanceId, example],
  );
  const view = useInstrumentView(session);

  // The drawings' frames and the controls come first; what the prompts ask about waits.
  const gate = usePredictGate("lq-08", predict ? LQ08_PROMPTS : NO_PROMPTS);
  const [showMillikan, setShowMillikan] = useState<boolean>(true);
  const [drafts, setDrafts] = useState<Partial<Record<FieldKey, string>>>({});
  const draftRevision = useRef(0);
  /**
   * TWO STATES, DELIBERATELY (am-ig23). `failure` is a typed refusal the MODEL raised and carries a
   * code; `error` is this form's own hint for text that is not a number at all, which no model ever
   * saw. Folding the second into an ApplyFailure would have to call it `unexplained`, and that
   * variant means "the engine gave no reason", so a mistyped digit would be recorded as an engine
   * fault and would pollute the data-apply-failure census. Only one is ever shown.
   */
  const [failure, setFailure] = useState<ApplyFailure | null>(null);
  const [error, setError] = useState("");

  const accepted = view.accepted;
  // Earned per snapshot (am-inst-execution-labels-5ywv): the build-time example is a static worked
  // example, an accepted recalculation a host calculation; no example, no earned label.
  const execution = deriveHostExecution(
    view,
    LQ08_OUTPUTS,
    example?.sourceDigest ?? preparedLq08Example.sourceDigest,
    accepted !== undefined && accepted === session.getServerSnapshot().accepted,
  );
  const executionKind = executionStateKindFromHostLabel(execution.label);
  const params = (accepted?.parameters ?? example?.parameters ?? LQ08_DEFAULTS) as Lq08Parameters;

  // A shared ?tape= link restores through this laboratory's own session (am-inst-permalink-tape-s677).
  const tapeLink = useLabTapeLink(
    LQ08_TAPE,
    session,
    accepted?.parameters ?? null,
    linked || journeyRecording,
    (_restored, predictions) => {
      setDrafts({});
      setFailure(null);
      setError("");
      onValidationStateChange?.("restored");
      gate.restore(predictions ?? []);
    },
    { restoreFromLocation: linked && restoreFromLocation, draftRevision },
  );
  useJourneyRecordingPublisher("lq-08", tapeLink, journeyRecording);

  const outputs = accepted?.outputs ?? [];
  const find = (id: string) => outputs.find((o) => o.quantityId === id);
  const qEnergyRes = find("quantumEnergy");
  const tfRes = find("thresholdFrequency");
  const kMaxRes = find("maxKineticEnergy");
  const vsRes = find("stoppingPotentialMagnitude");
  const qRateRes = find("quantumRate");

  const qEnergyEv =
    qEnergyRes?.status === "value" ? (qEnergyRes.value as number) / 1.602176634e-19 : 0;
  const kMaxEv = kMaxRes?.status === "value" ? (kMaxRes.value as number) / 1.602176634e-19 : null;
  const vsVal = vsRes?.status === "value" ? (vsRes.value as number) : null;
  const tfVal = tfRes?.status === "value" ? (tfRes.value as number) : 0;
  const qRateVal = qRateRes?.status === "value" ? (qRateRes.value as number) : null;
  const partial = params.transferModel === "partial";
  const budget = view.energyBudget;
  const kMaxBound =
    budget?.maxKineticEnergy.status === "underdetermined"
      ? budget.maxKineticEnergy.upperBound
      : undefined;
  const stoppingBound =
    budget?.stoppingPotentialMagnitude.status === "underdetermined"
      ? budget.stoppingPotentialMagnitude.upperBound
      : undefined;
  const kMaxUpperBoundEv = kMaxBound === undefined ? null : kMaxBound / 1.602176634e-19;
  // One sentence for the status line, from the accepted outputs: what a quantum carries against
  // the work function, and what that leaves the fastest electron.
  const frequencyThz = fixed(params.frequency / 1e12, 1);
  const quantum = `a quantum of ${frequencyThz} THz light carries ${fixed(qEnergyEv, 2)} eV`;
  const statusSummary =
    qRateVal === 0
      ? `${quantum}, but the lamp power is zero, so no quanta arrive and no electrons are freed.`
      : partial && kMaxUpperBoundEv !== null
        ? `${quantum}. The unknown transferred share leaves an upper limit of ${fixed(kMaxUpperBoundEv, 3)} eV for an emitted electron; its actual largest energy and emission onset are not determined.`
        : kMaxEv === null || vsVal === null
          ? `${quantum}, less than the ${fixed(params.workFunction, 2)} eV work function, so no electron is freed.`
          : kMaxEv === 0
            ? `${quantum}, exactly the work function: the energy budget reaches the emission threshold with no kinetic energy left over.`
            : `${quantum}, more than the ${fixed(params.workFunction, 2)} eV work function, so the most energetic electrons could leave with ${fixed(kMaxEv, 2)} eV and a stopping potential of ${fixed(vsVal, 2)} V would hold them back.`;

  function apply(patch: Partial<Lq08Parameters>, preserveDraftFeedback = false) {
    draftRevision.current++;
    // applyFailure() keeps the refusal whole. The previous line read
    // `if (outcome.kind === "refused")` and flattened it to a sentence, losing the code, the ranked
    // repairs and the staleness marking; it also let any non-refusal non-acceptance fall THROUGH to
    // the accepted branch, so the error was cleared and `true` returned while the reader was told
    // nothing.
    const failed = applyFailure(session.apply(patch));
    if (failed) {
      setFailure(failed);
      setError("");
      return false;
    }
    if (!preserveDraftFeedback) {
      setFailure(null);
      setError("");
    }
    return true;
  }

  function commit(key: FieldKey, text: string) {
    draftRevision.current++;
    const n = Number(text.trim());
    if (text.trim() === "" || !Number.isFinite(n)) {
      setDrafts((d) => ({ ...d, [key]: text }));
      setFailure(null);
      setError(`${FIELDS[key].label}: enter a number.`);
      onValidationStateChange?.("invalid");
      return;
    }
    const stored = n * FIELDS[key].scale;
    if (!Number.isFinite(stored)) {
      // 1e300 THz is a number, but not one in hertz: say the range rather than "enter a number".
      setDrafts((d) => ({ ...d, [key]: text }));
      setFailure(null);
      setError(lq08RangeSentence(key));
      onValidationStateChange?.("invalid");
      return;
    }
    if (apply({ [key]: stored })) {
      setDrafts((d) => {
        const { [key]: _done, ...rest } = d;
        return rest;
      });
    } else {
      setDrafts((d) => ({ ...d, [key]: text }));
    }
  }

  function field(key: FieldKey) {
    return {
      id: `${instanceId}-${key}`,
      value: drafts[key] ?? shown(key, params),
      onDraft: (v: string) => {
        draftRevision.current++;
        setDrafts((d) => ({ ...d, [key]: v }));
      },
      onCommit: (v: string) => commit(key, v),
    };
  }

  function preset(key: keyof typeof LQ08_PRESETS) {
    setDrafts({});
    apply(LQ08_PRESETS[key].parameters);
  }

  return (
    <section
      className="laboratory lq08"
      data-testid="photoelectric-lab"
      data-instrument-id="lq-08"
      {...instrumentRootAttributes(view)}
      {...labelRootAttributes(executionKind, view, "stoppingPotentialMagnitude")}
      {...(accepted ? identity(accepted) : {})}
    >
      <header className="lab-heading">
        <p className="eyebrow">The photoelectric apparatus</p>
        <h2>Photoelectric apparatus laboratory</h2>
      </header>
      <div className="lab-status-row">
        <ExecutionChrome
          state={executionKind}
          view={view}
          validationRefusal={failure?.kind === "refused" ? failure.refusal : null}
          modelNote={modelNoteFromView(view, { notModeled: `${LQ08_NOT_MODELED.join("; ")}.` })}
        />
      </div>

      <noscript>
        <p className="notice">
          JavaScript is off. This is a complete worked example calculated when the site was built,
          and its values and explanations remain available. The controls need JavaScript to respond.
        </p>
      </noscript>

      <div className="lab-columns">
        <div>
          <PredictGatePanels gate={gate} />

          <SliderField
            {...field("frequency")}
            label={FIELDS.frequency.label}
            unit="THz"
            min={300}
            max={1200}
            step={5}
            readout={`${(params.frequency / 1e12).toFixed(1)} THz: one quantum carries hν = ${qEnergyEv.toFixed(2)} eV`}
          />
          <SliderField
            {...field("incidentPower")}
            label={FIELDS.incidentPower.label}
            unit="mW"
            min={0.1}
            max={10}
            step={0.1}
            readout={`${(params.incidentPower * 1e3).toFixed(2)} mW`}
          />
          {qRateVal !== null && (
            <p className="fine lab-slider-readout" {...gate.response}>
              <Sci value={qRateVal} digits={3} /> quanta arrive each second.
            </p>
          )}

          <fieldset className="lab-choice">
            <legend>Try</legend>
            <div className="actions">
              {PRESET_ORDER.map(([key, label]) => (
                <button key={key} type="button" className="secondary" onClick={() => preset(key)}>
                  {label}
                </button>
              ))}
            </div>
          </fieldset>

          <ExperimentSettings
            contents={`work function, quantum efficiency, energy transfer, collector potential, electron energies${millikan?.kind === "plottable" ? ", Millikan’s 1916 data" : ""}`}
          >
            <SliderField
              {...field("workFunction")}
              label={FIELDS.workFunction.label}
              unit="eV"
              min={0}
              max={5.5}
              step={0.05}
              readout={`${params.workFunction.toFixed(2)} eV, a hypothetical metal unless a preset names one`}
            />
            <SliderField
              {...field("quantumEfficiency")}
              label={FIELDS.quantumEfficiency.label}
              unit="fraction of absorbed quanta that free an electron"
              min={0.01}
              max={1}
              step={0.01}
            />
            <SliderField
              {...field("collectorPotential")}
              label={FIELDS.collectorPotential.label}
              unit="V"
              min={-3}
              max={3}
              step={0.05}
            />
            <div className="input-field">
              <label htmlFor={`${instanceId}-transferModel`}>Energy from one quantum</label>
              <select
                id={`${instanceId}-transferModel`}
                value={params.transferModel}
                aria-describedby={`${instanceId}-transfer-help`}
                onChange={(event) => {
                  const transferModel = event.currentTarget.value;
                  if (transferModel === "complete" || transferModel === "partial")
                    apply({ transferModel }, Object.keys(drafts).length > 0);
                }}
              >
                <option value="complete">The whole quantum</option>
                <option value="partial">An unknown share</option>
              </select>
              <p id={`${instanceId}-transfer-help`} className="fine">
                Whole transfer gives the complete-transfer energy budget. An unknown share gives
                only upper limits on electron energy and stopping potential. Quantum efficiency
                remains a prescribed ideal emission yield; it is not derived from that share.
              </p>
            </div>
            <div className="input-field">
              <label htmlFor={`${instanceId}-distributionModel`}>Emitted electron energies</label>
              <select
                id={`${instanceId}-distributionModel`}
                value={params.distributionModel}
                aria-describedby={`${instanceId}-distribution-help`}
                onChange={(event) => {
                  const distributionModel = event.currentTarget.value;
                  if (
                    distributionModel === "none" ||
                    distributionModel === "all-at-kmax" ||
                    distributionModel === "uniform"
                  ) {
                    // This model choice uses the accepted numeric settings. Unfinished typed
                    // fields still belong to the reader and keep their validation feedback.
                    apply({ distributionModel }, Object.keys(drafts).length > 0);
                  }
                }}
              >
                <option value="none">No distribution assumed</option>
                <option value="all-at-kmax">All at maximum energy</option>
                <option value="uniform">Uniform from zero to maximum</option>
              </select>
              <p id={`${instanceId}-distribution-help`} className="fine">
                This choice sets a teaching model for the emitted electron energies. Real materials
                require measured energy distributions and collector geometry.
                {partial &&
                  " An unknown transferred share still leaves the partly retarded current undetermined, even with this distribution selected."}
              </p>
            </div>
            {millikan?.kind === "plottable" && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={showMillikan}
                  onChange={(e) => setShowMillikan(e.target.checked)}
                />
                Show Millikan’s 1916 sodium measurements beside the stopping-potential plot
              </label>
            )}
          </ExperimentSettings>

          {failure ? (
            /* THE TYPED SURFACE (am-ig23): the code a gate can find, and the schema's own repair
               where it supplies one, beside the sentence the reader reads. lq08's parameter schema
               declares no repair ACTION today, so the map renders no button; it is kept so a schema
               that gains one is offered without touching this component. */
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
                        onClick={() => apply({ [action.parameterId]: action.value })}
                      >
                        {repair.label}
                      </button>
                    );
                  })
                : null}
            </div>
          ) : error ? (
            <p role="alert" className="notice error">
              {error} {KEPT_RESULT}
            </p>
          ) : null}
          <AcceptedStatus
            worked={accepted === undefined || accepted === session.getServerSnapshot().accepted}
            summary={statusSummary}
            response={gate.response}
          />
          {linked && <LabTapeLink sharePath="/lab/lq-08/" link={withPredictions(tapeLink, gate)} />}
        </div>

        <div className="lab-results">
          <div className="lq08-plots">
            <EnergyLadderPlot
              frequency={params.frequency}
              workFunction={params.workFunction}
              quantumEnergyEv={qEnergyEv}
              kMaxEv={kMaxEv}
              kMaxUpperBoundEv={kMaxUpperBoundEv}
              kineticEnergyStatus={budget?.maxKineticEnergy.status}
              transferModel={params.transferModel}
              thresholdFrequency={tfVal}
              response={gate.response}
            />
            <StoppingPotentialPlot
              currentFrequency={params.frequency}
              budget={budget}
              millikanData={millikan}
              response={gate.response}
            />
            {millikan?.kind === "plottable" && showMillikan && (
              <MillikanFigure6Panel data={millikan} />
            )}
            <CurrentVoltagePlot sweep={view.collectorSweep} response={gate.response} />
          </div>
        </div>
      </div>

      <div className="lab-values" {...gate.response}>
        <h3>Values at these settings</h3>
        <section className="table-scroll" aria-label="Values at these settings">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Quantity</th>
                <th scope="col">Value</th>
              </tr>
            </thead>
            <tbody>
              {VALUE_ROWS.map((row) => (
                <tr key={row.id} data-quantity-id={row.id}>
                  <th scope="row">
                    {partial && row.id === "thresholdFrequency"
                      ? "Necessary energy-budget frequency limit, Φ/h"
                      : partial && row.id === "maxKineticEnergy"
                        ? "Upper limit on largest electron energy"
                        : partial && row.id === "stoppingPotentialMagnitude"
                          ? "Upper limit on stopping potential"
                          : row.label}
                  </th>
                  <td data-output={row.id} data-result-status={find(row.id)?.status}>
                    <ValueCell
                      out={find(row.id)}
                      unit={row.unit}
                      scale={row.scale}
                      upperBound={
                        row.id === "maxKineticEnergy"
                          ? kMaxBound
                          : row.id === "stoppingPotentialMagnitude"
                            ? stoppingBound
                            : undefined
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <div {...gate.response}>
        <Lq08LiveEquations view={view} execution={execution} />
      </div>

      {showComparison && (
        <div {...gate.response}>
          <PhotoelectricControlledComparison
            session={session}
            sourceDigest={example?.sourceDigest ?? preparedLq08Example.sourceDigest}
            enabled={gate.open}
          />
        </div>
      )}

      <div {...gate.response}>
        <SessionResultWeave
          session={session}
          binding={LQ08_READER_WEAVE}
          suspended={failure !== null || error !== ""}
          announcementsEnabled={gate.open}
          highlightPaper={highlightPaper}
        />
      </div>

      {/* The four readings follow the reader's detail setting, as on every other laboratory: direct
          children of the lab root, which labShell.css's detail rules select. */}
      {readings && (
        <>
          {partial && (
            <p className="fine" data-lq08-reading-assumption>
              The four readings below explain the complete-transfer model. This trial relaxes that
              assumption, so its electron energy and stopping potential are bounded as shown above.
            </p>
          )}
          <p data-detail="0">
            <noscript>
              <b className="reading-label">In one breath</b>
            </noscript>
            {withScripts(LQ08_CAPTION.r0)}
          </p>
          <p data-detail="1">
            <noscript>
              <b className="reading-label">Full explanation</b>
            </noscript>
            {withScripts(LQ08_CAPTION.r1)}
          </p>
          <p data-detail="2" hidden>
            <noscript>
              <b className="reading-label">Every step</b>
            </noscript>
            {withScripts(LQ08_CAPTION.r2)}
          </p>
          <LabMargin>{withScripts(LQ08_CAPTION.r3)}</LabMargin>
        </>
      )}

      {/* The reader can read the evaluator that produced these numbers (am-f3e4). Outside the
          readings fragment above, so it is there whether or not the readings are. */}
      <ShowTheCode instrumentId="lq-08" listings={getKernelListingsForInstrument("lq-08")} />

      <div className="lab-bottom">
        <div className="lq08-historical">
          <h3>Einstein’s 1905 §8 check, by order of magnitude</h3>
          <p>
            <strong>What was neglected:</strong> {LQ08_HISTORICAL_CHECK.neglectStatement}
          </p>
          <p>
            <strong>What it is not:</strong> {LQ08_HISTORICAL_CHECK.notNamedMetalStatement}
          </p>
          <p>
            <strong>As printed:</strong> Π = Rβν / E ={" "}
            {LQ08_HISTORICAL_CHECK.representationA.stoppingPotentialVolts.toFixed(2)} V, “
            {LQ08_HISTORICAL_CHECK.representationA.printedText}”. Slope{" "}
            <Sci value={LQ08_HISTORICAL_CHECK.representationA.slopeVsPerHz} digits={3} /> V·s,
            against a modern h/e of{" "}
            <Sci value={LQ08_HISTORICAL_CHECK.representationA.modernSlopeVsPerHz} digits={3} /> V·s.
          </p>
          <p>
            <strong>At these settings:</strong> ν = {(params.frequency / 1e12).toFixed(1)} THz gives
            hν = {fixed(qEnergyEv, 3)} eV; with the hypothetical Φ ={" "}
            {params.workFunction.toFixed(2)} eV the stopping potential is{" "}
            {stoppingBound !== undefined
              ? `at most ${fixed(stoppingBound, 3)} V; its actual value is not determined under unknown transfer`
              : vsVal === null
                ? "not defined, since no electron escapes"
                : `${fixed(vsVal, 3)} V`}
            .
          </p>
        </div>
        <div className="not-modeled">
          <h3>What this model leaves out</h3>
          <p>
            It treats an electron as receiving{" "}
            {partial ? "an unknown share of" : "the whole energy of"} one absorbed quantum and
            spending Φ escaping. The emission yield is prescribed separately. It does not model:
          </p>
          <ul>
            {LQ08_NOT_MODELED.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

export function PhotoelectricComparison({
  example,
  millikan,
}: {
  example?: PreparedLq08Example;
  millikan?: MillikanOverlayResult;
}) {
  const [second, setSecond] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  return (
    <>
      <PhotoelectricLab example={example} millikan={millikan} />
      <div
        className="comparison-toggle"
        style={{
          margin: "1.5rem 0",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: "0.5rem",
        }}
      >
        <button
          type="button"
          className="button secondary"
          disabled={!ready}
          onClick={() => setSecond(!second)}
        >
          {second ? "Close the second laboratory" : "Open an independent second laboratory"}
        </button>
        <p className="fine" style={{ margin: 0 }}>
          Compare two setups side by side in your reading. Each laboratory has its own settings,
          stepwise state and accepted results.
        </p>
      </div>
      {second && (
        <PhotoelectricLab
          example={example}
          millikan={millikan}
          readings={false}
          linked={false}
          predict={false}
        />
      )}
    </>
  );
}
