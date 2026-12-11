"use client";

import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { getKernelListingsForInstrument } from "../../../content/kernel/listings.ts";
import { useJourneyRecordingPublisher } from "../../../discovery/JourneyRecordingContext.tsx";
import { ExecutionChrome } from "../../../experiments/labels/ExecutionChrome.tsx";
import { executionStateKindFromHostLabel } from "../../../experiments/labels/executionLabelFor.ts";
import { modelNoteFromView } from "../../../experiments/labels/modelNoteData.ts";
import { executionLabelAttributes } from "../../../experiments/labels/resultAttributes.ts";
import { fromMe03Draft, toMe03Draft } from "../../../experiments/me03/controls.ts";
import {
  ME03_CAPTION,
  ME03_DEFAULTS,
  ME03_NOT_MODELED,
  ME03_OUTPUTS,
  ME03_PRESETS,
  type Me03Boundary,
  type Me03CardId,
  type Me03Mode,
  type Me03Notation,
  type Me03Parameters,
  type Me03PulseSystem,
  type Me03RadiationDisposition,
} from "../../../experiments/me03/definition.ts";
import { decodeMe03Settings } from "../../../experiments/me03/permalink.ts";
import { buildMe03BoxScale, validateMe03BoxScale } from "../../../experiments/me03/scale.ts";
import {
  createMe03Session,
  evaluateMe03,
  evaluatePhotonBox,
  type PreparedMe03Example,
} from "../../../experiments/me03/session.ts";
import { ME03_TAPE } from "../../../experiments/me03/tape.ts";
import { LabTapeLink, useLabTapeLink } from "../../../experiments/permalink/LabTapeLink.tsx";
import { deriveHostExecution } from "../../../experiments/provenance/executionState.ts";
import type { RequestRefusal } from "../../../experiments/results/refusals.ts";
import { instrumentRootAttributes } from "../../../experiments/store/identityAttributes.ts";
import { ExperimentSettings } from "../ExperimentSettings.tsx";
import { ShowTheCode } from "../ShowTheCode.tsx";
import { withScripts } from "../subscripts.tsx";
import { WalkthroughControl } from "../WalkthroughControl.tsx";
import { BoundaryControlledComparison } from "./BoundaryControlledComparison.tsx";
import { BoundaryLedgerPlot } from "./BoundaryLedgerPlot.tsx";
import { PhotonBoxPlot } from "./PhotonBoxPlot.tsx";
import "../labControls.css";
import "./me03.css";
import "../showTheCode.css";
import { useInstrumentView } from "../../../experiments/store/useExperimentSnapshot.ts";
import labDigests from "../../../generated/lab-source-digests.json";
import { PREDICT_PROMPTS } from "../../../generated/predict-prompts.ts";
import { AcceptedStatus } from "../AcceptedStatus.tsx";
import { KEPT_RESULT } from "../keptResult.ts";
import { LabMargin } from "../LabMargin.tsx";
import { PredictGatePanels, usePredictGate, withPredictions } from "../PredictGate.tsx";
import { numberText, sentenceNumber } from "../presentation.ts";

/** The energy figure's kind, in words: the card carried its id ("radiated-power") to the reader. */
const ENERGY_FIGURE_WORDS: Readonly<Record<string, string>> = {
  "decay-energy-per-event": "energy released per decay",
  "radiated-power": "power radiated",
  "heat-of-combustion": "heat of combustion",
  "heat-release-rate": "rate of heat release",
  "electrical-input": "electrical input",
  "stated-transfer": "stated energy transfer",
};

// The manifest's prompts (scripts/generate-predict-prompts.mjs), one stable array per mode for the
// gate. They replace the lab's use of ME03_PROMPTS, a TypeScript copy box.test.ts still reads.
const ME03_SEALED_PROMPTS = (PREDICT_PROMPTS["me-03"] ?? []).filter(
  (p) => p.promptId === "me-03-predict-sealed-box",
);
const ME03_BOX_PROMPTS = (PREDICT_PROMPTS["me-03"] ?? []).filter(
  (p) => p.promptId === "me-03-predict-box-light-mass",
);
const ME03_MODERN_PROMPTS = (PREDICT_PROMPTS["me-03"] ?? []).filter(
  (p) => p.promptId === "me-03-predict-modern-recoil",
);

