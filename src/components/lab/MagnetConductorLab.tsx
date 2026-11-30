"use client";
import { type FormEvent, useEffect, useId, useState } from "react";
import { getKernelListingsForInstrument } from "../../content/kernel/listings.ts";
import { useInvestigationWitness } from "../../discovery/investigation/context.tsx";
import { readTypedNumber } from "../../experiments/controls/typedNumber.ts";
import { CurrencyForView } from "../../experiments/labels/CurrencyForView.tsx";
import {
  executionLabelFor,
  executionStateKindFromHostLabel,
} from "../../experiments/labels/executionLabelFor.ts";
import { executionLabelAttributes } from "../../experiments/labels/resultAttributes.ts";
import { LabTapeLink, useLabTapeLink } from "../../experiments/permalink/LabTapeLink.tsx";
import {
  deriveHostExecution,
  type ExecutionStateKind,
} from "../../experiments/provenance/executionState.ts";
import { statusMessage } from "../../experiments/results/explanations.ts";
import { refusalSentence } from "../../experiments/results/refusalSentence.ts";
import type { RequestRefusal } from "../../experiments/results/refusals.ts";
import {
  SR02_APPARATUS_CAPTIONS,
  SR02_CAPTION,
  SR02_NOT_MODELED,
  SR02_OUTPUTS,
  type Sr02Parameters,
} from "../../experiments/sr02/definition.ts";
import { validateSr02Parameters } from "../../experiments/sr02/parameters.ts";
import { decodeSr02Settings } from "../../experiments/sr02/permalink.ts";
import { createSr02Session, type PreparedSr02Example } from "../../experiments/sr02/session.ts";
import { SR02_TAPE } from "../../experiments/sr02/tape.ts";
import { instrumentRootAttributes } from "../../experiments/store/identityAttributes.ts";
import type { AcceptedSnapshot, PublishedResult } from "../../experiments/store/instanceStore.ts";
import { createReaderCheckpointBinding } from "../../experiments/store/readerCheckpoint.ts";
import { useRetainedSession } from "../../experiments/store/retainedSession.tsx";
import { useInstrumentView } from "../../experiments/store/useExperimentSnapshot.ts";
import { PREDICT_PROMPTS } from "../../generated/predict-prompts.ts";
import { sr02ReaderWeave } from "../../reader/weave/magnetConductorPassages.ts";
import { SessionResultWeave } from "../../reader/weave/SessionResultWeave.tsx";
import { AcceptedStatus } from "./AcceptedStatus.tsx";
import { ExperimentSettings } from "./ExperimentSettings.tsx";
import { KEPT_RESULT } from "./keptResult.ts";
import { LabMargin } from "./LabMargin.tsx";
import { PredictGatePanels, usePredictGate, withPredictions } from "./PredictGate.tsx";
import { display, identity, result, sentenceNumber } from "./presentation.ts";
import { ShowTheCode } from "./ShowTheCode.tsx";
import { withScripts } from "./subscripts.tsx";
import { WalkthroughControl } from "./WalkthroughControl.tsx";

const SPEED_06C = 0.6 * 299792458;

function OutputReading({ item }: { item: PublishedResult | undefined }) {
  if (!item) return <span>Not computed at these settings.</span>;
  if (item.status === "value" && typeof item.value === "number") {
    return <span data-quantity-id={item.quantityId}>{display(item.value)}</span>;
  }
  if (item.status === "not-applicable" || item.status === "outside-domain") {
    return <span data-quantity-id={item.quantityId}>{item.reason}</span>;
  }
  if (item.status === "underdetermined") {
    return (
      <span data-quantity-id={item.quantityId} data-status="underdetermined">
        {item.neededInformation.join("; ")}
      </span>
    );
  }
  if (item.status === "symbolic") {
    return (
      <span data-quantity-id={item.quantityId} data-status="symbolic">
        {item.unspecifiedSymbols.join(", ")}
      </span>
    );
  }
  return <span data-quantity-id={item.quantityId}>{statusMessage(item.status)}</span>;
}

function SnapshotReading({
  snapshot,
  quantityId,
  unit,
}: {
  snapshot: Parameters<typeof result>[0];
  quantityId: string;
  /** Printed after a number only: after a refusal's sentence it read as part of the sentence. */
  unit?: string;
}) {
  const item = result(snapshot, quantityId);
  return (
    <>
      <OutputReading item={item} />
      {unit && item?.status === "value" ? ` ${unit}` : ""}
    </>
  );
}

