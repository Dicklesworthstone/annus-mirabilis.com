"use client";

import { type FormEvent, useId, useState, useSyncExternalStore } from "react";
import {
  declaredDomains,
  domainRequirement,
} from "../../../experiments/controls/declaredDomain.ts";
import { readTypedNumber } from "../../../experiments/controls/typedNumber.ts";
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
  SR12_CAPTION,
  SR12_DEFAULTS,
  SR12_NOT_MODELED,
  SR12_OUTPUTS,
  type Sr12Parameters,
} from "../../../experiments/sr12/definition.ts";
import { validateSr12Parameters } from "../../../experiments/sr12/parameters.ts";
import { createSr12Session, type PreparedSr12Example } from "../../../experiments/sr12/session.ts";
import { SR12_TAPE } from "../../../experiments/sr12/tape.ts";
import { instrumentRootAttributes } from "../../../experiments/store/identityAttributes.ts";
import type { PublishedResult } from "../../../experiments/store/instanceStore.ts";
import { createReaderCheckpointBinding } from "../../../experiments/store/readerCheckpoint.ts";
import { useRetainedSession } from "../../../experiments/store/retainedSession.tsx";
import { SR12_READER_WEAVE } from "../../../reader/weave/chargeCurrentPassages.ts";
import { SessionResultWeave } from "../../../reader/weave/SessionResultWeave.tsx";
import { AcceptedStatus } from "../AcceptedStatus.tsx";
import { ExperimentSettings } from "../ExperimentSettings.tsx";
import { display, fixed, identity, result, sentenceNumber } from "../presentation.ts";
import { withScripts } from "../subscripts.tsx";
import { ChargeCurrentPlot } from "./ChargeCurrentPlot.tsx";
import "../labControls.css";
import { getKernelListingsForInstrument } from "../../../content/kernel/listings.ts";
import { useInstrumentView } from "../../../experiments/store/useExperimentSnapshot.ts";
import { PREDICT_PROMPTS } from "../../../generated/predict-prompts.ts";
import { KEPT_RESULT } from "../keptResult.ts";
import { LabMargin } from "../LabMargin.tsx";
import { PredictGatePanels, usePredictGate, withPredictions } from "../PredictGate.tsx";
import { ShowTheCode } from "../ShowTheCode.tsx";
import { WalkthroughControl } from "../WalkthroughControl.tsx";

const C_SI = 299792458;

function OutputReading({ item }: { item: PublishedResult | undefined }) {
  if (!item) return <span>Not computed at these settings.</span>;
  if (item.status === "value") {
    if (typeof item.value === "number") {
      return <span data-quantity-id={item.quantityId}>{display(item.value)}</span>;
    }
    // A vector arrives as a NumericView, not a Float64Array. Testing for Float64Array never
    // matched, so every vector reading fell through and printed the word "value".
    const view = item.value;
    const formatted = Array.from({ length: view.length }, (_, i) => display(view.at(i))).join(", ");
    return <span data-quantity-id={item.quantityId}>({formatted})</span>;
  }
  if (item.status === "not-applicable" || item.status === "outside-domain") {
    return <span data-quantity-id={item.quantityId}>{item.reason}</span>;
  }
  return <span data-quantity-id={item.quantityId}>{statusMessage(item.status)}</span>;
}

// The manifest's prompt (scripts/generate-predict-prompts.mjs), one stable array for the gate. It
// replaces a question this file kept for itself, drawn below the results it asked about.
const SR12_PROMPTS = PREDICT_PROMPTS["sr-12"] ?? [];

/**
 * The fields a reader types, as text, read on Apply (dispatch 165): parseFloat(field) || 0 turned a
 * cleared field into 0 and applied it without a word.
 */
