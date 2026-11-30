"use client";

import { type FormEvent, useEffect, useId, useState } from "react";
import { getKernelListingsForInstrument } from "../../../content/kernel/listings.ts";
import { ExecutionChrome } from "../../../experiments/labels/ExecutionChrome.tsx";
import { executionStateKindFromHostLabel } from "../../../experiments/labels/executionLabelFor.ts";
import { labelRootAttributes } from "../../../experiments/labels/resultAttributes.ts";
import { LabTapeLink, useLabTapeLink } from "../../../experiments/permalink/LabTapeLink.tsx";
import { deriveHostExecution } from "../../../experiments/provenance/executionState.ts";
import {
  type ApplyFailure,
  applyFailure,
  failureCode,
  failureFromThrown,
} from "../../../experiments/results/applyFailure.ts";
import { fromSr06Draft, toSr06Draft } from "../../../experiments/sr06/controls.ts";
import {
  SR06_CAPTION,
  SR06_NOT_MODELED,
  SR06_OUTPUTS,
  SR06_PRESETS,
  type Sr06Mode,
  type Sr06Parameters,
  sr06CompositionSettings,
} from "../../../experiments/sr06/definition.ts";
import { decodeSr06Settings } from "../../../experiments/sr06/permalink.ts";
import { createSr06Session, type PreparedSr06Example } from "../../../experiments/sr06/session.ts";
import { SR06_TAPE } from "../../../experiments/sr06/tape.ts";
import { instrumentRootAttributes } from "../../../experiments/store/identityAttributes.ts";
import type { AcceptedSnapshot } from "../../../experiments/store/instanceStore.ts";
import { createReaderCheckpointBinding } from "../../../experiments/store/readerCheckpoint.ts";
import { useRetainedSession } from "../../../experiments/store/retainedSession.tsx";
import { useInstrumentView } from "../../../experiments/store/useExperimentSnapshot.ts";
import { PREDICT_PROMPTS } from "../../../generated/predict-prompts.ts";
import { sr06ReaderWeave } from "../../../reader/weave/compositionPassages.ts";
import { SessionResultWeave } from "../../../reader/weave/SessionResultWeave.tsx";
import { AcceptedStatus } from "../AcceptedStatus.tsx";
import { KEPT_RESULT } from "../keptResult.ts";
import { LabMargin } from "../LabMargin.tsx";
import { PredictGatePanels, usePredictGate, withPredictions } from "../PredictGate.tsx";
import { fixed, result } from "../presentation.ts";
import { ShowTheCode } from "../ShowTheCode.tsx";
import { withScripts } from "../subscripts.tsx";
import { BoostOrderComparison } from "./BoostOrderComparison.tsx";
import { VelocityEventComparison } from "./VelocityEventComparison.tsx";
import { VelocityCompositionPlot } from "./VelocityCompositionPlot.tsx";

function Readout({
  snapshot,
  id,
  digits = 6,
}: {
  snapshot: NonNullable<
    ReturnType<ReturnType<typeof createSr06Session>["getSnapshot"]>["accepted"]
  >;
  id: string;
  digits?: number;
}) {
  const r = result(snapshot, id);
  if (r.status === "value" && typeof r.value === "number")
    return <span data-output={id}>{r.value.toFixed(digits)}</span>;
  const text = r.status === "not-applicable" ? r.reason : "reason" in r ? r.reason : "No value.";
  return (
    <span data-output={id} data-result-status={r.status}>
      {text}
    </span>
  );
}

/** The three arrangements in the reader's words. The mode values stay the model's own ids. */
const SR06_MODE_LABELS: Readonly<Record<Sr06Mode, string>> = {
  collinear: "Along one line",
  angled: "At an angle α",
  "two-boosts": "Two boosts in turn",
};

// The manifest's prompt (scripts/generate-predict-prompts.mjs), one stable array for the gate. It
// replaces a copy of the question and its three candidates that this file kept for itself.
const SR06_PROMPTS = PREDICT_PROMPTS["sr-06"] ?? [];