// The manifest's prompts (scripts/generate-predict-prompts.mjs), one stable array for the gate.
const SR02_PROMPTS = PREDICT_PROMPTS["sr-02"] ?? [];

/** The typed fields, kept as the reader typed them and read on Apply (dispatch 165). */
type Sr02Typed = { speed: string; magneticField: string; segmentLength: string };
function typedFrom(q: Sr02Parameters): Sr02Typed {
  return {
    speed: String(q.speed),
    magneticField: String(q.magneticField),
    segmentLength: String(q.segmentLength),
  };
}

export function MagnetConductorLab({
  instanceId,
  restoreFromLocation = true,
  highlightPaper = false,
  example,
  title = "Magnet and conductor",
}: {
  example: PreparedSr02Example;
  instanceId?: string | undefined;
  restoreFromLocation?: boolean | undefined;
  highlightPaper?: boolean;
  title?: string;
}) {
  const id = useId();
  const session = useRetainedSession(
    {
      experimentId: "sr-02",
      instanceId: instanceId ?? `sr02-${id}`,
      sourceDigest: example?.sourceDigest,
    },
    (retainedId) => createSr02Session(retainedId, example),
    createReaderCheckpointBinding(SR02_TAPE),
  );
  const view = useInstrumentView(session);
  // A shared ?tape= link restores through this laboratory's own session (am-inst-permalink-tape-s677).
  const tapeLink = useLabTapeLink(
    SR02_TAPE,
    session,
    session.acceptedParameters(),
    true,
    (restored) => {
      setDraft({ ...restored });
      setTyped(typedFrom(restored));
    },
    { restoreFromLocation },
  );
  // Predict mode (am-inst-predict-mode-ti7m): the result waits for the reader's answer.
  const gate = usePredictGate("sr-02", SR02_PROMPTS);
  const snapshot = (view.accepted ?? session.getServerSnapshot().accepted) as AcceptedSnapshot;
  const p = snapshot.parameters as Sr02Parameters;
  const weaveBinding = sr02ReaderWeave(snapshot);
  // One sentence for the status line: the force on the charge in each description, which agree.
  const numberAt = (quantityId: string) => {
    const item = result(snapshot, quantityId);
    return item.status === "value" && typeof item.value === "number" ? item.value : null;
  };
  const forceMagnet = numberAt("transverseForceLaboratory");
  const forceConductor = numberAt("transverseForceComoving");
  const fieldConductor = numberAt("electricFieldMoving");
  const statusSummary =
    forceMagnet === null || forceConductor === null || fieldConductor === null
      ? "the two descriptions' forces are not computed at these settings."
      : `with the conductor moving at ${sentenceNumber(p.speed)} m/s, described from the magnet's rest frame the charge feels a magnetic force of ${sentenceNumber(forceMagnet)} N; described from the conductor's rest frame an electric field of ${sentenceNumber(fieldConductor)} V/m gives it ${sentenceNumber(forceConductor)} N.`;
  const [draft, setDraft] = useState(() => ({ ...session.acceptedParameters() }));
  // A number field hands "" for a cleared field or for "abc"; stored as Number(value) that was 0,
  // applied as a speed of 0 m/s without a word. The text is read on Apply instead.
  const [typed, setTyped] = useState(() => typedFrom(session.acceptedParameters()));
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  /**
   * The refusal OBJECT beside the sentence, so the readouts can be marked stale (am-m79c).
   *
   * Set on the two paths that HAVE one: a refusal from the session and a refusal from
   * `validateSr02Parameters`. The typed-field guards above return `readTypedNumber`'s
   * `{ kind: "refused", requirement }`, which is a sentence with no registered code by design, so
   * those three still mark nothing and no code is invented for them. Routing a typed-field failure
   * through the validator, or giving typedNumber.ts a code, is a change to a helper many labs share
   * and is not made here.
   *
   * The form sweep DOES see this lab mark, measured after the change: a value that is not a setting
   * reaches the validator for at least one field rather than being stopped by every typed guard. So
   * the gap this closes is the reachable one, and the three requirement-only guards remain a narrower
   * hole that nothing yet marks.
   */
  const [refusal, setRefusal] = useState<RequestRefusal | null>(null);
  const [linkNote, setLinkNote] = useState("");
  useInvestigationWitness("sr-02", session, example.sourceDigest, error.length > 0);
  useEffect(() => {
    setReady(true);
  }, []);
  // A shared ?mode= link arrives here (dispatch 359). The catalogue decides which modes are
  // addressable: decodeSr02Settings resolves `sr-02:<mode>` rather than comparing strings, so this
  // laboratory and DECLARED_MODES cannot drift apart. A mode nobody declared is REFUSED in words
  // and the worked example stays, rather than the page quietly showing a state the URL does not
  // name. A ?tape= link carries its own settings through useLabTapeLink above, so when both are
  // present the tape wins and this says which one it honoured.
  //
  // biome-ignore lint/correctness/useExhaustiveDependencies: the URL is read once, at mount. Listing `apply` would re-run this on every render and re-apply the link over whatever the reader has since changed; listing `example.parameters` would do the same whenever the parent hands a new object. The component already takes `example` as a mount-time input twice above, in the session and the draft initializers, and this is the third.
  useEffect(() => {
    if (!restoreFromLocation) return;
    const search = window.location.search;
    if (new URLSearchParams(search).has("tape")) {
      if (new URLSearchParams(search).has("mode"))
        setLinkNote("This link carries both a tape and a mode; the tape's own settings were used.");
      return;
    }
    const shared = decodeSr02Settings(search, example.parameters);
    if (shared.kind === "settings") {
      apply(shared.parameters);
      setLinkNote("");
    } else if (shared.kind === "invalid") setLinkNote(shared.message);
  }, [restoreFromLocation]);
  function apply(parameters: Sr02Parameters) {
    const outcome = session.apply(parameters);
    if (outcome.kind === "refused") {
      setError(refusalSentence(outcome.refusal));
      setRefusal(outcome.refusal);
      return;
    }
    setDraft(parameters);
    setTyped(typedFrom(parameters));
    setError("");
    setRefusal(null);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const speed = readTypedNumber(typed.speed, "the relative speed");
    if (speed.kind === "refused") return setError(speed.requirement);
    const field = readTypedNumber(typed.magneticField, "the uniform field B");
    if (field.kind === "refused") return setError(field.requirement);
    const length = readTypedNumber(typed.segmentLength, "the segment length");
    if (length.kind === "refused") return setError(length.requirement);
    const checked = validateSr02Parameters({
      ...draft,
      speed: speed.value,
      magneticField: field.value,
      segmentLength: length.value,
    });
    if (checked.kind !== "accepted") {
      setError(refusalSentence(checked.refusal));
      setRefusal(checked.refusal);
      return;
    }
    apply(checked.data);
  }
  const apparatus = p.mode === "apparatus";
  // Earned per snapshot (am-inst-execution-labels-5ywv). The apparatus mode draws no computed field,
  // so it is always a static worked example; in the numerical mode the build-time example is static
  // and only an accepted recalculation is a host calculation.
  const executionKind: ExecutionStateKind = apparatus
    ? "static-example"
    : executionStateKindFromHostLabel(
        deriveHostExecution(
          view,
          SR02_OUTPUTS,
          example.sourceDigest,
          snapshot === session.getServerSnapshot().accepted,
        ).label,
      );
  const resolutionOpen = p.resolution === "shown";
  return (
    <section
      className="laboratory"
      aria-labelledby={`${id}-title`}
      data-instrument-id={apparatus ? "sr-02:apparatus" : "sr-02"}
      {...identity(snapshot)}
      {...instrumentRootAttributes(view)}
      {...executionLabelAttributes(executionKind)}
      data-source-digest={example.sourceDigest}
      data-mode={p.mode}
    >
      <header className="lab-heading">
        <div>
          <p className="eyebrow">Magnet and conductor</p>
          <h2 id={`${id}-title`}>{title}</h2>
        </div>
        <span className="badge">{executionLabelFor(executionKind).text}</span>
        {/*
         * Beside the hand-written execution label rather than inside an ExecutionChrome, the choice
         * CurrencyForView's docblock records. No `view`: this lab has no instance store, so its only
         * currency news is a refused form, and nothing renders until there is one.
         *
         * In the heading, so outside every predict-gated region.
         */}
        <CurrencyForView validationRefusal={refusal} />
      </header>
      <noscript>
        <p className="notice">
          JavaScript is off. This is a complete worked example calculated when the site was built.
          The two descriptions, the named-speed comparison and the apparatus captions remain
          available; changing the settings requires JavaScript, and so does following a
          ?mode=apparatus link, which this page reads in the browser because the site is a static
          export. Without JavaScript such a link lands here, on this default view.
        </p>
      </noscript>
      <PredictGatePanels gate={gate} />
      <div className="lab-columns">
        <form
          noValidate
          onSubmit={submit}
          aria-label="Magnet and conductor settings"
          aria-describedby={error ? `${id}-error` : undefined}
        >
          <fieldset disabled={!ready}>
            <legend>Set the description</legend>
            <fieldset>
              <legend>Mode</legend>
              <label className="check">
                <input
                  type="radio"
                  name="mode"
                  checked={draft.mode === "analytic"}
                  onChange={() => setDraft({ ...draft, mode: "analytic" })}
                />{" "}
                Narrow analytic model
              </label>
              <label className="check">
                <input
                  type="radio"
                  name="mode"
                  checked={draft.mode === "apparatus"}
                  onChange={() => setDraft({ ...draft, mode: "apparatus" })}
                />{" "}
                Qualitative reconstruction
              </label>
            </fieldset>
            <fieldset>
              <legend>Description frame</legend>
              <label className="check">
                <input
                  type="radio"
                  name="descriptionFrame"
                  checked={draft.descriptionFrame === "magnet-rest"}
                  onChange={() => setDraft({ ...draft, descriptionFrame: "magnet-rest" })}
                />{" "}
                Magnet at rest
              </label>
              <label className="check">
                <input
                  type="radio"
                  name="descriptionFrame"
                  checked={draft.descriptionFrame === "conductor-rest"}
                  onChange={() => setDraft({ ...draft, descriptionFrame: "conductor-rest" })}
                />{" "}
                Conductor at rest
              </label>
            </fieldset>
            <div className="input-grid">
              <div className="input-field">
                <label htmlFor={`${id}-speed`}>Relative speed (m/s)</label>
                <input
                  id={`${id}-speed`}
                  type="number"
                  name="speed"
                  inputMode="decimal"
                  value={typed.speed}
                  onChange={(event) => setTyped({ ...typed, speed: event.currentTarget.value })}
                />
              </div>
            </div>
            <div className="preset-list">
              <button
                type="button"
                className="secondary"
                onClick={() => apply({ ...p, speed: 10 })}
              >
                Show 10 m/s
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => apply({ ...p, speed: SPEED_06C })}
              >
                Show 0.6c
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => apply({ ...p, pathOrientation: "transverse", sliceDeclared: false })}
              >
                Path across the motion
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  apply({ ...p, pathOrientation: "along-motion", sliceDeclared: false })
                }
              >
                Path along the motion
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  apply({ ...p, pathOrientation: "along-motion", sliceDeclared: true })
                }
              >
                Declare the slice frame
              </button>
            </div>
            <button type="submit">Apply settings</button>
            <ExperimentSettings contents="the magnetic field strength and segment length">
              <div className="input-grid">
                <div className="input-field">
                  <label htmlFor={`${id}-magneticField`}>Uniform B (T)</label>
                  <input
                    id={`${id}-magneticField`}
                    type="number"
                    name="magneticField"
                    inputMode="decimal"
                    value={typed.magneticField}
                    onChange={(event) =>
                      setTyped({ ...typed, magneticField: event.currentTarget.value })
                    }
                  />
                </div>
                <div className="input-field">
                  <label htmlFor={`${id}-segmentLength`}>Segment length (m)</label>
                  <input
                    id={`${id}-segmentLength`}
                    type="number"
                    name="segmentLength"
                    inputMode="decimal"
                    value={typed.segmentLength}
                    onChange={(event) =>
                      setTyped({ ...typed, segmentLength: event.currentTarget.value })
                    }
                  />
                </div>
              </div>
              <p className="fine">Changes here apply with Apply settings.</p>
              {/* The recorded walkthrough, played into this session. This laboratory's
                  component sits directly in src/components/lab/ rather than in a per-lab
                  directory, which is why the mount of a3170522f skipped it. */}
              <WalkthroughControl
                binding={SR02_TAPE}
                session={session}
                onPlayed={(parameters) => {
                  setDraft({ ...(parameters as Sr02Parameters) });
                  setTyped(typedFrom(parameters as Sr02Parameters));
                }}
              />
            </ExperimentSettings>
            {error ? (
              <p id={`${id}-error`} className="notice" role="alert">
                {error} {KEPT_RESULT}
              </p>
            ) : null}
          </fieldset>
        </form>
        <AcceptedStatus
          worked={snapshot === session.getServerSnapshot().accepted}
          summary={statusSummary}
          response={gate.response}
        />
        {/* The ONE share control, and it already carries the mode: `mode` is an sr-02 parameter, so
            the tape's initial conditions hold "apparatus" and the link round-trips this view
            (am-inst-permalink-tape-s677, src/testing/oneShareControl.test.ts). ec26d8d2 wrote a
            second ?mode= link beside it, which is the two-controls defect that test exists to stop.
            The DECODER stays, so a ?mode=apparatus link still opens here and an undeclared mode is
            still refused in words; this laboratory simply no longer writes one. */}
        <LabTapeLink sharePath="/lab/sr-02/" link={withPredictions(tapeLink, gate)} />
        {linkNote ? (
          <p className="notice" role="alert" data-refusal-code="undeclared-mode-link">
            {linkNote}
          </p>
        ) : null}
        <div className="lab-results" {...gate.response}>
          {weaveBinding ? (
            <SessionResultWeave
              session={session}
              binding={weaveBinding}
              suspended={refusal !== null || error.length > 0}
              announcementsEnabled={gate.open}
              highlightPaper={highlightPaper}
            />
          ) : null}
          {apparatus ? (
            <ApparatusPanel
              motionState={p.motionState}
              resolutionOpen={resolutionOpen}
              onMotion={(motionState) => apply({ ...p, motionState })}
            />
          ) : (
            <AnalyticPanel snapshot={snapshot} />
          )}
        </div>
      </div>
      {/* The caption and the how-to follow the instrument they describe; above it they were 336px on a phone. */}
      <p data-detail="0">
        <noscript>
          <b className="reading-label">In one breath</b>
        </noscript>
        {withScripts(SR02_CAPTION.r0)}
      </p>
      <p data-detail="1">
        <noscript>
          <b className="reading-label">Full explanation</b>
        </noscript>
        {withScripts(SR02_CAPTION.r1)}
      </p>
      <p data-detail="2" hidden>
        <noscript>
          <b className="reading-label">Every step</b>
        </noscript>
        {withScripts(SR02_CAPTION.r2)}
      </p>
      <LabMargin>{withScripts(SR02_CAPTION.r3)}</LabMargin>

      {/* The reader can read the evaluator that produced these numbers (am-f3e4). */}
      <ShowTheCode instrumentId="sr-02" listings={getKernelListingsForInstrument("sr-02")} />
      <p>
        Choose which body is described as moving, type a speed, and inspect both accounts of the
        same current. No dragging is required. The ether-plus-local-time account is not declared
        refuted; at the speeds of real apparatus it agrees to first order in v/c.
      </p>
      <p className="fine">Not modeled: {SR02_NOT_MODELED.join("; ")}.</p>
    </section>
  );
}