type Sr12Typed = Readonly<{ boost: string; rho: string; jx: string }>;
function typedFrom(p: Sr12Parameters): Sr12Typed {
  return {
    boost: String(Number((p.boost / C_SI).toPrecision(12))),
    rho: String(p.chargeDensity),
    jx: String(p.currentDensityX),
  };
}
/** A typed boost that overflows once multiplied by c reads as outside the declared range. */
const BOOST_DOMAIN = declaredDomains("sr-12").boost;
const BOOST_TOO_LARGE = BOOST_DOMAIN
  ? domainRequirement(BOOST_DOMAIN, { label: "Boost speed", unit: "c", scale: 1 / C_SI })
  : "Enter a boost speed below the speed of light.";

export function ChargeCurrentLab({
  instanceId,
  restoreFromLocation = true,
  highlightPaper = false,
  example,
  title = "Charge and current density in moving frames",
}: {
  example: PreparedSr12Example;
  instanceId?: string | undefined;
  restoreFromLocation?: boolean | undefined;
  highlightPaper?: boolean;
  title?: string;
}) {
  const id = useId();
  const session = useRetainedSession(
    {
      experimentId: "sr-12",
      instanceId: instanceId ?? `sr12-${id}`,
      sourceDigest: example?.sourceDigest,
    },
    (retainedId) => createSr12Session(retainedId, example),
    createReaderCheckpointBinding(SR12_TAPE),
  );
  const view = useInstrumentView(session);
  // A shared ?tape= link restores through this laboratory's own session (am-inst-permalink-tape-s677).
  const tapeLink = useLabTapeLink(
    SR12_TAPE,
    session,
    session.acceptedParameters(),
    true,
    /*
     * BOTH halves of the form, as this laboratory's own apply handler does. `typed` holds the TEXT
     * in the number inputs, so updating `draft` alone left a reader who opened a shared link
     * looking at the restored results beside the previous numbers -- and re-applying without
     * retyping would have sent the stale text back. SR-09 and SR-10 always called both.
     */
    (restored) => {
      setDraft({ ...restored });
      setTyped(typedFrom(restored));
    },
    { restoreFromLocation },
  );
  // Predict mode (am-inst-predict-mode-ti7m): the result waits for the reader's answer.
  const gate = usePredictGate("sr-12", SR12_PROMPTS);
  const [draft, setDraft] = useState<Sr12Parameters>(() => ({ ...session.acceptedParameters() }));
  const [typed, setTyped] = useState<Sr12Typed>(() => typedFrom(session.acceptedParameters()));
  const [error, setError] = useState("");
  /**
   * The refusal OBJECT beside the sentence, so the chrome can mark the readouts stale (am-m79c).
   *
   * Every refusal this form raises has one: the session's and the validator's always did, and the
   * typed fields gained theirs when readTypedNumber began carrying a registered code. Before that a
   * reader who typed a non-numeric value was told why and was not told that the numbers beside the
   * message still belonged to the previous settings.
   */
  const [refusal, setRefusal] = useState<RequestRefusal | null>(null);
  function refuse(raised: RequestRefusal, sentence: string) {
    setError(sentence);
    setRefusal(raised);
  }
  function accept() {
    setError("");
    setRefusal(null);
  }

  const snapshot = view.accepted ?? session.getServerSnapshot().accepted;
  if (!snapshot) return null;
  const p = snapshot.parameters as unknown as Sr12Parameters;
  // The slider follows the typed boost while it is one the slider can show; otherwise it keeps the
  // applied boost, and Apply names the problem.
  const typedBoost = typed.boost.trim() === "" ? Number.NaN : Number(typed.boost);
  const sliderBoost = Math.abs(typedBoost) <= 0.95 ? typedBoost : draft.boost / C_SI;

  function apply(parameters: Sr12Parameters) {
    const outcome = session.apply(parameters);
    if (outcome.kind === "refused") {
      refuse(outcome.refusal, refusalSentence(outcome.refusal));
      return;
    }
    setDraft(parameters);
    setTyped(typedFrom(parameters));
    accept();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const boost = readTypedNumber(typed.boost, "the boost speed", (v) => v * C_SI, BOOST_TOO_LARGE);
    if (boost.kind === "refused") return refuse(boost.refusal, boost.requirement);
    const rho = readTypedNumber(typed.rho, "the charge density ρ");
    if (rho.kind === "refused") return refuse(rho.refusal, rho.requirement);
    const jx = readTypedNumber(typed.jx, "the current density Jx");
    if (jx.kind === "refused") return refuse(jx.refusal, jx.requirement);
    const checked = validateSr12Parameters({
      ...draft,
      boost: boost.value,
      chargeDensity: rho.value,
      currentDensityX: jx.value,
    });
    if (checked.kind !== "accepted") {
      refuse(checked.refusal, refusalSentence(checked.refusal));
      return;
    }
    apply(checked.data);
  }

  const rhoStat = result(snapshot, "chargeDensityStationary");
  const rhoMov = result(snapshot, "chargeDensityMoving");
  const jStat = result(snapshot, "currentDensityStationary");
  const jMov = result(snapshot, "currentDensityMoving");
  const invSI = result(snapshot, "fourCurrentInvariant");
  const gRes = result(snapshot, "lorentzFactor");
  const contStat = result(snapshot, "continuityResidualStationary");
  const contMov = result(snapshot, "continuityResidualMoving");
  const legPos = result(snapshot, "loopLegChargePositive");
  const legNeg = result(snapshot, "loopLegChargeNegative");
  const loopTot = result(snapshot, "loopTotalCharge");
  const sphereStat = result(snapshot, "sphereTotalChargeStationary");
  const sphereMov = result(snapshot, "sphereTotalChargeMoving");
  // One sentence for the status line: the charge density in each frame, and what it means for
  // the neutrality a reader is asked to predict.
  const rhoK =
    rhoStat?.status === "value" && typeof rhoStat.value === "number" ? rhoStat.value : null;
  const rhoPrime =
    rhoMov?.status === "value" && typeof rhoMov.value === "number" ? rhoMov.value : null;
  const charge = (rho: number) =>
    rho === 0 ? "neutral" : rho < 0 ? "negatively charged" : "positively charged";
  const statusSummary =
    rhoK === null || rhoPrime === null
      ? "the moving frame's charge density is not computed at these settings."
      : `in the laboratory the charge density is ${sentenceNumber(rhoK)} C/m³ (${charge(rhoK)}); described from the frame moving at ${fixed(p.boost / C_SI, 3)}c it is ${sentenceNumber(rhoPrime)} C/m³ (${charge(rhoPrime)}).`;

  const presets = [
    {
      id: "sr-12-neutral-conductor-0.6",
      label: "Neutral conductor (0.6c)",
      params: {
        mode: "neutral-conductor" as const,
        chargeDensity: 0,
        currentDensityX: 1,
        boost: 0.6 * C_SI,
      },
    },
    {
      id: "sr-12-convection-0.5c",
      label: "Convection current (0.5c to 0.6c)",
      params: {
        mode: "convection" as const,
        chargeDensity: 1,
        carrierVelocityX: 0.5 * C_SI,
        boost: 0.6 * C_SI,
      },
    },
    {
      id: "sr-12-moving-sphere-0.6c",
      label: "Moving sphere (0.6c)",
      params: {
        mode: "moving-sphere" as const,
        chargeDensity: 1,
        sphereRadius: 1,
        boost: 0.6 * C_SI,
      },
    },
    {
      id: "sr-12-gaussian-pulse-0.5c",
      label: "Gaussian pulse continuity (0.5c)",
      params: {
        mode: "gaussian-pulse" as const,
        pulseAmplitude: 1,
        carrierVelocityX: 0.5 * C_SI,
        pulseWidth: 1,
        boost: 0.6 * C_SI,
      },
    },
    {
      id: "sr-12-current-loop-0.6c",
      label: "Current loop (0.6c)",
      params: {
        mode: "current-loop" as const,
        loopCurrent: 1,
        loopLengthX: 1,
        loopLengthY: 0.5,
        boost: 0.6 * C_SI,
      },
    },
  ];

  // Earned per snapshot (am-inst-execution-labels-5ywv): the build-time example is a static worked
  // example, an accepted recalculation a host calculation.
  const executionKind = executionStateKindFromHostLabel(
    deriveHostExecution(
      view,
      SR12_OUTPUTS,
      example.sourceDigest,
      snapshot === session.getServerSnapshot().accepted,
    ).label,
  );
  return (
    <section
      className="laboratory"
      aria-labelledby={`${id}-title`}
      data-instrument-id="sr-12"
      {...identity(snapshot)}
      {...instrumentRootAttributes(view)}
      {...labelRootAttributes(executionKind, view, "chargeDensityStationary")}
      data-source-digest={example.sourceDigest}
    >
      <header className="lab-heading">
        <div>
          <p className="eyebrow">Special relativity §9</p>
          <h2 id={`${id}-title`}>{title}</h2>
        </div>
      </header>
      <div className="lab-status-row">
        <ExecutionChrome
          state={executionKind}
          view={view}
          validationRefusal={refusal}
          modelNote={modelNoteFromView(view, { notModeled: `${SR12_NOT_MODELED.join("; ")}.` })}
        />
      </div>

      <noscript>
        <p className="notice">
          JavaScript is off. This is a complete worked example calculated when the site was built,
          and its values and explanations remain available. The controls need JavaScript to respond.
        </p>
      </noscript>

      {/* Asked first: the question, then the result it asks about. */}
      <PredictGatePanels gate={gate} />

      {/* Presets */}
      {/* Main interactive visualization */}
      <div {...gate.response}>
        <ChargeCurrentPlot
          rhoStationary={rhoStat}
          rhoMoving={rhoMov}
          jStationary={jStat}
          jMoving={jMov}
          lorentzFactor={gRes}
          boostFraction={p.boost / C_SI}
          mode={p.mode}
          loopLegChargePos={legPos}
          loopLegChargeNeg={legNeg}
          loopTotal={loopTot}
          sphereTotalStationary={sphereStat}
          sphereTotalMoving={sphereMov}
        />
      </div>

      {/* Unit System Explanatory Note */}
      <aside
        className="notice"
        style={{
          margin: "1rem 0",
          fontSize: "var(--type-fine)",
          display: "flex",
          flexDirection: "column",
          gap: "0.5rem",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: "0.5rem",
          }}
        >
          <span id={`${id}-unit-label`} style={{ fontWeight: 600 }}>
            Unit-system modernization
          </span>
          <fieldset aria-labelledby={`${id}-unit-label`} className="button-group">
            <button
              type="button"
              className={p.unitLayer === "si" ? "button compact" : "button secondary compact"}
              aria-pressed={p.unitLayer === "si"}
              onClick={() => apply({ ...p, unitLayer: "si" })}
            >
              SI (modern)
            </button>
            <button
              type="button"
              className={p.unitLayer === "gaussian" ? "button compact" : "button secondary compact"}
              aria-pressed={p.unitLayer === "gaussian"}
              onClick={() => apply({ ...p, unitLayer: "gaussian" })}
            >
              Gaussian 1905 (§9)
            </button>
          </fieldset>
        </div>
        <p style={{ margin: 0 }}>
          Einstein’s 1905 paper employs Gaussian (CGS) units where Coulomb’s constant is 1 and
          Maxwell’s divergence equation contains a 4π factor (div E = 4πρ). In modern SI, div E =
          ρ/ε₀ where ε₀ = 1/(μ₀c²). Charge and current ratios remain identical across unit systems.
        </p>
      </aside>

      {/* Controls Form */}
      {/* The presets follow the visualization they set, as the family's "Try" group does; above it
          they were 208px between a phone's heading and the result. */}
      {/* A group of toggles, not a navigation landmark: nav is for links to elsewhere. */}
      <fieldset aria-label="Presets" className="preset-list" style={{ marginBottom: "1rem" }}>
        {presets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={p.mode === preset.params.mode ? "button" : "button secondary"}
            aria-pressed={p.mode === preset.params.mode}
            onClick={() => apply({ ...p, ...preset.params })}
          >
            {preset.label}
          </button>
        ))}
      </fieldset>

      <form
        noValidate
        onSubmit={submit}
        className="lab-controls"
        style={{ display: "flex", flexDirection: "column", gap: "1rem", paddingTop: "0.5rem" }}
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(220px, 100%), 1fr))",
            gap: "1rem",
            maxWidth: "36rem",
          }}
        >
          <div
            className="input-field"
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "0.25rem",
              fontSize: "var(--type-fine)",
            }}
          >
            <label htmlFor={`${id}-boost-range`} style={{ fontWeight: 500 }}>
              Observer boost speed (v/c): {fixed(sliderBoost, 3)}
            </label>
            <input
              id={`${id}-boost-range`}
              type="range"
              min="-0.95"
              max="0.95"
              step="0.01"
              value={sliderBoost}
              onChange={(e) => setTyped({ ...typed, boost: e.target.value })}
              style={{ width: "100%" }}
            />
            <label
              htmlFor={`${id}-boost-number`}
              style={{
                position: "absolute",
                width: 1,
                height: 1,
                padding: 0,
                margin: -1,
                overflow: "hidden",
                clip: "rect(0, 0, 0, 0)",
                whiteSpace: "nowrap",
                border: 0,
              }}
            >
              Observer boost speed, typed (v/c)
            </label>
            <input
              id={`${id}-boost-number`}
              type="number"
              min="-0.95"
              max="0.95"
              step="0.01"
              value={typed.boost}
              onChange={(e) => setTyped({ ...typed, boost: e.target.value })}
              style={{ fontSize: "var(--type-fine)" }}
            />
          </div>
        </div>

        {error && (
          <div
            className="notice"
            role="alert"
            style={{
              padding: "0.5rem 0.75rem",
              borderLeftColor: "var(--accent)",
              color: "var(--accent)",
              fontSize: "var(--type-fine)",
            }}
          >
            {error} {KEPT_RESULT}
          </div>
        )}

        <div className="button-group">
          <button type="submit" className="button">
            Apply parameters
          </button>
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              setDraft({ ...SR12_DEFAULTS });
              apply({ ...SR12_DEFAULTS });
            }}
          >
            Reset defaults
          </button>
        </div>

        <ExperimentSettings contents="the charge density and the current density along x">
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(min(220px, 100%), 1fr))",
              gap: "1rem",
            }}
          >
            <div
              className="input-field"
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "0.25rem",
                fontSize: "var(--type-fine)",
              }}
            >
              <label htmlFor={`${id}-charge-density`} style={{ fontWeight: 500 }}>
                Charge density ρ (C/m³)
              </label>
              <input
                id={`${id}-charge-density`}
                type="number"
                step="0.1"
                value={typed.rho}
                onChange={(e) => setTyped({ ...typed, rho: e.target.value })}
                aria-describedby={`${id}-charge-density-hint`}
                style={{ fontSize: "var(--type-fine)" }}
              />
              <span
                id={`${id}-charge-density-hint`}
                className="fine"
                style={{ fontSize: "var(--type-fine)" }}
              >
                Set 0 for neutral conductor
              </span>
            </div>

            <div
              className="input-field"
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "0.25rem",
                fontSize: "var(--type-fine)",
              }}
            >
              <label htmlFor={`${id}-current-density-x`} style={{ fontWeight: 500 }}>
                Current density J<sub>x</sub> (A/m²)
              </label>
              <input
                id={`${id}-current-density-x`}
                type="number"
                step="0.1"
                value={typed.jx}
                onChange={(e) => setTyped({ ...typed, jx: e.target.value })}
                aria-describedby={`${id}-current-density-x-hint`}
                style={{ fontSize: "var(--type-fine)" }}
              />
              <span
                id={`${id}-current-density-x-hint`}
                className="fine"
                style={{ fontSize: "var(--type-fine)" }}
              >
                Conduction current along x
              </span>
            </div>
          </div>
          <p className="fine">Changes here apply with Apply parameters.</p>
          {/* The recorded walkthrough, played into this session. Its records became
              carryable in f64267b03, when their checkpoint digests were recorded. */}
          <WalkthroughControl
            binding={SR12_TAPE}
            session={session}
            onPlayed={(parameters) => {
              setDraft({ ...(parameters as Sr12Parameters) });
              setTyped(typedFrom(parameters as Sr12Parameters));
            }}
          />
        </ExperimentSettings>
      </form>
      <AcceptedStatus
        worked={snapshot === session.getServerSnapshot().accepted}
        summary={statusSummary}
        response={gate.response}
      />
      <LabTapeLink sharePath="/lab/sr-12/" link={withPredictions(tapeLink, gate)} />

      {/* Telemetry Output Table */}
      {/* tabIndex IS THE KEYBOARD'S ONLY ROUTE INTO THIS TABLE WITHOUT A SCRIPT. It measures
          354px/252px at 320px, so 102 pixels are off screen, and WCAG 2.1.1 wants a focusable
          container. With scripts, initFormulaOverflow already adds this attribute at runtime; this
          authored one changes nothing for that reader and gives the no-script reader the same
          route. Measured by scripts/e2e/recordedRegionsFit.e2e.test.ts in both script states. */}
      <section
        {...gate.response}
        className="table-scroll"
        tabIndex={0}
        aria-label="Charge and current density telemetry across frames"
        style={{
          overflowX: "auto",
          border: "1px solid var(--line)",
          borderRadius: "0.25rem",
          margin: "1rem 0",
        }}
      >
        <table
          style={{
            width: "100%",
            fontSize: "var(--type-fine)",
            textAlign: "left",
            borderCollapse: "collapse",
          }}
        >
          <thead>
            <tr style={{ background: "var(--wash)", borderBottom: "1px solid var(--line)" }}>
              <th style={{ padding: "0.5rem var(--table-cell-x)" }}>Quantity</th>
              <th style={{ padding: "0.5rem var(--table-cell-x)" }}>Stationary frame (K)</th>
              <th style={{ padding: "0.5rem var(--table-cell-x)" }}>Moving frame (k)</th>
              <th style={{ padding: "0.5rem var(--table-cell-x)" }}>Unit</th>
              <th style={{ padding: "0.5rem var(--table-cell-x)" }}>Lorentz transformation law</th>
            </tr>
          </thead>
          <tbody>
            <tr style={{ borderBottom: "1px solid var(--line)" }}>
              <td style={{ padding: "0.5rem var(--table-cell-x)", fontWeight: 500 }}>
                Charge density ρ
              </td>
              <td style={{ padding: "0.5rem var(--table-cell-x)" }}>
                <OutputReading item={rhoStat} />
              </td>
              <td
                style={{
                  padding: "0.5rem var(--table-cell-x)",
                  fontFamily: "var(--font-mono)",
                  color: "var(--accent)",
                }}
              >
                <OutputReading item={rhoMov} />
              </td>
              <td style={{ padding: "0.5rem var(--table-cell-x)", color: "var(--muted)" }}>C/m³</td>
              <td style={{ padding: "0.5rem var(--table-cell-x)", color: "var(--muted)" }}>
                ρ′ = γ(ρ − vJ<sub>x</sub>/c²)
              </td>
            </tr>
            <tr style={{ borderBottom: "1px solid var(--line)" }}>
              <td style={{ padding: "0.5rem var(--table-cell-x)", fontWeight: 500 }}>
                Current density J<sub>x</sub>
              </td>
              <td style={{ padding: "0.5rem var(--table-cell-x)" }}>
                <OutputReading item={jStat} />
              </td>
              <td style={{ padding: "0.5rem var(--table-cell-x)", fontFamily: "var(--font-mono)" }}>
                <OutputReading item={jMov} />
              </td>
              <td style={{ padding: "0.5rem var(--table-cell-x)", color: "var(--muted)" }}>A/m²</td>
              <td style={{ padding: "0.5rem var(--table-cell-x)", color: "var(--muted)" }}>
                J′<sub>x</sub> = γ(J<sub>x</sub> − vρ)
              </td>
            </tr>
            <tr style={{ borderBottom: "1px solid var(--line)" }}>
              <td style={{ padding: "0.5rem var(--table-cell-x)", fontWeight: 500 }}>
                Lorentz factor γ
              </td>
              <td style={{ padding: "0.5rem var(--table-cell-x)" }} colSpan={2}>
                <OutputReading item={gRes} />
              </td>
              <td style={{ padding: "0.5rem var(--table-cell-x)", color: "var(--muted)" }}>1</td>
              <td style={{ padding: "0.5rem var(--table-cell-x)", color: "var(--muted)" }}>
                1 / √(1 − v²/c²)
              </td>
            </tr>
            <tr style={{ borderBottom: "1px solid var(--line)" }}>
              <td style={{ padding: "0.5rem var(--table-cell-x)", fontWeight: 500 }}>
                Four-current invariant (cρ)² − |J|²
              </td>
              <td style={{ padding: "0.5rem var(--table-cell-x)" }} colSpan={2}>
                <OutputReading item={invSI} />
              </td>
              <td style={{ padding: "0.5rem var(--table-cell-x)", color: "var(--muted)" }}>
                A²/m⁴
              </td>
              <td style={{ padding: "0.5rem var(--table-cell-x)", color: "var(--muted)" }}>
                Exact scalar invariant across all frames
              </td>
            </tr>
            {p.mode === "current-loop" && (
              <>
                <tr style={{ borderBottom: "1px solid var(--line)" }}>
                  <td style={{ padding: "0.5rem var(--table-cell-x)", fontWeight: 500 }}>
                    Charge on the loop's top leg (+x)
                  </td>
                  <td style={{ padding: "0.5rem var(--table-cell-x)" }}>0 C</td>
                  <td
                    style={{
                      padding: "0.5rem var(--table-cell-x)",
                      fontFamily: "var(--font-mono)",
                      color: "var(--accent)",
                    }}
                  >
                    <OutputReading item={legPos} />
                  </td>
                  <td style={{ padding: "0.5rem var(--table-cell-x)", color: "var(--muted)" }}>
                    C
                  </td>
                  <td style={{ padding: "0.5rem var(--table-cell-x)", color: "var(--muted)" }}>
                    q′<sub>+</sub> = −vIl<sub>x</sub>/c²
                  </td>
                </tr>
                <tr style={{ borderBottom: "1px solid var(--line)" }}>
                  <td style={{ padding: "0.5rem var(--table-cell-x)", fontWeight: 500 }}>
                    Charge on the loop's bottom leg (−x)
                  </td>
                  <td style={{ padding: "0.5rem var(--table-cell-x)" }}>0 C</td>
                  <td
                    style={{
                      padding: "0.5rem var(--table-cell-x)",
                      fontFamily: "var(--font-mono)",
                      color: "var(--plot)",
                    }}
                  >
                    <OutputReading item={legNeg} />
                  </td>
                  <td style={{ padding: "0.5rem var(--table-cell-x)", color: "var(--muted)" }}>
                    C
                  </td>
                  <td style={{ padding: "0.5rem var(--table-cell-x)", color: "var(--muted)" }}>
                    q′<sub>−</sub> = +vIl<sub>x</sub>/c²
                  </td>
                </tr>
                <tr style={{ borderBottom: "1px solid var(--line)" }}>
                  <td style={{ padding: "0.5rem var(--table-cell-x)", fontWeight: 500 }}>
                    Total charge on the loop
                  </td>
                  <td style={{ padding: "0.5rem var(--table-cell-x)" }}>0 C</td>
                  <td
                    style={{
                      padding: "0.5rem var(--table-cell-x)",
                      fontFamily: "var(--font-mono)",
                      fontWeight: 600,
                    }}
                  >
                    <OutputReading item={loopTot} />
                  </td>
                  <td style={{ padding: "0.5rem var(--table-cell-x)", color: "var(--muted)" }}>
                    C
                  </td>
                  <td style={{ padding: "0.5rem var(--table-cell-x)", color: "var(--muted)" }}>
                    Q′ = q′<sub>+</sub> + q′<sub>−</sub> = 0 (charge conservation)
                  </td>
                </tr>
              </>
            )}
            {p.mode === "moving-sphere" && (
              <tr style={{ borderBottom: "1px solid var(--line)" }}>
                <td style={{ padding: "0.5rem var(--table-cell-x)", fontWeight: 500 }}>
                  Total charge on the sphere, Q
                </td>
                <td style={{ padding: "0.5rem var(--table-cell-x)" }}>
                  <OutputReading item={sphereStat} />
                </td>
                <td
                  style={{
                    padding: "0.5rem var(--table-cell-x)",
                    fontFamily: "var(--font-mono)",
                    fontWeight: 600,
                  }}
                >
                  <OutputReading item={sphereMov} />
                </td>
                <td style={{ padding: "0.5rem var(--table-cell-x)", color: "var(--muted)" }}>C</td>
                <td style={{ padding: "0.5rem var(--table-cell-x)", color: "var(--muted)" }}>
                  Q′ = Q (exact invariance of total charge)
                </td>
              </tr>
            )}
            {p.mode === "gaussian-pulse" && (
              <tr style={{ borderBottom: "1px solid var(--line)" }}>
                <td style={{ padding: "0.5rem var(--table-cell-x)", fontWeight: 500 }}>
                  Continuity residual ∂ρ/∂t + div J
                </td>
                <td style={{ padding: "0.5rem var(--table-cell-x)" }}>
                  <OutputReading item={contStat} />
                </td>
                <td
                  style={{ padding: "0.5rem var(--table-cell-x)", fontFamily: "var(--font-mono)" }}
                >
                  <OutputReading item={contMov} />
                </td>
                <td style={{ padding: "0.5rem var(--table-cell-x)", color: "var(--muted)" }}>
                  A/m³
                </td>
                <td style={{ padding: "0.5rem var(--table-cell-x)", color: "var(--muted)" }}>
                  0 in all inertial frames
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      <div {...gate.response}>
        <SessionResultWeave
          session={session}
          binding={SR12_READER_WEAVE}
          suspended={refusal !== null || error.length > 0}
          announcementsEnabled={gate.open}
          highlightPaper={highlightPaper}
        />
      </div>

      {/* Editorial Explanations (R0-R3) */}
      {/* The four readings follow the reader's detail setting, as on every other laboratory: direct
          children of the lab root, which labShell.css's detail rules select. */}
      <p data-detail="0">
        <noscript>
          <b className="reading-label">In one breath</b>
        </noscript>
        {withScripts(SR12_CAPTION.r0)}
      </p>
      <p data-detail="1">
        <noscript>
          <b className="reading-label">Full explanation</b>
        </noscript>
        {withScripts(SR12_CAPTION.r1)}
      </p>
      <p data-detail="2" hidden>
        <noscript>
          <b className="reading-label">Every step</b>
        </noscript>
        {withScripts(SR12_CAPTION.r2)}
      </p>
      <LabMargin>{withScripts(SR12_CAPTION.r3)}</LabMargin>

      <footer
        className="fine"
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "0.5rem",
          paddingTop: "1rem",
          borderTop: "1px solid var(--line)",
          marginTop: "1rem",
        }}
      >
        <div style={{ paddingTop: "0.5rem", fontSize: "var(--type-fine)" }}>
          <strong>Not modeled:</strong> {SR12_NOT_MODELED.join("; ")}.
        </div>
      </footer>
      {/* The reader can read the evaluator that produced these numbers (am-f3e4). */}
      <ShowTheCode instrumentId="sr-12" listings={getKernelListingsForInstrument("sr-12")} />
    </section>
  );
}