export function VelocityCompositionLab({
  instanceId,
  restoreFromLocation = true,
  highlightPaper = false,
  example,
  title = "Why speeds do not simply add",
}: {
  example: PreparedSr06Example;
  instanceId?: string | undefined;
  restoreFromLocation?: boolean | undefined;
  highlightPaper?: boolean;
  title?: string;
}) {
  const id = useId();
  const session = useRetainedSession(
    {
      experimentId: "sr-06",
      instanceId: instanceId ?? `sr06-${id}`,
      sourceDigest: example?.sourceDigest,
    },
    (retainedId) => createSr06Session(retainedId, example.parameters),
    createReaderCheckpointBinding(SR06_TAPE),
  );
  const view = useInstrumentView(session);
  // A shared ?tape= link restores through this laboratory's own session (am-inst-permalink-tape-s677).
  const tapeLink = useLabTapeLink(
    SR06_TAPE,
    session,
    session.acceptedParameters(),
    true,
    (restored) => setDraft(toSr06Draft(restored)),
    { restoreFromLocation },
  );
  // Predict mode (am-inst-predict-mode-ti7m): the result waits for the reader's answer.
  const gate = usePredictGate("sr-06", SR06_PROMPTS);
  const snapshot = (view.accepted ?? session.getServerSnapshot().accepted) as AcceptedSnapshot;
  const p = snapshot.parameters as Sr06Parameters;
  const weaveBinding = sr06ReaderWeave(snapshot);
  // Earned per snapshot (am-inst-execution-labels-5ywv). The eyebrow used to print "Ideal model,
  // host calculation" as fixed text over the case the build computed.
  const executionKind = executionStateKindFromHostLabel(
    deriveHostExecution(
      view,
      SR06_OUTPUTS,
      example.sourceDigest,
      snapshot === session.getServerSnapshot().accepted,
    ).label,
  );
  const [draft, setDraft] = useState(() => toSr06Draft(p));
  /** The typed failure of the last apply, not a string (am-ig23). See applyFailure.ts. */
  const [failure, setFailure] = useState<ApplyFailure | null>(null);
  const [note, setNote] = useState("");
  // One sentence for the status line: the composed speed beside the Galilean sum.
  const numberAt = (quantityId: string) => {
    const item = result(snapshot, quantityId);
    return item.status === "value" && typeof item.value === "number" ? item.value : null;
  };
  const composed = numberAt("composedSpeedOverC");
  const galilean = numberAt("galileanSpeedOverC");
  const active = sr06CompositionSettings(p);
  const statusSummary =
    composed === null
      ? "the composed speed is not defined at these settings."
      : `composing ${fixed(p.frameBeta, 4)}c with ${fixed(active.speed, 4)}c at ${fixed(active.angleDeg, 1)}° gives ${fixed(composed, 4)}c${galilean === null ? "" : `, where Galileo's addition gives ${fixed(galilean, 4)}c`}.`;

  useEffect(() => {
    const shared = decodeSr06Settings(restoreFromLocation ? window.location.search : "");
    if (shared.kind === "settings") {
      setDraft(toSr06Draft(shared.parameters));
      setNote(
        "Shared settings are loaded as a draft. The worked example stays until you apply them.",
      );
    } else if (shared.kind === "invalid") setNote(shared.message);
  }, [restoreFromLocation]);

  function apply(next: Sr06Parameters) {
    const r = session.apply(next);
    const failed = applyFailure(r);
    if (failed) {
      setFailure(failed);
      return;
    }
    setFailure(null);
    setNote("");
    setDraft(toSr06Draft(next));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      apply(fromSr06Draft(draft));
    } catch (err) {
      // fromSr06Draft throws ParameterRefusalError now, so the refusal survives the throw.
      setFailure(failureFromThrown(err, "Those settings were refused."));
    }
  }

  function setMode(mode: Sr06Mode) {
    apply({ ...p, mode });
  }

  // Only the angled arrangement uses this saved angle. The collinear arrangement fixes it at
  // zero; the second boost has its own direction, expressed in the intermediate frame.
  const alphaField = (
    <div className="input-field">
      <label htmlFor={`${id}-alpha`}>Angle α in the moving frame (degrees)</label>
      <input
        id={`${id}-alpha`}
        name="alphaDeg"
        type="number"
        step="1"
        value={draft.alphaDeg}
        onChange={(e) => setDraft({ ...draft, alphaDeg: e.target.value })}
      />
    </div>
  );

  return (
    <section
      className="laboratory-shell"
      aria-label={title}
      data-instrument-id="sr-06"
      {...instrumentRootAttributes(view)}
      {...labelRootAttributes(executionKind, view, "composedSpeedOverC")}
    >
      <header className="lab-heading">
        <p className="eyebrow">An executable model</p>
        <h2>{title}</h2>
      </header>
      <div className="lab-status-row">
        <ExecutionChrome
          state={executionKind}
          view={view}
          validationRefusal={failure?.kind === "refused" ? failure.refusal : null}
        />
      </div>
      <noscript>
        <p className="notice">
          JavaScript is off. The worked result is shown below. Changing settings requires
          JavaScript.
        </p>
      </noscript>
      <PredictGatePanels gate={gate} />
      <div className="lab-columns">
        <form onSubmit={submit} noValidate>
          <fieldset>
            <legend>Compose two motions</legend>
            <div className="input-field">
              <label htmlFor={`${id}-v`}>Frame speed v/c</label>
              <input
                id={`${id}-v`}
                name="frameBeta"
                type="number"
                step="0.01"
                min="-0.95"
                max="0.95"
                value={draft.frameBeta}
                onChange={(e) => setDraft({ ...draft, frameBeta: e.target.value })}
              />
            </div>
            {p.mode !== "two-boosts" ? (
              <div className="input-field">
                <label htmlFor={`${id}-w`}>Moving-frame speed w/c</label>
                <input
                  id={`${id}-w`}
                  name="movingSpeed"
                  type="number"
                  step="0.01"
                  min="0"
                  max="1"
                  value={draft.movingSpeed}
                  onChange={(e) => setDraft({ ...draft, movingSpeed: e.target.value })}
                />
              </div>
            ) : null}
            <fieldset>
              <legend>How the two motions meet</legend>
              {(["collinear", "angled", "two-boosts"] as const).map((mode) => (
                <label key={mode}>
                  <input
                    type="radio"
                    name="mode"
                    value={mode}
                    checked={p.mode === mode}
                    onChange={() => setMode(mode)}
                  />
                  {SR06_MODE_LABELS[mode]}
                </label>
              ))}
            </fieldset>
            {p.mode === "angled" ? alphaField : null}
            {p.mode === "collinear" ? (
              <p className="fine">
                Along one line uses α = 0°. Choose “At an angle α” to change direction.
              </p>
            ) : null}
            {p.mode === "two-boosts" ? (
              <>
                <div className="input-field">
                  <label htmlFor={`${id}-v2`}>Second boost speed / c</label>
                  <input
                    id={`${id}-v2`}
                    name="secondBeta"
                    type="number"
                    step="0.01"
                    min="-0.95"
                    max="0.95"
                    value={draft.secondBeta}
                    onChange={(e) => setDraft({ ...draft, secondBeta: e.target.value })}
                  />
                </div>
                <div className="input-field">
                  <label htmlFor={`${id}-a2`}>Second boost angle (degrees)</label>
                  <input
                    id={`${id}-a2`}
                    name="secondAngleDeg"
                    type="number"
                    step="1"
                    value={draft.secondAngleDeg}
                    onChange={(e) => setDraft({ ...draft, secondAngleDeg: e.target.value })}
                  />
                </div>
              </>
            ) : null}
            <label>
              <input
                type="checkbox"
                checked={p.showRapidity}
                onChange={() => apply({ ...p, showRapidity: !p.showRapidity })}
              />
              Show rapidity (a later aid, named by Robb in 1911; not the 1905 presentation)
            </label>
            <fieldset id={restoreFromLocation ? "moving-medium" : undefined}>
              <legend>Light in moving water</legend>
              <label htmlFor={`${id}-index`}>Refractive index n</label>
              <input
                id={`${id}-index`}
                name="mediumIndex"
                type="number"
                step="any"
                max="3"
                value={draft.mediumIndex}
                onChange={(e) => setDraft({ ...draft, mediumIndex: e.target.value })}
              />
              <label htmlFor={`${id}-flow`}>Water speed along the light beam (m/s)</label>
              <input
                id={`${id}-flow`}
                name="flowSpeed"
                type="number"
                step="any"
                min="-1000"
                max="1000"
                value={draft.flowSpeed}
                onChange={(e) => setDraft({ ...draft, flowSpeed: e.target.value })}
              />
              <p className="fine">
                Choose an index above 1 and at most 3. A negative speed sends the water against the beam.
              </p>
            </fieldset>
            <button type="submit">Apply settings</button>
          </fieldset>
          {failure && (
            /* THE TYPED SURFACE (am-ig23): the code a gate can find, and the admissible value the schema
               already supplies, beside the sentence a reader reads. */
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
          {note ? <p className="fine">{note}</p> : null}
        </form>
        <AcceptedStatus
          worked={snapshot === session.getServerSnapshot().accepted}
          summary={statusSummary}
          response={gate.response}
        />
        <LabTapeLink sharePath="/lab/sr-06/" link={withPredictions(tapeLink, gate)} />
        <div {...gate.response}>
          {weaveBinding ? (
            <SessionResultWeave
              session={session}
              binding={weaveBinding}
              suspended={failure !== null}
              announcementsEnabled={gate.open}
              highlightPaper={highlightPaper}
            />
          ) : null}
          <VelocityCompositionPlot snapshot={snapshot} />
          {p.mode === "two-boosts" && <BoostOrderComparison snapshot={snapshot} />}
          <VelocityEventComparison snapshot={snapshot} />
          <table className="inference-summary">
            <caption>Accepted composition (fractions of c)</caption>
            <tbody>
              <tr>
                <th scope="row">
                  U<sub>x</sub> / c
                </th>
                <td>
                  <Readout snapshot={snapshot} id="composedUxOverC" />
                </td>
              </tr>
              <tr>
                <th scope="row">
                  U<sub>y</sub> / c
                </th>
                <td>
                  <Readout snapshot={snapshot} id="composedUyOverC" />
                </td>
              </tr>
              <tr>
                <th scope="row">U / c</th>
                <td>
                  <Readout snapshot={snapshot} id="composedSpeedOverC" />
                </td>
              </tr>
              <tr>
                <th scope="row">Printed §5 U / c</th>
                <td>
                  <Readout snapshot={snapshot} id="printedSpeedOverC" />
                </td>
              </tr>
              <tr>
                <th scope="row">Galilean |v + w| / c</th>
                <td>
                  <Readout snapshot={snapshot} id="galileanSpeedOverC" />
                </td>
              </tr>
              <tr>
                <th scope="row">Shortfall 1 − U/c</th>
                <td>
                  <Readout snapshot={snapshot} id="shortfall" digits={8} />
                </td>
              </tr>
              <tr>
                <th scope="row">Wigner rotation (degrees)</th>
                <td>
                  <Readout snapshot={snapshot} id="rotationDeg" digits={4} />
                </td>
              </tr>
            </tbody>
          </table>
          {p.showRapidity ? (
            <table className="inference-summary">
              <caption>Rapidity, a later geometric aid (Minkowski 1908)</caption>
              <tbody>
                <tr>
                  <th scope="row">φ(v)</th>
                  <td>
                    <Readout snapshot={snapshot} id="rapidityFrame" />
                  </td>
                </tr>
                <tr>
                  <th scope="row">φ(w)</th>
                  <td>
                    <Readout snapshot={snapshot} id="rapidityMoving" />
                  </td>
                </tr>
                <tr>
                  <th scope="row">φ(v) + φ(w)</th>
                  <td>
                    <Readout snapshot={snapshot} id="rapiditySum" />
                  </td>
                </tr>
              </tbody>
            </table>
          ) : null}
          <p>
            Light in still water travels at c/n in this model. For n = {p.mediumIndex} and water
            flowing at {p.flowSpeed} m/s, compare the change in light speed from relativistic
            addition with Fresnel’s first-order drag law.
          </p>
          <table className="inference-summary">
            <caption>Change from the still-water speed (Laue’s 1907 interpretation)</caption>
            <tbody>
              <tr>
                <th scope="row">Composition increment (m/s)</th>
                <td>
                  <Readout snapshot={snapshot} id="fizeauIncrement" digits={8} />
                </td>
              </tr>
              <tr>
                <th scope="row">Fresnel first order (m/s)</th>
                <td>
                  <Readout snapshot={snapshot} id="fresnelIncrement" digits={8} />
                </td>
              </tr>
            </tbody>
          </table>
          <p>
            <a href="/lab/shelf-fizeau/#fizeau-measurements">
              Compare the predicted fringe displacement with Fizeau’s observations
            </a>
          </p>
        </div>
      </div>
      <section className="action-contract">
        <h3>Same scientific action without the plot</h3>
        <p>
          Type v/c, w/c, and the angle. Read U<sub>x</sub>, U<sub>y</sub>, U, the shortfall from
          light speed, and, in two-boosts mode, the rotation angle from the table. Ask whether the
          result is still below light speed.
        </p>
      </section>
      <p className="not-modeled">Not modeled: {SR06_NOT_MODELED.join("; ")}.</p>
      {/* The reader can read the evaluator that produced these numbers (am-f3e4). */}
      <ShowTheCode instrumentId="sr-06" listings={getKernelListingsForInstrument("sr-06")} />
      <div>
        <p className="eyebrow">Presets</p>
        {SR06_PRESETS.map((preset) => (
          <button
            key={preset.presetId}
            type="button"
            className="secondary"
            onClick={() => apply({ ...p, ...preset.parameterValues })}
          >
            {preset.label}
          </button>
        ))}
      </div>

      {/* The four readings follow the reader's detail setting, as on every other laboratory: direct
          children of the lab root, which labShell.css's detail rules select. */}
      <p data-detail="0">
        <noscript>
          <b className="reading-label">In one breath</b>
        </noscript>
        {withScripts(SR06_CAPTION.r0)}
      </p>
      <p data-detail="1">
        <noscript>
          <b className="reading-label">Full explanation</b>
        </noscript>
        {withScripts(SR06_CAPTION.r1)}
      </p>
      <p data-detail="2" hidden>
        <noscript>
          <b className="reading-label">Every step</b>
        </noscript>
        {withScripts(SR06_CAPTION.r2)}
      </p>
      <LabMargin>{withScripts(SR06_CAPTION.r3)}</LabMargin>
    </section>
  );
}

export function VelocityCompositionComparison({ example }: { example: PreparedSr06Example }) {
  return <VelocityCompositionLab example={example} />;
}
