"use client";
import { useEffect, useId, useState } from "react";
import { getKernelListingsForInstrument } from "../../../content/kernel/listings.ts";
import { ExecutionChrome } from "../../../experiments/labels/ExecutionChrome.tsx";
import { executionStateKindFromHostLabel } from "../../../experiments/labels/executionLabelFor.ts";
import { modelNoteFromView } from "../../../experiments/labels/modelNoteData.ts";
import { labelRootAttributes } from "../../../experiments/labels/resultAttributes.ts";
import { LabTapeLink, useLabTapeLink } from "../../../experiments/permalink/LabTapeLink.tsx";
import { deriveHostExecution } from "../../../experiments/provenance/executionState.ts";
import { statusMessage } from "../../../experiments/results/explanations.ts";
import { refusalSentence } from "../../../experiments/results/refusalSentence.ts";
import type { RequestRefusal } from "../../../experiments/results/refusals.ts";
import {
  SR11_CAPTION,
  SR11_NOT_MODELED,
  SR11_OUTPUTS,
  type Sr11Parameters,
} from "../../../experiments/sr11/definition.ts";
import { createSr11Session, type PreparedSr11Example } from "../../../experiments/sr11/session.ts";
import { SR11_TAPE } from "../../../experiments/sr11/tape.ts";
import { instrumentRootAttributes } from "../../../experiments/store/identityAttributes.ts";
import type {
  AcceptedSnapshot,
  PublishedResult,
} from "../../../experiments/store/instanceStore.ts";
import { createReaderCheckpointBinding } from "../../../experiments/store/readerCheckpoint.ts";
import { useRetainedSession } from "../../../experiments/store/retainedSession.tsx";
import { useInstrumentView } from "../../../experiments/store/useExperimentSnapshot.ts";
import { PREDICT_PROMPTS } from "../../../generated/predict-prompts.ts";
import { AcceptedStatus } from "../AcceptedStatus.tsx";
import { ExperimentSettings } from "../ExperimentSettings.tsx";
import { KEPT_RESULT } from "../keptResult.ts";
import { LabMargin } from "../LabMargin.tsx";
import { PredictGatePanels, usePredictGate, withPredictions } from "../PredictGate.tsx";
import { display, fixed, identity, result, sentenceNumber } from "../presentation.ts";
import { Sci } from "../Sci.tsx";
import { ShowTheCode } from "../ShowTheCode.tsx";
import { SliderField } from "../SliderField.tsx";
import { withScripts } from "../subscripts.tsx";
import { WalkthroughControl } from "../WalkthroughControl.tsx";
import { MovingMirrorPlot } from "./MovingMirrorPlot.tsx";
import { SR11LiveWeave } from "./SR11LiveWeave.tsx";

function numericOf(item: PublishedResult | undefined): number | null {
  if (!item) return null;
  if (item.status === "value" && typeof item.value === "number") return item.value;
  return null;
}

function SnapshotReading({
  snapshot,
  quantityId,
  unit,
}: {
  snapshot: AcceptedSnapshot;
  quantityId: string;
  /** Printed after a number only: after a refusal's sentence it read as part of the sentence. */
  unit?: string;
}) {
  const item = snapshot.outputs.find((output) => output.quantityId === quantityId);
  if (!item) {
    return (
      <span data-quantity-id={quantityId}>
        This accepted snapshot does not include this reading.
      </span>
    );
  }
  if (item.status === "value" && typeof item.value === "number") {
    return (
      <span data-quantity-id={quantityId}>
        {/* The powers are in watts at the speed of light, around 10^8: a power of ten reads, nine
            digits do not. */}
        {Math.abs(item.value) >= 1e5 ? <Sci value={item.value} digits={4} /> : display(item.value)}
        {unit ? ` ${unit}` : ""}
      </span>
    );
  }
  if (item.status === "outside-domain" || item.status === "not-applicable") {
    return <span data-quantity-id={quantityId}>{item.reason}</span>;
  }
  return <span data-quantity-id={quantityId}>{statusMessage(item.status)}</span>;
}

type NumericKey = "beta" | "incidentAngleDeg" | "incidentEnergyDensity" | "mirrorArea";

const FIELD_LABELS: Readonly<Record<NumericKey, string>> = {
  beta: "Mirror velocity β = v/c in K",
  incidentAngleDeg: "Incident angle φ in K",
  incidentEnergyDensity: "Incident energy density u in K",
  mirrorArea: "Mirror surface area A_{m}",
};

