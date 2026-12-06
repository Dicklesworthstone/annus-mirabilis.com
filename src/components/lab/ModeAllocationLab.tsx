"use client";

import { type FormEvent, type ReactNode, useCallback, useId, useRef, useState } from "react";
import { getKernelListingsForInstrument } from "../../content/kernel/listings.ts";
import { typedOrNaN } from "../../experiments/controls/typedNumber.ts";
import { CurrencyForView } from "../../experiments/labels/CurrencyForView.tsx";
import {
  executionLabelFor,
  executionStateKindFromHostLabel,
} from "../../experiments/labels/executionLabelFor.ts";
import { executionLabelAttributes } from "../../experiments/labels/resultAttributes.ts";
import { LQ02_CAPTION } from "../../experiments/lq02/definition.ts";
import { LQ02_DRAFT_TAPE } from "../../experiments/lq02/draftTape.ts";
import { createLq02Session, LQ02_OUTPUTS } from "../../experiments/lq02/owner.ts";
import {
  DEFAULT_LQ02_INPUTS,
  type Lq02Inputs,
  type RadiationResult,
} from "../../experiments/lq02/session";
import { LQ02_TAPE } from "../../experiments/lq02/tape.ts";
import { notModeledFor } from "../../experiments/notModeled.ts";
import { LabTapeLink, useDraftTapeLink } from "../../experiments/permalink/LabTapeLink.tsx";
import { deriveHostExecution } from "../../experiments/provenance/executionState.ts";
import { refusalSentence } from "../../experiments/results/refusalSentence.ts";
import type { RequestRefusal } from "../../experiments/results/refusals.ts";
import { instrumentRootAttributes } from "../../experiments/store/identityAttributes.ts";
import { createReaderCheckpointBinding } from "../../experiments/store/readerCheckpoint.ts";
import { useRetainedSession } from "../../experiments/store/retainedSession.tsx";
import { useInstrumentView } from "../../experiments/store/useExperimentSnapshot.ts";
import sourceDigests from "../../generated/lab-source-digests.json";
import { PREDICT_PROMPTS } from "../../generated/predict-prompts.ts";
import { LQ02_READER_WEAVE } from "../../reader/weave/modeAllocationPassages.ts";
import { SessionResultWeave } from "../../reader/weave/SessionResultWeave.tsx";
import { AcceptedStatus } from "./AcceptedStatus.tsx";
import { ExperimentSettings } from "./ExperimentSettings.tsx";
import { KEPT_RESULT } from "./keptResult.ts";
import { LabMargin } from "./LabMargin.tsx";
import { PredictGatePanels, usePredictGate, withPredictions } from "./PredictGate.tsx";
import { display, fixed, sentenceNumber } from "./presentation.ts";
import { Sci } from "./Sci.tsx";
import { ShowTheCode } from "./ShowTheCode.tsx";
import { withScripts } from "./subscripts.tsx";

/**
 * lq-02's manifest list, not a second copy of it (am-rc1001-bridge-plan-pcjk.26).
 *
 * The five sentences here agreed with content/experiments/lq-02.yaml except for a trailing full
 * stop on each. The one visible use strips those stops already -- `line.replace(/\.$/, "")` where
 * the line is rendered -- so reading the manifest changes nothing a reader sees.
 */
const NOT_MODELED: readonly string[] = notModeledFor("lq-02");

type Draft = Readonly<{ T: string; nuCutoff: string; probeFrequency: string }>;

const LQ02_PROMPTS = PREDICT_PROMPTS["lq-02"] ?? [];

function toDraft(inputs: Lq02Inputs): Draft {
  return {
    T: String(inputs.T),
    nuCutoff: String(inputs.nuCutoff),
    probeFrequency: String(inputs.probeFrequency),
  };
}

function fromDraft(draft: Draft): Lq02Inputs {
  return {
    // A blank or partial field reaches the validator as NaN and is refused as not a number, rather
    // than as a temperature or frequency of zero (dispatch 184).
    T: typedOrNaN(draft.T),
    nuCutoff: typedOrNaN(draft.nuCutoff),
    probeFrequency: typedOrNaN(draft.probeFrequency),
    constantSetId: "modern-si-2019",
  };
}