export function BoundaryLedgerLab({
  instanceId,
  restoreFromLocation = true,
  example,
  title = "System-boundary energy ledger with cited energy-source cards",
  session: sharedSession,
  showComparison = true,
  journeyRecording = false,
}: {
  example?: PreparedMe03Example | undefined;
  instanceId?: string | undefined;
  restoreFromLocation?: boolean | undefined;
  title?: string | undefined;
  /**
   * A session owned by the component that embeds the lab, so that something beside it reads the
   * same accepted snapshot (the mass-energy journey's check against the world). Omitted, the lab
   * owns its own, as on /lab/me-03/.
   */
  session?: ReturnType<typeof createMe03Session> | undefined;
  /** Chapter investigations capture their shared owner; the optional comparison owns a separate run. */
  showComparison?: boolean;
  /** Publish only the primary journey check's accepted recording for source detours. */
  journeyRecording?: boolean;
}) {
  const id = useId();
  const [session] = useState(
    () =>
      sharedSession ??
      createMe03Session(instanceId ?? `me03-${id}`, example?.parameters ?? ME03_DEFAULTS),
  );

  const view = useInstrumentView(session);
  const draftRevision = useRef(0);
  // A shared ?tape= link restores through this laboratory's own session (am-inst-permalink-tape-s677).
  const tapeLink = useLabTapeLink(
    ME03_TAPE,
    session,
    session.acceptedParameters(),
    true,
    (restored, predictions) => {
      setDraft(toMe03Draft(restored));
      setError("");
      setRefusalCode(null);
      setRefusal(null);
      setLinkNote("");
      setLinkPending(false);
      gate.restore(predictions ?? []);
    },
    { restoreFromLocation: restoreFromLocation && !sharedSession, draftRevision },
  );
  useJourneyRecordingPublisher("me-03", tapeLink, journeyRecording);

  const fallbackParams = example?.parameters ?? ME03_DEFAULTS;
  const accepted = view.accepted;
  // Earned per snapshot (am-inst-execution-labels-5ywv), in both the boundary and the 1906 box mode:
  // the build-time example is a static worked example, an accepted recalculation a host
  // calculation; an example without a source digest earns no label at all.
  const executionKind = executionStateKindFromHostLabel(
    deriveHostExecution(
      view,
      ME03_OUTPUTS,
      example?.sourceDigest ?? "",
      accepted !== undefined && accepted === session.getServerSnapshot().accepted,
    ).label,
  );
  const p = (accepted?.parameters ?? fallbackParams) as Me03Parameters;
  const [draft, setDraft] = useState(() => toMe03Draft(p));
  const [error, setError] = useState("");
  const [refusalCode, setRefusalCode] = useState<string | null>(null);
  /**
   * The refusal OBJECT, beside the code this lab already tracked, so the chrome can mark the
   * readouts stale (am-m79c).
   *
   * `refusalCode` is a string and already reaches `data-refusal-code`, which is why the form sweep
   * counted this lab as carrying a code while recording that it marked no staleness: a code alone
   * is not something `CurrencyForView` can read. The whole refusal was already in hand here -- the
   * lines above pull `requirements` and `code` out of `outcome.refusal.details` -- so nothing new is
   * computed, it is only kept.
   */
  const [refusal, setRefusal] = useState<RequestRefusal | null>(null);
  const [linkNote, setLinkNote] = useState("");
  const [linkPending, setLinkPending] = useState(false);

  const isBox = p.mode === "box-1906";
  const isFourMomentum = p.mode === "four-momentum";
  // Predict mode (am-inst-predict-mode-ti7m): the result waits for the reader's answer. The prompt
  // follows the mode, as the lab's own block did: the sealed box in 1905, the light's mass in the box.
  const gate = usePredictGate(
    "me-03",
    isBox ? ME03_BOX_PROMPTS : isFourMomentum ? ME03_MODERN_PROMPTS : ME03_SEALED_PROMPTS,
  );
  const evaluation = evaluateMe03(p);
  const card = evaluation.card;
  const facts = card.boundary;

  const boxEvaluation = isBox
    ? evaluatePhotonBox({
        M: p.boxMass,
        ell: p.boxLength,
        E: p.pulseEnergy,
        assignLightMass: p.assignLightMass,
      })
    : null;

  const boxScale =
    boxEvaluation?.status === "value"
      ? buildMe03BoxScale(p.magnification, boxEvaluation.flightTimeValue)
      : null;
  if (boxScale) {
    validateMe03BoxScale(boxScale, "me-03:box-1906");
  }
  // One sentence for the status line: in the box mode, how long the pulse takes and how far the
  // box moves; otherwise the case, where the boundary is drawn and what happens to the radiation.
  const boundaryWords = {
    "body-alone": "the body alone",
    radiation: "the radiation",
    "combined-isolated-system": "the body and the radiation as one isolated system",
  }[p.boundary];
  const statusSummary = boxEvaluation
    ? boxEvaluation.status === "value"
      ? `a ${sentenceNumber(p.pulseEnergy)} J pulse crosses a ${sentenceNumber(p.boxMass)} kg box ${sentenceNumber(p.boxLength)} m long in ${sentenceNumber(boxEvaluation.flightTimeValue)} s, and the box moves back ${sentenceNumber(Math.abs(boxEvaluation.displacement))} m.`
      : (boxEvaluation.reason ?? "the photon box is outside the model's domain at these settings.")
    : evaluation.modernEmission
      ? `with ${sentenceNumber(p.initialEmitterMass)} kg initially at rest and ${sentenceNumber(p.emittedEnergy)} J emitted: ${evaluation.modernEmission.reason}`
      : `${card.label}, with the boundary around ${boundaryWords}: the radiation ${facts.radiation.disposition === "partly-retained" ? "is partly retained" : facts.radiation.disposition === "retained" ? "is retained" : "escapes"}, and the energy figure is ${numberText(facts.energyFigure.value)} ${facts.energyFigure.unit}.`;

  useEffect(() => {
    const shared = decodeMe03Settings(restoreFromLocation ? window.location.search : "");
    if (shared.kind === "settings") {
      setDraft(toMe03Draft(shared.parameters));
      setLinkPending(true);
      setLinkNote(
        "The link's settings are loaded. The drawing still shows the worked example until you calculate them.",
      );
    } else if (shared.kind === "invalid") {
      setLinkNote(shared.message);
    }
  }, [restoreFromLocation]);

  function editDraft(next: ReturnType<typeof toMe03Draft>) {
    draftRevision.current++;
    setDraft(next);
  }

  function apply(parameters: Me03Parameters) {
    draftRevision.current++;
    const outcome = session.apply(parameters);
    if (outcome.kind === "refused") {
      const details = outcome.refusal.details;
      const req =
        typeof details?.requirements === "string" ? details.requirements : outcome.refusal.message;
      const code =
        typeof details?.code === "string" ? (details.code as string) : outcome.refusal.code;
      setError(req);
      setRefusalCode(code);
      setRefusal(outcome.refusal);
      return;
    }
    setError("");
    setRefusalCode(null);
    setRefusal(null);
    setLinkNote("");
    setLinkPending(false);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    commitDraft();
  }

  /** Apply the whole draft. The session's validator owns the domain and says what to enter. */
  function commitDraft() {
    apply(fromMe03Draft(draft));
  }

  function loadPreset(presetId: string) {
    const found = ME03_PRESETS.find((pr) => pr.presetId === presetId);
    if (!found) return;
    const nextParams: Me03Parameters = {
      ...p,
      ...found.parameterValues,
    };
    editDraft(toMe03Draft(nextParams));
    apply(nextParams);
  }

  function setBoundary(boundary: Me03Boundary) {
    const next = { ...p, boundary };
    editDraft(toMe03Draft(next));
    apply(next);
  }

  function setDisposition(disposition: Me03RadiationDisposition) {
    const next = { ...p, disposition };
    editDraft(toMe03Draft(next));
    apply(next);
  }

  function setCardId(cardId: Me03CardId) {
    const next = { ...p, cardId };
    editDraft(toMe03Draft(next));
    apply(next);
  }

  function setMode(mode: Me03Mode) {
    const next = { ...p, mode };
    editDraft(toMe03Draft(next));
    apply(next);
  }

  function setPulseSystem(pulseSystem: Me03PulseSystem) {
    const next = { ...p, pulseSystem };
    editDraft(toMe03Draft(next));
    apply(next);
  }

  function setAssignLightMass(assignLightMass: boolean) {
    const next = { ...p, assignLightMass };
    editDraft(toMe03Draft(next));
    apply(next);
  }

  function setMagnification(magnification: number) {
    const next = { ...p, magnification };
    editDraft(toMe03Draft(next));
    apply(next);
  }

  function toggleNotation(notation: Me03Notation) {
    const next = { ...p, notation };
    editDraft(toMe03Draft(next));
    apply(next);
  }

  return (
    <section
      className="laboratory-shell"
      aria-label={title}
      data-instrument-id={isBox ? "me-03:box-1906" : "me-03"}
      {...instrumentRootAttributes(view)}
      {...executionLabelAttributes(executionKind)}
      data-refusal-code={refusalCode ?? undefined}
    >
      <div className="lab-header">
        <div>
          <p className="eyebrow">
            {isBox ? "1906 photon-in-a-box extension" : "System boundary energy ledger"}
          </p>
          <h2>{title}</h2>
          {isBox && (
            <div className="box-badges">
              <span className="box-badge box-badge-primary">1906 argument</span>
              <span className="box-badge box-badge-credit">credit: Poincaré 1900</span>
            </div>
          )}
        </div>
      </div>
      <div className="lab-status-row">
        <ExecutionChrome
          state={executionKind}
          view={view}
          validationRefusal={refusal}
          modelNote={modelNoteFromView(view, { notModeled: `${ME03_NOT_MODELED.join("; ")}.` })}
        />
      </div>

      <noscript>
        <p className="notice">
          JavaScript is off. This is a complete worked example calculated when the site was built,
          and its values and explanations remain available. The controls need JavaScript to respond.
        </p>
      </noscript>

      <PredictGatePanels gate={gate} />
      <div className="lab-columns">
        <div>
          <fieldset className="lab-choice">
            <legend>Compare</legend>
            <div className="actions">
              <button
                type="button"
                className={`button-toggle ${p.mode === "1905" ? "active" : ""}`}
                onClick={() => setMode("1905")}
                aria-pressed={p.mode === "1905"}
              >
                The 1905 energy ledger
              </button>
              <button
                type="button"
                className={`button-toggle ${p.mode === "four-momentum" ? "active" : ""}`}
                onClick={() => setMode("four-momentum")}
                aria-pressed={p.mode === "four-momentum"}
              >
                Modern four-momentum
              </button>
              <button
                type="button"
                className={`button-toggle ${p.mode === "box-1906" ? "active" : ""}`}
                onClick={() => setMode("box-1906")}
                aria-pressed={p.mode === "box-1906"}
              >
                The 1906 photon in a box
              </button>
            </div>
          </fieldset>
          {!isBox && (
            <form onSubmit={submit} aria-label="Energy ledger parameters" noValidate>
              <fieldset className="lab-choice">
                <legend>Emission settings</legend>
                {isFourMomentum ? (
                  <div className="control-row">
                    <label htmlFor={`${id}-emitter-mass`}>Initial emitter rest mass M₀ (kg)</label>
                    <input
                      id={`${id}-emitter-mass`}
                      name="initialEmitterMass"
                      type="number"
                      step="any"
                      min="0"
                      max="1e15"
                      className="input-number"
                      value={draft.initialEmitterMass}
                      aria-invalid={Boolean(error)}
                      aria-describedby={error ? `${id}-ledger-refusal` : `${id}-modern-scope`}
                      onChange={(event) =>
                        editDraft({ ...draft, initialEmitterMass: event.target.value })
                      }
                    />
                  </div>
                ) : null}
                <div className="control-row">
                  <label htmlFor={`${id}-emitted-energy`}>Energy emitted L (J)</label>
                  <input
                    id={`${id}-emitted-energy`}
                    name="emittedEnergy"
                    type="number"
                    step="any"
                    min="0"
                    max="1e28"
                    className="input-number"
                    value={draft.emittedEnergy}
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? `${id}-ledger-refusal` : undefined}
                    onChange={(event) => editDraft({ ...draft, emittedEnergy: event.target.value })}
                  />
                </div>
                {!isFourMomentum && (
                  <div className="control-row">
                    <label htmlFor={`${id}-input-energy`}>External energy input (J)</label>
                    <input
                      id={`${id}-input-energy`}
                      name="inputEnergy"
                      type="number"
                      step="any"
                      min="0"
                      max="1e28"
                      className="input-number"
                      value={draft.inputEnergy}
                      aria-invalid={Boolean(error)}
                      aria-describedby={error ? `${id}-ledger-refusal` : undefined}
                      onChange={(event) => editDraft({ ...draft, inputEnergy: event.target.value })}
                    />
                  </div>
                )}
                {isFourMomentum ? (
                  <p className="fine" id={`${id}-modern-scope`}>
                    The isolated body starts at rest. Results describe the instant after emission,
                    before the light is absorbed. This modern lens assumes the four-momentum
                    relation; M₀ is an added input, not a result of the 1905 derivation. Older links
                    that omit M₀ use the visible 1 kg default. External heating and radiation
                    retention are saved settings for the historical ledger and do not enter this
                    emission model.
                  </p>
                ) : (
                  <p className="fine">
                    Calculate to apply these energies; the accepted result stays visible until then.
                    Use zero external input for an isolated emission. Positive external input
                    belongs to the retained-radiation, heated-enclosure model. The cited context
                    cards keep their own energy figures; these settings control the ideal ledger.
                  </p>
                )}
                <button type="submit" className="secondary">
                  {isFourMomentum
                    ? "Calculate emission and recoil"
                    : "Calculate with these energies"}
                </button>
              </fieldset>
            </form>
          )}
          {isBox ? (
            <fieldset className="lab-choice">
              <legend>Give the light pulse a mass m = E/c²?</legend>
              <div className="actions">
                <button
                  type="button"
                  data-testid="assign-light-mass-toggle"
                  className={`button-toggle ${p.assignLightMass ? "active" : ""}`}
                  onClick={() => setAssignLightMass(!p.assignLightMass)}
                  aria-pressed={p.assignLightMass}
                >
                  {p.assignLightMass ? "Yes (m = E/c²)" : "No (m = 0)"}
                </button>
              </div>
            </fieldset>
          ) : (
            <>
              <fieldset className="lab-choice">
                <legend>Inside the boundary</legend>
                <div className="actions">
                  <button
                    type="button"
                    className={`button-toggle ${p.boundary === "body-alone" ? "active" : ""}`}
                    onClick={() => setBoundary("body-alone")}
                    aria-pressed={p.boundary === "body-alone"}
                  >
                    The body alone
                  </button>
                  <button
                    type="button"
                    className={`button-toggle ${p.boundary === "radiation" ? "active" : ""}`}
                    onClick={() => setBoundary("radiation")}
                    aria-pressed={p.boundary === "radiation"}
                  >
                    The radiation
                  </button>
                  <button
                    type="button"
                    className={`button-toggle ${p.boundary === "combined-isolated-system" ? "active" : ""}`}
                    onClick={() => setBoundary("combined-isolated-system")}
                    aria-pressed={p.boundary === "combined-isolated-system"}
                  >
                    Both, as one isolated system
                  </button>
                </div>
              </fieldset>
              {!isFourMomentum && (
                <fieldset className="lab-choice">
                  <legend>The radiation</legend>
                  <div className="actions">
                    <button
                      type="button"
                      className={`button-toggle ${p.disposition === "escapes" ? "active" : ""}`}
                      onClick={() => setDisposition("escapes")}
                      aria-pressed={p.disposition === "escapes"}
                    >
                      Escapes
                    </button>
                    <button
                      type="button"
                      className={`button-toggle ${p.disposition === "retained" ? "active" : ""}`}
                      onClick={() => setDisposition("retained")}
                      aria-pressed={p.disposition === "retained"}
                    >
                      Is absorbed inside an enclosure
                    </button>
                  </div>
                </fieldset>
              )}
              {p.mode === "four-momentum" && (
                <fieldset className="lab-choice">
                  <legend>Pulses</legend>
                  <div className="actions">
                    <button
                      type="button"
                      className={`button-toggle ${p.pulseSystem === "single-pulse" ? "active" : ""}`}
                      onClick={() => setPulseSystem("single-pulse")}
                      aria-pressed={p.pulseSystem === "single-pulse"}
                    >
                      One pulse (m = 0)
                    </button>
                    <button
                      type="button"
                      className={`button-toggle ${p.pulseSystem === "two-collinear" ? "active" : ""}`}
                      onClick={() => setPulseSystem("two-collinear")}
                      aria-pressed={p.pulseSystem === "two-collinear"}
                    >
                      Two, same direction (m = 0)
                    </button>
                    <button
                      type="button"
                      className={`button-toggle ${p.pulseSystem === "two-opposite" ? "active" : ""}`}
                      onClick={() => setPulseSystem("two-opposite")}
                      aria-pressed={p.pulseSystem === "two-opposite"}
                    >
                      Two, opposite directions (m = L/c²)
                    </button>
                  </div>
                </fieldset>
              )}
            </>
          )}
          <fieldset className="lab-choice">
            <legend>Try</legend>
            <div className="actions">
              {ME03_PRESETS.map((pr) => (
                <button
                  key={pr.presetId}
                  type="button"
                  className="secondary"
                  onClick={() => loadPreset(pr.presetId)}
                >
                  {pr.label}
                </button>
              ))}
            </div>
          </fieldset>
          <ExperimentSettings
            contents={
              isBox
                ? "the box's mass, length and pulse energy, magnification, notation"
                : "seven cited energy sources, notation"
            }
          >
            {isBox ? (
              <form onSubmit={submit} aria-label="1906 box parameters">
                <div className="control-row">
                  <label htmlFor={`box-mass-${id}`}>Box mass M (kg)</label>
                  <input
                    id={`box-mass-${id}`}
                    type="number"
                    step="any"
                    min="0"
                    className="input-number"
                    value={draft.boxMass}
                    onChange={(e) => editDraft({ ...draft, boxMass: e.target.value })}
                  />
                </div>
                <div className="control-row">
                  <label htmlFor={`box-len-${id}`}>Box length ℓ (m)</label>
                  <input
                    id={`box-len-${id}`}
                    type="number"
                    step="any"
                    min="0"
                    className="input-number"
                    value={draft.boxLength}
                    onChange={(e) => editDraft({ ...draft, boxLength: e.target.value })}
                  />
                </div>
                <div className="control-row">
                  <label htmlFor={`pulse-energy-${id}`}>Pulse energy E (J)</label>
                  <input
                    id={`pulse-energy-${id}`}
                    type="number"
                    step="any"
                    min="0"
                    className="input-number"
                    value={draft.pulseEnergy}
                    onChange={(e) => editDraft({ ...draft, pulseEnergy: e.target.value })}
                  />
                </div>
                <button type="submit" className="secondary">
                  Calculate with these values
                </button>
              </form>
            ) : (
              <fieldset className="lab-choice">
                <legend>A cited energy source</legend>
                <div className="actions">
                  <button
                    type="button"
                    className={`button-toggle ${p.cardId === "me-03-card-radium" ? "active" : ""}`}
                    onClick={() => setCardId("me-03-card-radium")}
                    aria-pressed={p.cardId === "me-03-card-radium"}
                  >
                    Radium decay
                  </button>
                  <button
                    type="button"
                    className={`button-toggle ${p.cardId === "me-03-card-sun" ? "active" : ""}`}
                    onClick={() => setCardId("me-03-card-sun")}
                    aria-pressed={p.cardId === "me-03-card-sun"}
                  >
                    The Sun
                  </button>
                  <button
                    type="button"
                    className={`button-toggle ${p.cardId === "me-03-card-coal" ? "active" : ""}`}
                    onClick={() => setCardId("me-03-card-coal")}
                    aria-pressed={p.cardId === "me-03-card-coal"}
                  >
                    Burning coal
                  </button>
                  <button
                    type="button"
                    className={`button-toggle ${p.cardId === "me-03-card-candle" ? "active" : ""}`}
                    onClick={() => setCardId("me-03-card-candle")}
                    aria-pressed={p.cardId === "me-03-card-candle"}
                  >
                    A candle
                  </button>
                  <button
                    type="button"
                    className={`button-toggle ${p.cardId === "me-03-card-bulb" ? "active" : ""}`}
                    onClick={() => setCardId("me-03-card-bulb")}
                    aria-pressed={p.cardId === "me-03-card-bulb"}
                  >
                    A 100 W bulb for a year
                  </button>
                  <button
                    type="button"
                    className={`button-toggle ${p.cardId === "me-03-heated-sealed-box" ? "active" : ""}`}
                    onClick={() => setCardId("me-03-heated-sealed-box")}
                    aria-pressed={p.cardId === "me-03-heated-sealed-box"}
                  >
                    A heated sealed box
                  </button>
                  <button
                    type="button"
                    className={`button-toggle ${p.cardId === "me-03-sealed-lamp-and-mirror" ? "active" : ""}`}
                    onClick={() => setCardId("me-03-sealed-lamp-and-mirror")}
                    aria-pressed={p.cardId === "me-03-sealed-lamp-and-mirror"}
                  >
                    A sealed lamp and mirror
                  </button>
                </div>
              </fieldset>
            )}
            {isBox && (
              <fieldset className="lab-choice">
                <legend>Magnify the displacement</legend>
                <div className="actions">
                  <button
                    type="button"
                    className={`button-toggle ${p.magnification === 1e15 ? "active" : ""}`}
                    onClick={() => setMagnification(1e15)}
                    aria-pressed={p.magnification === 1e15}
                  >
                    10¹⁵×
                  </button>
                  <button
                    type="button"
                    className={`button-toggle ${p.magnification === 1e17 ? "active" : ""}`}
                    onClick={() => setMagnification(1e17)}
                    aria-pressed={p.magnification === 1e17}
                  >
                    10¹⁷×
                  </button>
                  <button
                    type="button"
                    className={`button-toggle ${p.magnification === 1e20 ? "active" : ""}`}
                    onClick={() => setMagnification(1e20)}
                    aria-pressed={p.magnification === 1e20}
                  >
                    10²⁰×
                  </button>
                </div>
              </fieldset>
            )}
            <fieldset className="lab-choice">
              <legend>Notation</legend>
              <div className="actions">
                <button
                  type="button"
                  className={`button-toggle ${p.notation === "printed" ? "active" : ""}`}
                  onClick={() => toggleNotation("printed")}
                  aria-pressed={p.notation === "printed"}
                >
                  As printed in 1905, with the radical
                </button>
                <button
                  type="button"
                  className={`button-toggle ${p.notation === "modern" ? "active" : ""}`}
                  onClick={() => toggleNotation("modern")}
                  aria-pressed={p.notation === "modern"}
                >
                  Modern, with γ and invariant mass
                </button>
              </div>
            </fieldset>
            {/* The recorded walkthrough, played into this session. Its records became
              carryable in f64267b03, when their checkpoint digests were recorded. */}
            <WalkthroughControl
              binding={ME03_TAPE}
              session={session}
              onPlayed={(parameters) => editDraft(toMe03Draft(parameters as Me03Parameters))}
            />
          </ExperimentSettings>
          {error && (
            <p
              id={`${id}-ledger-refusal`}
              className="notice error"
              role="alert"
              data-refusal-code={refusalCode ?? undefined}
            >
              {error} {KEPT_RESULT}
            </p>
          )}
          <AcceptedStatus
            worked={accepted === undefined || accepted === session.getServerSnapshot().accepted}
            summary={statusSummary}
            response={gate.response}
          />
          <LabTapeLink sharePath="/lab/me-03/" link={withPredictions(tapeLink, gate)} />
          {linkNote && (
            <div className="notice">
              <p>{linkNote}</p>
              {linkPending && (
                <button type="button" className="secondary" onClick={commitDraft}>
                  Calculate the linked settings
                </button>
              )}
            </div>
          )}
        </div>

        <div className="lab-results" {...gate.response}>
          {/* Main Visual Plot */}
          {isBox && boxEvaluation?.status === "outside-domain" ? (
            <p className="notice" data-photon-box-unavailable>
              {boxEvaluation.reason} Change the box or pulse settings to calculate another case.
            </p>
          ) : isBox && boxEvaluation && boxScale ? (
            <PhotonBoxPlot
              parameters={p}
              evaluation={boxEvaluation}
              scale={boxScale}
              clipId={`me03-box-clip-${id}`}
            />
          ) : (
            <>
              <BoundaryLedgerPlot
                parameters={p}
                evaluation={evaluation}
                clipId={`me03-clip-${id}`}
              />

              {/* Seven Typed Boundary Facts Panel */}
              <section
                className="card-boundary-panel"
                aria-label="Cited energy-source boundary facts"
              >
                <h3
                  style={{
                    fontSize: "0.875rem",
                    fontWeight: "bold",
                    marginBottom: "0.5rem",
                    color: "var(--ink)",
                  }}
                >
                  Case study facts: {card.label}
                </h3>
                <p
                  style={{
                    fontSize: "var(--type-fine)",
                    color: "var(--muted)",
                    marginBottom: "0.75rem",
                    fontStyle: "italic",
                  }}
                >
                  Citation: {card.citation}
                </p>

                <dl className="boundary-facts-list">
                  <div className="fact-item">
                    <dt style={{ fontWeight: 600, color: "var(--ink)" }}>1. System before:</dt>
                    <dd style={{ color: "var(--ink)" }}>{facts.systemBefore}</dd>
                  </div>
                  <div className="fact-item">
                    <dt style={{ fontWeight: 600, color: "var(--ink)" }}>2. System after:</dt>
                    <dd style={{ color: "var(--ink)" }}>{facts.systemAfter}</dd>
                  </div>
                  <div className="fact-item">
                    <dt style={{ fontWeight: 600, color: "var(--ink)" }}>
                      3. Matter crosses boundary:
                    </dt>
                    <dd
                      style={{
                        color: facts.matterCrossesBoundary.crosses ? "var(--accent)" : "var(--ink)",
                      }}
                    >
                      {facts.matterCrossesBoundary.crosses
                        ? "Yes (Matter transfer: "
                        : "No (Closed system: "}
                      {facts.matterCrossesBoundary.note})
                    </dd>
                  </div>
                  <div className="fact-item">
                    <dt style={{ fontWeight: 600, color: "var(--ink)" }}>
                      4. Radiation disposition:
                    </dt>
                    <dd style={{ color: "var(--ink)" }}>
                      <span style={{ fontWeight: 600, textTransform: "capitalize" }}>
                        {facts.radiation.disposition}
                      </span>{" "}
                      ({facts.radiation.note})
                    </dd>
                  </div>
                  <div className="fact-item">
                    <dt style={{ fontWeight: 600, color: "var(--ink)" }}>5. Reference frame:</dt>
                    <dd style={{ color: "var(--ink)" }}>{facts.referenceFrame}</dd>
                  </div>
                  <div className="fact-item">
                    <dt style={{ fontWeight: 600, color: "var(--ink)" }}>6. Energy figure:</dt>
                    <dd style={{ color: "var(--ink)", fontFamily: "var(--font-mono, monospace)" }}>
                      {numberText(facts.energyFigure.value)} {facts.energyFigure.unit} (
                      {ENERGY_FIGURE_WORDS[facts.energyFigure.kind]})
                    </dd>
                  </div>
                </dl>

                {facts.closedButNotIsolated.value && (
                  <div
                    style={{
                      marginTop: "0.75rem",
                      padding: "0.5rem",
                      background: "var(--wash)",
                      border: "1px solid var(--line)",
                      borderRadius: "0.25rem",
                      fontSize: "var(--type-fine)",
                      color: "var(--ink)",
                    }}
                  >
                    <strong>7. Closed but not isolated:</strong> Nothing material crosses this
                    boundary, but the system is not isolated: energy still enters or leaves it.
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>

      {showComparison && (
        <div {...gate.response}>
          <BoundaryControlledComparison
            session={session}
            sourceDigest={example?.sourceDigest ?? labDigests["me-03"]}
            enabled={gate.open}
          />
        </div>
      )}

      {/* The kernel's own source, extracted at build time with its hash pinned
          (src/content/kernel). It replaces a block retyped by hand, which was not the kernel's
          code: it gave a signed recoil velocity, -E/(M c), where evaluatePhotonBox reports the
          speed E/(M c), and it computed the centre-of-mass shift as a weighted average where the
          kernel writes 0 or the displacement (the same values, by a different formula). */}
      <ShowTheCode instrumentId="me-03" listings={getKernelListingsForInstrument("me-03")} />

      {/* Not Modeled Section */}
      <footer className="lab-not-modeled">
        <p className="not-modeled-heading">Not modeled in this ideal reference calculation:</p>
        <p className="not-modeled-line">{ME03_NOT_MODELED.join(" · ")}</p>
      </footer>

      {/* The four readings follow the reader's detail setting, as on every other laboratory: direct
          children of the lab root, which labShell.css's detail rules select. */}
      {isFourMomentum ? (
        <p data-detail="0">
          A body emitting light in one direction recoils. Its rest-mass loss supplies both the
          emitted energy and the remaining body's recoil energy. Equal opposite pulses cancel the
          momentum and recover the symmetric loss L/c².
        </p>
      ) : (
        <>
          <p data-detail="0">
            <noscript>
              <b className="reading-label">In one breath</b>
            </noscript>
            {withScripts(ME03_CAPTION.r0)}
          </p>
          <p data-detail="1">
            <noscript>
              <b className="reading-label">Full explanation</b>
            </noscript>
            {withScripts(ME03_CAPTION.r1)}
          </p>
          <p data-detail="2" hidden>
            <noscript>
              <b className="reading-label">Every step</b>
            </noscript>
            {withScripts(ME03_CAPTION.r2)}
          </p>
          <LabMargin>{withScripts(ME03_CAPTION.r3)}</LabMargin>
        </>
      )}
    </section>
  );
}

export function BoundaryLedgerComparison({ example }: { example: PreparedMe03Example }) {
  return <BoundaryLedgerLab example={example} />;
}