// The manifest's prompts (scripts/generate-predict-prompts.mjs), one stable array for the gate.
const SR11_PROMPTS = PREDICT_PROMPTS["sr-11"] ?? [];

export function MovingMirrorLab({
  instanceId,
  restoreFromLocation = true,
  highlightPaper = false,
  example,
  title = "Moving mirror reflection and radiation pressure",
}: {
  example: PreparedSr11Example;
  instanceId?: string | undefined;
  restoreFromLocation?: boolean | undefined;
  highlightPaper?: boolean | undefined;
  title?: string;
}) {
  const id = useId();
  const session = useRetainedSession(
    {
      experimentId: "sr-11",
      instanceId: instanceId ?? `sr11-${id}`,
      sourceDigest: example?.sourceDigest,
    },
    (retainedId) => createSr11Session(retainedId, example),
    createReaderCheckpointBinding(SR11_TAPE),
  );
  const view = useInstrumentView(session);
  // A shared ?tape= link restores through this laboratory's own session (am-inst-permalink-tape-s677).
  const tapeLink = useLabTapeLink(
    SR11_TAPE,
    session,
    session.acceptedParameters(),
    true,
    undefined,
    { restoreFromLocation },
  );
  // Predict mode (am-inst-predict-mode-ti7m): the result waits for the reader's answer.
  const gate = usePredictGate("sr-11", SR11_PROMPTS);
  const [drafts, setDrafts] = useState<Partial<Record<NumericKey, string>>>({});
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  /**
   * The refusal OBJECT beside the sentence, so the chrome can mark the readouts stale (am-m79c).
   *
   * Set on the SESSION path, which carries a whole refusal. The typed-field guard in `commit` below
   * does not: it hand-rolls the parse that `readTypedNumber` performs, and that helper now carries a
   * registered code. Routing `commit` through it was left undone deliberately -- this lab's
   * FIELD_LABELS are sentence-initial phrases ("Mirror velocity b = v/c"), while the helper's label
   * reads mid-sentence ("the boost speed"), so the swap would print "Enter Mirror velocity b = v/c
   * as a number." Giving these four fields mid-sentence labels is a reader-facing copy change and
   * belongs to whoever owns this lab's wording, not to this repair.
   */
  const [refusal, setRefusal] = useState<RequestRefusal | null>(null);

  useEffect(() => {
    setReady(true);
  }, []);

  const snapshot = view.accepted ?? session.getServerSnapshot().accepted;
  if (!snapshot) return null;
  const p = snapshot.parameters as Sr11Parameters;

  function apply(parameters: Sr11Parameters) {
    const outcome = session.apply(parameters);
    if (outcome.kind === "refused") {
      setError(refusalSentence(outcome.refusal));
      setRefusal(outcome.refusal);
      return false;
    }
    setError("");
    setRefusal(null);
    return true;
  }

  function preset(change: Partial<Sr11Parameters>) {
    setDrafts({});
    apply({ ...p, ...change });
  }

  /**
   * Commit one typed or dragged value against the accepted settings.
   *
   * THE TYPED GUARD USED TO REFUSE HERE, with `${FIELD_LABELS[key]}: enter a number.` and no
   * registered code, which is a weaker copy of a check `validateSr11Parameters` already performs
   * for all four keys (parameters.ts:26, 51, 64, 76), each with `invalid-parameter`, the
   * parameterId, and a sentence in `details.requirements` that already reads mid-sentence --
   * "Enter the mirror velocity β as a number." The local guard fired first, so the validator's
   * coded refusal was unreachable from this form.
   *
   * Earlier today I left this alone on the grounds that routing it through the shared
   * `readTypedNumber` would print this lab's sentence-initial FIELD_LABELS mid-sentence ("Enter
   * Mirror velocity β = v/c as a number."). That was the wrong comparison: the validator already
   * has its own mid-sentence wording, so there is no copy decision to make, only a duplicate to
   * remove.
   *
   * EMPTY TEXT BECOMES NaN RATHER THAN FALLING THROUGH, which is the one thing this cannot delegate:
   * `Number("")` is 0, so a cleared field would otherwise APPLY zero without a word -- the defect
   * typedNumber.ts's own docblock exists for. A NaN reaches the validator intact, because
   * `optionalNumber` falls back only on an absent key and passes a present non-number through as
   * NaN, so every one of the four keys refuses it by name.
   */
  function commit(key: NumericKey, text: string) {
    const n = text.trim() === "" ? Number.NaN : Number(text.trim());
    if (apply({ ...p, [key]: n })) {
      setDrafts((d) => {
        const { [key]: _done, ...rest } = d;
        return rest;
      });
    } else {
      setDrafts((d) => ({ ...d, [key]: text }));
    }
  }

  function field(key: NumericKey) {
    return {
      id: `${id}-${key}`,
      label: FIELD_LABELS[key],
      value: drafts[key] ?? String(p[key]),
      onDraft: (v: string) => setDrafts((d) => ({ ...d, [key]: v })),
      onCommit: (v: string) => commit(key, v),
    };
  }

  // Older or partial accepted snapshots may predate these selected-frame readings. Their
  // absence cannot be filled from K's input angle or a guessed frequency reference.
  const incidentAngle = numericOf(
    snapshot.outputs.find((output) => output.quantityId === "incidentAngleInFrameDeg"),
  );
  const incidentFrequency = numericOf(
    snapshot.outputs.find((output) => output.quantityId === "incidentFrequencyRatio"),
  );
  const freqRatio = numericOf(result(snapshot, "frequencyRatio"));
  const phiReflDeg = numericOf(result(snapshot, "phiReflectedDeg"));
  const radPressure = numericOf(result(snapshot, "radiationPressure"));
  const radForce = numericOf(result(snapshot, "radiationForce"));
  const pInc = numericOf(result(snapshot, "incidentPower"));
  const pRefl = numericOf(result(snapshot, "reflectedPower"));
  const pWork = numericOf(result(snapshot, "workRate"));
  const pResidual = numericOf(result(snapshot, "energyBalanceResidual"));

  const isApplicable = freqRatio !== null && incidentAngle !== null && incidentFrequency !== null;
  const notApplicableItem = result(snapshot, "frequencyRatio");
  const notApplicableReason =
    "reason" in notApplicableItem
      ? notApplicableItem.reason
      : !isApplicable
        ? "The accepted result does not include the incident geometry in this frame."
        : undefined;
  const descriptionFrame = p.frame === "mirror" ? "mirror rest frame k" : "laboratory frame K";
  // One sentence for the status line: where the light leaves, at what frequency, and where the
  // arriving power goes.
  const statusSummary =
    incidentAngle !== null &&
    incidentFrequency !== null &&
    freqRatio !== null &&
    phiReflDeg !== null &&
    pInc !== null &&
    pRefl !== null &&
    pWork !== null
      ? `in the ${descriptionFrame}, the incident ray is at ${fixed(incidentAngle, 1)}° and the reflected ray at ${fixed(phiReflDeg, 1)}° from +x. Their frequencies are ${fixed(incidentFrequency, 4)} and ${fixed(freqRatio, 4)} times the original incident frequency in K; ${sentenceNumber(pInc)} W arrives, ${sentenceNumber(pRefl)} W leaves and ${sentenceNumber(pWork)} W is work done on the mirror.`
      : (notApplicableReason ?? "The reflection is not defined for these settings.");

  // Earned per snapshot (am-inst-execution-labels-5ywv): the build-time example is a static worked
  // example, an accepted recalculation a host calculation.
  const executionKind = executionStateKindFromHostLabel(
    deriveHostExecution(
      view,
      SR11_OUTPUTS,
      example.sourceDigest,
      snapshot === session.getServerSnapshot().accepted,
    ).label,
  );
  return (
    <section
      className="laboratory"
      aria-labelledby={`${id}-title`}
      data-instrument-id="sr-11"
      {...identity(snapshot)}
      {...instrumentRootAttributes(view)}
      {...labelRootAttributes(executionKind, view, "frequencyRatio")}
      data-source-digest={example.sourceDigest}
    >
      <header className="lab-heading">
        <div>
          <p className="eyebrow">Moving mirror reflection and radiation pressure</p>
          <h2 id={`${id}-title`}>{title}</h2>
        </div>
      </header>
      <div className="lab-status-row">
        <ExecutionChrome
          state={executionKind}
          view={view}
          validationRefusal={refusal}
          modelNote={modelNoteFromView(view, { notModeled: `${SR11_NOT_MODELED.join("; ")}.` })}
        />
      </div>

      <noscript>
        <p className="notice">
          JavaScript is off. This is a complete worked example calculated when the site was built.
          Frequency ratios, radiation pressure, and energy ledgers remain available; changing the
          settings requires JavaScript.
        </p>
      </noscript>

      <PredictGatePanels gate={gate} />
      <div className="lab-columns">
        <div>
          <fieldset disabled={!ready} className="lab-choice">
            <legend>Try</legend>
            <div className="actions">
              <button
                type="button"
                className="secondary"
                onClick={() => preset({ beta: 0.6, incidentAngleDeg: 0, frame: "lab" })}
              >
                Receding 0.6c (normal)
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => preset({ beta: -0.6, incidentAngleDeg: 0, frame: "lab" })}
              >
                Approaching -0.6c (head-on)
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => preset({ beta: 0.6, incidentAngleDeg: 30, frame: "lab" })}
              >
                Oblique 30° (0.6c)
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => preset({ beta: 0.6, incidentAngleDeg: 53.13010235, frame: "lab" })}
              >
                Interception limit (53.13°)
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => preset({ beta: 0.6, incidentAngleDeg: 0, frame: "mirror" })}
              >
                Mirror frame (0.6c)
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => preset({ beta: 0, incidentAngleDeg: 0, frame: "lab" })}
              >
                Stationary (β = 0)
              </button>
            </div>
          </fieldset>

          <fieldset disabled={!ready}>
            <SliderField {...field("beta")} unit="" min={-0.95} max={0.95} step={0.01} />
            <SliderField {...field("incidentAngleDeg")} unit="degrees" min={0} max={180} step={1} />
            <div className="input-field lab-slider">
              <label htmlFor={`${id}-frame`}>Description frame</label>
              <select
                id={`${id}-frame`}
                name="frame"
                value={p.frame}
                onChange={(event) =>
                  apply({ ...p, frame: event.currentTarget.value as "lab" | "mirror" })
                }
              >
                <option value="lab">Laboratory frame (K)</option>
                <option value="mirror">Mirror rest frame (k)</option>
              </select>
            </div>
            <ExperimentSettings contents="incident energy density, mirror area">
              <SliderField
                {...field("incidentEnergyDensity")}
                unit="energy per volume"
                min={0.1}
                max={100}
                step={0.1}
              />
              <SliderField {...field("mirrorArea")} unit="area" min={0.1} max={100} step={0.1} />
              {/* The recorded walkthrough, played into this session. Its records became
              carryable in f64267b03, when their checkpoint digests were recorded. */}
              <WalkthroughControl
                binding={SR11_TAPE}
                session={session}
                onPlayed={() => setDrafts({})}
              />
            </ExperimentSettings>
          </fieldset>
          {error ? (
            <p className="notice error" role="alert">
              {withScripts(error)} {KEPT_RESULT}
            </p>
          ) : null}
          <AcceptedStatus
            worked={snapshot === session.getServerSnapshot().accepted}
            summary={statusSummary}
            response={gate.response}
          />
          <LabTapeLink sharePath="/lab/sr-11/" link={withPredictions(tapeLink, gate)} />
        </div>

        <div className="lab-results" {...gate.response}>
          <MovingMirrorPlot
            beta={p.beta}
            incidentAngleDeg={incidentAngle ?? 0}
            incidentFrequencyRatio={incidentFrequency ?? 1}
            phiReflectedDeg={phiReflDeg ?? 0}
            frequencyRatio={freqRatio ?? 1}
            radiationPressure={radPressure ?? 0}
            radiationForce={radForce ?? 0}
            incidentPower={pInc ?? 0}
            reflectedPower={pRefl ?? 0}
            workRate={pWork ?? 0}
            energyBalanceResidual={pResidual ?? 0}
            frame={p.frame}
            isApplicable={isApplicable}
            notApplicableReason={notApplicableReason}
          />

          <h3>Values in the {descriptionFrame}</h3>
          <p>
            The input speed, incident angle and energy density describe the same beam and mirror in
            K. The frame selector changes the reported directions and power ledger. Both frequency
            ratios below use the original incident frequency in K as their reference; reflection in
            k leaves the incident and reflected frequencies equal.
          </p>
          <table>
            <caption>Wave reflection and energy ledger in the {descriptionFrame}.</caption>
            <tbody>
              <tr>
                <th scope="row">Incident direction in this frame</th>
                <td>
                  <SnapshotReading
                    snapshot={snapshot}
                    quantityId="incidentAngleInFrameDeg"
                    unit="°"
                  />
                </td>
              </tr>
              <tr>
                <th scope="row">Incident frequency / original incident frequency in K</th>
                <td>
                  <SnapshotReading snapshot={snapshot} quantityId="incidentFrequencyRatio" />
                </td>
              </tr>
              <tr>
                <th scope="row">Reflected frequency / original incident frequency in K</th>
                <td>
                  <SnapshotReading snapshot={snapshot} quantityId="frequencyRatio" />
                </td>
              </tr>
              <tr>
                <th scope="row">Reflected direction cosine in this frame</th>
                <td>
                  <SnapshotReading snapshot={snapshot} quantityId="cosPhiReflected" />
                </td>
              </tr>
              <tr>
                <th scope="row">Reflected direction in this frame</th>
                <td>
                  <SnapshotReading snapshot={snapshot} quantityId="phiReflectedDeg" unit="°" />
                </td>
              </tr>
              <tr>
                <th scope="row">Reflected amplitude / original incident amplitude in K</th>
                <td>
                  <SnapshotReading snapshot={snapshot} quantityId="amplitudeRatio" />
                </td>
              </tr>
              <tr>
                <th scope="row">Radiation pressure P</th>
                <td>
                  <SnapshotReading snapshot={snapshot} quantityId="radiationPressure" unit="Pa" />
                </td>
              </tr>
              <tr>
                <th scope="row">Radiation force F</th>
                <td>
                  <SnapshotReading snapshot={snapshot} quantityId="radiationForce" unit="N" />
                </td>
              </tr>
              <tr>
                <th scope="row">Incident power</th>
                <td>
                  <SnapshotReading snapshot={snapshot} quantityId="incidentPower" unit="W" />
                </td>
              </tr>
              <tr>
                <th scope="row">Reflected power</th>
                <td>
                  <SnapshotReading snapshot={snapshot} quantityId="reflectedPower" unit="W" />
                </td>
              </tr>
              <tr>
                <th scope="row">Work done on the mirror in this frame</th>
                <td>
                  <SnapshotReading snapshot={snapshot} quantityId="workRate" unit="W" />
                </td>
              </tr>
              <tr>
                <th scope="row">Energy balance residual</th>
                <td>
                  <SnapshotReading
                    snapshot={snapshot}
                    quantityId="energyBalanceResidual"
                    unit="W"
                  />
                </td>
              </tr>
            </tbody>
          </table>

          <p>
            At normal incidence with a receding mirror (β = 0.6), the incident power is 0.4 IA
            <sub>m</sub>, the reflected power 0.1 IA<sub>m</sub>, and the mirror receives mechanical
            work at the rate 0.3 IA<sub>m</sub>. Energy is conserved exactly, with zero residual.
          </p>
        </div>
      </div>
      {/* The caption follows the instrument it describes; above it, it came between a phone's heading and the result. */}
      <div {...gate.response}>
        <SR11LiveWeave
          session={session}
          suspended={refusal !== null}
          announcementsEnabled={gate.open}
          highlightPaper={highlightPaper}
        />
      </div>
      <p data-detail="0">
        <noscript>
          <b className="reading-label">In one breath</b>
        </noscript>
        {withScripts(SR11_CAPTION.r0)}
      </p>
      <p data-detail="1">
        <noscript>
          <b className="reading-label">Full explanation</b>
        </noscript>
        {withScripts(SR11_CAPTION.r1)}
      </p>
      <p data-detail="2" hidden>
        <noscript>
          <b className="reading-label">Every step</b>
        </noscript>
        {withScripts(SR11_CAPTION.r2)}
      </p>
      <LabMargin>{withScripts(SR11_CAPTION.r3)}</LabMargin>

      <ShowTheCode instrumentId="sr-11" listings={getKernelListingsForInstrument("sr-11")} />

      <p className="fine">Not modeled: {SR11_NOT_MODELED.join("; ")}.</p>
    </section>
  );
}

export function MovingMirrorComparison({ example }: { example: PreparedSr11Example }) {
  return <MovingMirrorLab example={example} />;
}