function ApparatusPanel({
  motionState,
  resolutionOpen,
  onMotion,
}: {
  motionState: Sr02Parameters["motionState"];
  resolutionOpen: boolean;
  onMotion: (state: Sr02Parameters["motionState"]) => void;
}) {
  return (
    <div data-panel="apparatus">
      <h3>Qualitative reconstruction</h3>
      <svg
        role="img"
        aria-labelledby="sr02-schematic"
        viewBox="0 0 320 120"
        width="100%"
        height="120"
      >
        <title id="sr02-schematic">
          Magnet, coil and galvanometer. Illustration only; no field is computed in this mode.
        </title>
        <rect x="20" y="40" width="70" height="40" fill="none" stroke="currentColor" />
        <text x="30" y="64" fontSize="11">
          magnet
        </text>
        <circle cx="160" cy="60" r="28" fill="none" stroke="currentColor" />
        <text x="142" y="64" fontSize="11">
          coil
        </text>
        <rect x="230" y="35" width="70" height="50" fill="none" stroke="currentColor" />
        <text x="236" y="64" fontSize="11">
          meter
        </text>
      </svg>
      <fieldset>
        <legend>Which body moves</legend>
        <label className="check">
          <input
            type="radio"
            name="motionState"
            checked={motionState === "magnet-moves"}
            onChange={() => onMotion("magnet-moves")}
          />{" "}
          Magnet moves
        </label>
        <label className="check">
          <input
            type="radio"
            name="motionState"
            checked={motionState === "coil-moves"}
            onChange={() => onMotion("coil-moves")}
          />{" "}
          Coil moves
        </label>
      </fieldset>
      <p data-results="qualitative">
        {motionState === "magnet-moves"
          ? SR02_APPARATUS_CAPTIONS.magnetMoves
          : SR02_APPARATUS_CAPTIONS.coilMoves}
      </p>
      <p data-results="qualitative">{SR02_APPARATUS_CAPTIONS.observation}</p>
      <p>
        Read the introduction's relative-motion argument in the{" "}
        <a href="/papers/special-relativity/view/german/#s0-p1-s3">German source</a> or{" "}
        <a href="/papers/special-relativity/view/english/#s0-p1-s3">English translation</a>.
      </p>
      <details open={resolutionOpen || undefined}>
        <summary>How the 1905 paper removes this asymmetry (§6)</summary>
        <p data-resolution="section-6">{SR02_APPARATUS_CAPTIONS.resolution}</p>
        <p>
          Read the new manner of expression in the{" "}
          <a href="/papers/special-relativity/view/german/#s6-p10-s1">German source</a> or{" "}
          <a href="/papers/special-relativity/view/english/#s6-p10-s1">English translation</a>.
        </p>
      </details>
    </div>
  );
}