function formatValue(result: RadiationResult<number>, unit: string, digits = 6): ReactNode {
  if (result.status === "value")
    return (
      <>
        <Sci value={result.value} digits={digits} />
        {unit ? ` ${unit}` : ""}
      </>
    );
  if (result.status === "outside-domain") return `Not modeled here: ${result.reason}`;
  return result.status;
}

export function ModeAllocationLab({
  instanceId,
  restoreFromLocation = true,
  example = DEFAULT_LQ02_INPUTS,
  title = "Classical mode-energy allocation",
  highlightPaper = false,
}: {
  example?: Lq02Inputs;
  instanceId?: string | undefined;
  restoreFromLocation?: boolean | undefined;
  title?: string;
  highlightPaper?: boolean;
}) {
  const id = useId();
  const sourceDigest = sourceDigests["lq-02"];
  const session = useRetainedSession(
    { experimentId: "lq-02", instanceId: instanceId ?? id, sourceDigest },
    (ownerId) => createLq02Session(ownerId, example),
    createReaderCheckpointBinding(LQ02_TAPE),
  );
  const view = useInstrumentView(session);
  const accepted = session.acceptedParameters();
  const snapshot = session.getCalculation();
  const executionKind = executionStateKindFromHostLabel(
    deriveHostExecution(
      view,
      LQ02_OUTPUTS,
      sourceDigest,
      view.accepted === session.getServerSnapshot().accepted,
    ).label,
  );
  const [draft, setDraftState] = useState<Draft>(() => toDraft(accepted));
  const draftRevision = useRef(0);
  const setDraft = useCallback((next: Parameters<typeof setDraftState>[0]) => {
    draftRevision.current++;
    setDraftState(next);
  }, []);
  const [error, setError] = useState("");
  /**
   * The refusal OBJECT beside the sentence, so the readouts can be marked stale (am-m79c).
   *
   * `error` alone is a sentence, and a sentence carries neither the refusal's registered code nor
   * anything the currency indicator can read. Before this, a reader who entered a non-positive
   * cutoff was told why and was not told that the energies beside the message still belonged to the
   * previous settings.
   */
  const [refusal, setRefusal] = useState<RequestRefusal | null>(null);
  const [divergence, setDivergence] = useState<RadiationResult<number> | null>(null);
  // The controls come first; the energies, their ratio and the refusal to total them wait.
  const gate = usePredictGate("lq-02", LQ02_PROMPTS);
  // A shared ?tape= link puts its settings in the FORM and calculates nothing; Apply runs them.
  // The draft is set rather than the accepted inputs, so a reader sees what arrived and chooses.
  const tapeLink = useDraftTapeLink(
    LQ02_DRAFT_TAPE,
    accepted,
    true,
    (settings) => {
      setDraft(toDraft(settings as unknown as Lq02Inputs));
    },
    undefined,
    { draftRevision, session },
    { restoreFromLocation },
  );

  // One sentence for the status line: the energy the classical allocation holds up to the cutoff,
  // and what widening the cutoff tenfold does to it.
  const cutoffAndTemperature = `with resonators up to ${sentenceNumber(accepted.nuCutoff)} Hz at ${sentenceNumber(accepted.T)} K`;
  const statusSummary =
    snapshot.energyUpToCutoff.status === "value"
      ? `${cutoffAndTemperature}, the classical allocation holds ${sentenceNumber(snapshot.energyUpToCutoff.value)} J per cubic metre${snapshot.growthRatio === null ? "." : `, and widening the cutoff tenfold multiplies it by ${sentenceNumber(snapshot.growthRatio)}.`}`
      : `${cutoffAndTemperature}, the classical allocation's energy is not computed.`;

  function apply(next: Lq02Inputs) {
    // Each field is a positive quantity. A zero or negative value used to reach the kernel, and the
    // table printed its outside-domain reason in every row: "Not modeled here: Cutoff frequency must
    // be positive and finite (got -1e+300)." One validator now serves the page and the domain sweep.
    const checked = session.apply(next);
    if (checked.kind !== "accepted") {
      setError(
        checked.kind === "refused" ? refusalSentence(checked.refusal) : checked.outcome.message,
      );
      setRefusal(checked.kind === "refused" ? checked.refusal : null);
      return;
    }
    setDivergence(null);
    setError("");
    setRefusal(null);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    apply(fromDraft(draft));
  }

  function widen(factor: number) {
    const next = { ...accepted, nuCutoff: accepted.nuCutoff * factor };
    setDraft(toDraft(next));
    apply(next);
  }

  function handleRemoveUpperLimit() {
    setDivergence(session.removeUpperLimit());
  }

  return (
    <section
      className="laboratory"
      aria-labelledby={`${id}-title`}
      data-instrument-id="lq-02"
      {...instrumentRootAttributes(view)}
      data-measurement-revision={
        view.requested?.revisions.measurement ?? view.accepted?.revisions.measurement
      }
      data-accepted-measurement-revision={view.accepted?.revisions.measurement}
      {...executionLabelAttributes(executionKind)}
    >
      <header className="lab-heading">
        <p className="eyebrow">Classical mode-energy allocation</p>
        <h2 id={`${id}-title`}>{title}</h2>
        <span className="badge">{executionLabelFor(executionKind).text}</span>
        <CurrencyForView view={view} validationRefusal={refusal} />
      </header>

      <noscript>
        <p className="notice">
          JavaScript is off. The table below shows the complete worked example for the default
          settings, calculated when the site was built. Changing settings requires JavaScript.
        </p>
      </noscript>

      {/* The prediction comes first, as on 17 of the 22 laboratories that have both a gate and
          .lab-columns (counted 2026-09-26, dispatch 263). This used to say it sat under the
          instrument "as it does on every other laboratory"; it did so on 5. Below the controls it
          put the prediction 1038px down at 1440. */}
      <PredictGatePanels gate={gate} />
      <div className="lab-columns">
        <form onSubmit={submit} aria-label="Mode-allocation settings" className="controls">
          <div className="actions">
            <button type="button" onClick={() => widen(10)}>
              Widen tenfold
            </button>
            <button type="button" onClick={() => widen(0.1)}>
              Narrow tenfold
            </button>
            <button type="button" onClick={handleRemoveUpperLimit}>
              Remove the upper limit
            </button>
          </div>
          <ExperimentSettings contents="temperature, cutoff and probe frequencies">
            <label htmlFor={`${id}-T`}>Temperature (K)</label>
            <input
              id={`${id}-T`}
              inputMode="decimal"
              value={draft.T}
              onChange={(e) => setDraft({ ...draft, T: e.target.value })}
            />

            <label htmlFor={`${id}-nuc`}>Highest resonator frequency, the cutoff (Hz)</label>
            <input
              id={`${id}-nuc`}
              inputMode="decimal"
              value={draft.nuCutoff}
              onChange={(e) => setDraft({ ...draft, nuCutoff: e.target.value })}
            />

            <label htmlFor={`${id}-probe`}>Probe frequency, for the share-above readout (Hz)</label>
            <input
              id={`${id}-probe`}
              inputMode="decimal"
              value={draft.probeFrequency}
              onChange={(e) => setDraft({ ...draft, probeFrequency: e.target.value })}
            />

            <button type="submit">Apply</button>
          </ExperimentSettings>
          {error && (
            <p className="error" role="alert">
              {error} {KEPT_RESULT}
            </p>
          )}
        </form>
        <LabTapeLink link={withPredictions(tapeLink, gate)} sharePath="/lab/lq-02/" />
        <AcceptedStatus
          worked={executionKind === "static-example"}
          summary={statusSummary}
          response={gate.response}
        />

        <div className="readouts">
          <table {...gate.response}>
            <tbody>
              <tr>
                <th scope="row">Mean energy per resonator oscillation</th>
                <td>{formatValue(snapshot.meanResonatorEnergy, "J")}</td>
              </tr>
              <tr>
                <th scope="row">Energy with resonators up to the cutoff</th>
                <td>{formatValue(snapshot.energyUpToCutoff, "J/m³")}</td>
              </tr>
              <tr>
                <th scope="row">Share of that energy above the probe frequency</th>
                <td>{formatValue(snapshot.shareAboveProbe, "")}</td>
              </tr>
              <tr>
                <th scope="row">Energy after widening the cutoff tenfold</th>
                <td>{formatValue(snapshot.tenfoldWidenedEnergy, "J/m³")}</td>
              </tr>
              <tr>
                <th scope="row">Ratio: tenfold-widened energy ÷ current energy</th>
                <td>
                  {snapshot.growthRatio === null
                    ? "not computable"
                    : fixed(snapshot.growthRatio, 3)}
                </td>
              </tr>
            </tbody>
          </table>

          <p className="model-note" {...gate.response}>
            {/* Only a computed energy is stated. The fallback read "holds an unmodeled amount J per
                cubic meter", with the unit left dangling, whenever the cutoff was refused. */}
            {snapshot.energyUpToCutoff.status === "value" && (
              <>
                With resonators up to <Sci value={accepted.nuCutoff} digits={3} /> Hz at{" "}
                {display(accepted.T)} K, the classical allocation holds{" "}
                <Sci value={snapshot.energyUpToCutoff.value} digits={3} /> J per cubic meter; each
                tenfold widening multiplies it by 1000.{" "}
              </>
            )}
            Every resonator oscillation carries the same mean energy <var>k</var>
            <sub>B</sub>
            <var>T</var> (source notation (<var>R</var>/<var>N</var>)<var>T</var>), which §1 notes
            is two-thirds of a free molecule's mean kinetic energy.
          </p>

          <details data-planck-allocation {...gate.response}>
            <summary>Compare with Planck's 1900 formula</summary>
            <p>
              Hold the temperature and frequency range fixed and change the energy-allocation rule.
              Both columns use modern SI constants; these are calculated model values, not
              historical measurements. Planck's formula approaches the classical result at low
              frequencies, but gives progressively less energy to the high frequencies.
            </p>
            <table>
              <caption>
                Energy per cubic metre at {display(accepted.T)} K, with the accepted cutoff{" "}
                <Sci value={accepted.nuCutoff} digits={3} /> Hz
              </caption>
              <thead>
                <tr>
                  <th scope="col">Frequency range</th>
                  <th scope="col">Classical allocation</th>
                  <th scope="col">Planck's formula</th>
                </tr>
              </thead>
              <tbody>
                <tr data-planck-range="current">
                  <th scope="row">Zero to the accepted cutoff</th>
                  <td>{formatValue(snapshot.energyUpToCutoff, "J/m³")}</td>
                  <td>{formatValue(snapshot.planckEnergyUpToCutoff, "J/m³")}</td>
                </tr>
                <tr data-planck-range="tenfold">
                  <th scope="row">Zero to ten times the cutoff</th>
                  <td>{formatValue(snapshot.tenfoldWidenedEnergy, "J/m³")}</td>
                  <td>{formatValue(snapshot.planckTenfoldWidenedEnergy, "J/m³")}</td>
                </tr>
                <tr data-planck-range="all">
                  <th scope="row">All positive frequencies</th>
                  <td>{formatValue(snapshot.classicalTotal, "J/m³")}</td>
                  <td>{formatValue(snapshot.planckTotal, "J/m³")}</td>
                </tr>
              </tbody>
            </table>
            <p>
              Widening the classical range keeps multiplying its energy. Planck's cumulative energy
              instead approaches a finite total. That total depends on the temperature, not on where
              a graph ends: doubling the temperature multiplies it by sixteen. Planck's radiation
              formula does not by itself establish Einstein's later claim that radiation behaves as
              independent light quanta.
            </p>
            <p>
              <a href="/lab/lq-03/">Inspect the spectra and the regions where the laws agree.</a>
            </p>
          </details>

          <p className="model-note">
            §2's Avogadro match and §4's later entropy argument (a separate instrument) use two
            disjoint limits of the same spectrum: the classical region, admitted at the 1% criterion
            for x ≤ {fixed(snapshot.regimeBoundaries.classicalBoundaryX, 7)}, and the Wien region,
            admitted at x ≥ {fixed(snapshot.regimeBoundaries.wienBoundaryX, 6)}. Meeting both
            arguments does not mean one "quantum regime" supplied both numbers.
          </p>

          {divergence && divergence.status === "outside-domain" && (
            <div className="refusal" role="status" {...gate.response}>
              <p>
                <strong>Not modeled here:</strong> {divergence.reason}
              </p>
              <p className="fine">
                The last accepted, finite-range snapshot above (up to{" "}
                <Sci value={accepted.nuCutoff} digits={3} /> Hz) stays visible and is not replaced
                by this refusal.
              </p>
            </div>
          )}

          <details>
            <summary>The historical Avogadro readout, from Einstein's §2 constants</summary>
            <table>
              <tbody>
                <tr>
                  <th scope="row">N, from Einstein's printed §2 constants (historical)</th>
                  <td>
                    <Sci value={snapshot.avogadro.avogadroConstant} digits={6} /> mol⁻¹
                  </td>
                </tr>
                <tr>
                  <th scope="row">N, as printed in §2</th>
                  <td>
                    <Sci value={snapshot.avogadro.printedAvogadroConstant} digits={2} /> mol⁻¹
                  </td>
                </tr>
                <tr>
                  <th scope="row">
                    N<sub>A</sub>, defined, 2019 SI (modern)
                  </th>
                  <td>
                    <Sci value={snapshot.avogadro.modernComparisons.modernAvogadro} digits={8} />{" "}
                    mol⁻¹
                  </td>
                </tr>
                <tr>
                  <th scope="row">Hydrogen-atom mass from the printed N (historical)</th>
                  <td>
                    <Sci value={snapshot.avogadro.printedHydrogenAtomMassGrams} digits={2} /> g
                  </td>
                </tr>
                <tr>
                  <th scope="row">Hydrogen-atom mass, modern (labeled modern)</th>
                  <td>
                    <Sci
                      value={snapshot.avogadro.modernComparisons.modernHydrogenAtomMassGrams}
                      digits={6}
                    />{" "}
                    g
                  </td>
                </tr>
              </tbody>
            </table>
            <p className="fine">
              α is a suspected historical typographical correction (10⁻⁵⁷, not the witness's 10⁻⁵⁶);
              R = 8.31×10⁷ erg mol⁻¹ K⁻¹ and L = 3×10¹⁰ cm s⁻¹ are declared editorial inputs, not
              printed values, since §2 does not appear to print either. This readout is never mixed
              with a modern constant in the same number.
            </p>
          </details>

          <p className="fine">
            Not modeled: {NOT_MODELED.map((line) => line.replace(/\.$/, "")).join("; ")}.
          </p>

          <details>
            <summary>Show which functions computed these numbers</summary>
            <p>
              src/physics/reference/radiation/classical.ts (classicalCutoffEnergyDensity,
              classicalTotalEnergy, meanResonatorEnergy),
              src/physics/reference/radiation/classicalRelative.ts (classicalShareAboveProbe and
              classicalCutoffGrowth), src/physics/reference/radiation/avogadro.ts
              (avogadroFromPlanckConstants), src/physics/reference/radiation/spectra.ts
              (regimeRelativeErrors), src/physics/reference/radiation/bandIntegration.ts
              (planckCutoffEnergyDensity and planckTotalEnergyDensity), and
              src/experiments/lq02/session.ts (which gathers these results for the page; this
              component never recomputes any of them).
            </p>
          </details>
        </div>
      </div>

      <div {...gate.response}>
        <SessionResultWeave
          session={session}
          binding={LQ02_READER_WEAVE}
          suspended={error !== ""}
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
        {withScripts(LQ02_CAPTION.r0)}
      </p>
      <p data-detail="1">
        <noscript>
          <b className="reading-label">Full explanation</b>
        </noscript>
        {withScripts(LQ02_CAPTION.r1)}
      </p>
      <p data-detail="2" hidden>
        <noscript>
          <b className="reading-label">Every step</b>
        </noscript>
        {withScripts(LQ02_CAPTION.r2)}
      </p>
      <LabMargin>{withScripts(LQ02_CAPTION.r3)}</LabMargin>

      {/* The reader can read the evaluator that produced these numbers (am-f3e4). */}
      <ShowTheCode instrumentId="lq-02" listings={getKernelListingsForInstrument("lq-02")} />
    </section>
  );
}