function AnalyticPanel({ snapshot }: { snapshot: Parameters<typeof result>[0] }) {
  const ratio = result(snapshot, "electromotiveForceConductorFrame");
  return (
    <div data-panel="analytic">
      <h3>Accepted snapshot</h3>
      <table>
        <caption>
          Both descriptions of the same event. The electromotive-force ratio names the simultaneity
          slice that fixed the path.
        </caption>
        <tbody>
          <tr>
            <th scope="row">B (magnet rest)</th>
            <td>
              <SnapshotReading snapshot={snapshot} quantityId="magneticFieldStationary" unit="T" />
            </td>
          </tr>
          <tr>
            <th scope="row">E (magnet rest)</th>
            <td>
              <SnapshotReading
                snapshot={snapshot}
                quantityId="electricFieldStationary"
                unit="V/m"
              />
            </td>
          </tr>
          <tr>
            <th scope="row">E′_y (conductor rest)</th>
            <td>
              <SnapshotReading snapshot={snapshot} quantityId="electricFieldMoving" unit="V/m" />
            </td>
          </tr>
          <tr>
            <th scope="row">Force on q (magnet rest)</th>
            <td>
              <SnapshotReading
                snapshot={snapshot}
                quantityId="transverseForceLaboratory"
                unit="N"
              />
            </td>
          </tr>
          <tr>
            <th scope="row">Force on q (conductor rest)</th>
            <td>
              <SnapshotReading snapshot={snapshot} quantityId="transverseForceComoving" unit="N" />
            </td>
          </tr>
          <tr>
            <th scope="row">Electromotive force, magnet rest</th>
            <td>
              <SnapshotReading
                snapshot={snapshot}
                quantityId="electromotiveForceMagnetFrame"
                unit="V"
              />
            </td>
          </tr>
          <tr>
            <th scope="row">Electromotive force, conductor rest</th>
            <td data-slice-frame="K">
              <SnapshotReading snapshot={snapshot} quantityId="electromotiveForceConductorFrame" />
              {ratio.status === "value" ? " V (slice: magnet rest K)" : null}
            </td>
          </tr>
          <tr>
            <th scope="row">Excess γ − 1</th>
            <td>
              <SnapshotReading snapshot={snapshot} quantityId="electromotiveForceExcess" />
            </td>
          </tr>
          <tr>
            <th scope="row">Endpoint offset</th>
            <td>
              <SnapshotReading
                snapshot={snapshot}
                quantityId="endpointSimultaneityOffset"
                unit="s"
              />
            </td>
          </tr>
          <tr>
            <th scope="row">Circuit current</th>
            <td>
              <SnapshotReading snapshot={snapshot} quantityId="inducedCircuitCurrent" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export function MagnetConductorComparison({ example }: { example: PreparedSr02Example }) {
  return <MagnetConductorLab example={example} />;
}
