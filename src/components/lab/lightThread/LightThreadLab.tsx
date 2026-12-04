"use client";

import { type FormEvent, useEffect, useId, useState } from "react";
import { ExecutionChrome } from "../../../experiments/labels/ExecutionChrome.tsx";
import { executionStateKindFromHostLabel } from "../../../experiments/labels/executionLabelFor.ts";
import { labelRootAttributes } from "../../../experiments/labels/resultAttributes.ts";
import {
  decodeLightThreadParameters,
  encodeLightThreadParameters,
  LIGHT_THREAD_BOUNDS,
  LIGHT_THREAD_CAPTION,
  LIGHT_THREAD_CONSTANT_LABELS,
  LIGHT_THREAD_CONSTANT_SETS,
  LIGHT_THREAD_DEFAULTS,
  LIGHT_THREAD_QUANTITIES,
  type LightThreadNumericParameterId,
  type LightThreadParameters,
  type LightThreadQuantityId,
} from "../../../experiments/lightThread/definition.ts";
import { LIGHT_THREAD_READER_CHECKPOINT } from "../../../experiments/lightThread/readerCheckpoint.ts";
import {
  createLightThreadSession,
  LIGHT_THREAD_OUTPUTS,
} from "../../../experiments/lightThread/session.ts";
import { LIGHT_THREAD_TAPE } from "../../../experiments/lightThread/tape.ts";
import { exportLightThreadEvidence } from "../../../experiments/lightThread/transfer.ts";
import { LabTapeLink, useLabTapeLink } from "../../../experiments/permalink/LabTapeLink.tsx";
import { deriveHostExecution } from "../../../experiments/provenance/executionState.ts";
import { ExperimentRuntimeError } from "../../../experiments/refusal.ts";
import { instrumentRootAttributes } from "../../../experiments/store/identityAttributes.ts";
import type { AcceptedSnapshot } from "../../../experiments/store/instanceStore.ts";
import { useRetainedSession } from "../../../experiments/store/retainedSession.tsx";
import { useInstrumentView } from "../../../experiments/store/useExperimentSnapshot.ts";
import { ExperimentSettings } from "../ExperimentSettings.tsx";
import { LabMargin } from "../LabMargin.tsx";
import { display, identity, result } from "../presentation.ts";
import { withScripts } from "../subscripts.tsx";
import styles from "./LightThreadLab.module.css";

const fields: Readonly<Record<LightThreadNumericParameterId, string>> = Object.freeze({
  frequencyHz: "Source-frame frequency ν (Hz)",
  pulseEnergyJ: "Energy E of one pulse in the source frame (J)",
  beta: "Observer speed β = v/c along +x",
  angleDeg: "Pulse direction relative to +x in the source frame (degrees)",
});

function draftOf(p: LightThreadParameters): Record<keyof LightThreadParameters, string> {
  return {
    frequencyHz: String(p.frequencyHz),
    pulseEnergyJ: String(p.pulseEnergyJ),
    beta: String(p.beta),
    angleDeg: String(p.angleDeg),
    constantSetId: p.constantSetId,
  };
}

function Reading({ snapshot, id }: { snapshot: AcceptedSnapshot; id: LightThreadQuantityId }) {
  const item = result(snapshot, id);
  if (item.status !== "value" || typeof item.value !== "number") {
    throw new ExperimentRuntimeError(
      "snapshot-missing-scalar",
      `Light-thread snapshot has no scalar ${id}.`,
      "light-thread",
    );
  }
  return <span data-quantity-id={id}>{display(item.value)}</span>;
}

function QuantityTable({
  snapshot,
  ids,
  caption,
}: {
  snapshot: AcceptedSnapshot;
  ids: readonly LightThreadQuantityId[];
  caption: string;
}) {
  return (
    <section
      className={styles.tableWrap}
      aria-label={caption}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be focusable
      tabIndex={0}
    >
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Quantity</th>
            <th scope="col">Value</th>
            <th scope="col">Unit</th>
          </tr>
        </thead>
        <tbody>
          {ids.map((id) => (
            <tr key={id}>
              <th scope="row">{LIGHT_THREAD_QUANTITIES[id].label}</th>
              <td>
                <Reading snapshot={snapshot} id={id} />
              </td>
              <td>{LIGHT_THREAD_QUANTITIES[id].unit}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function LightThreadLab({
  sourceDigest = "",
  instanceId,
  restoreFromLocation = true,
}: {
  sourceDigest?: string;
  instanceId?: string;
  restoreFromLocation?: boolean;
} = {}) {
  const id = useId();
  const session = useRetainedSession(
    { experimentId: "light-thread", instanceId: instanceId ?? `light-thread-${id}`, sourceDigest },
    (retainedId) => createLightThreadSession(retainedId),
    LIGHT_THREAD_READER_CHECKPOINT,
  );
  const view = useInstrumentView(session);
  const [draft, setDraft] = useState(() =>
    draftOf(
      (session.getSnapshot().accepted?.parameters as LightThreadParameters | undefined) ??
        LIGHT_THREAD_DEFAULTS,
    ),
  );
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const tapeLink = useLabTapeLink(
    LIGHT_THREAD_TAPE,
    session,
    view.accepted?.parameters,
    ready,
    (parameters) => {
      setDraft(draftOf(parameters));
      setError("");
      setAnnouncement("All three paper comparisons now use the restored settings.");
    },
    { restoreFromLocation },
  );
  const snapshot = view.accepted;
  if (!snapshot)
    throw new ExperimentRuntimeError(
      "no-accepted-snapshot",
      "The light thread requires an accepted snapshot.",
      "light-thread",
    );
  const accepted = snapshot.parameters as LightThreadParameters;

  useEffect(() => {
    setReady(true);
    // A clarification belongs to the reader's URL. Its retained owner already holds the
    // accepted experiment; applying the paper's query or the defaults would restart it.
    if (!restoreFromLocation) return;
    function restore() {
      const query = window.location.search;
      const parameters = new URLSearchParams(query);
      // Tapes have their own verified restore. An ordinary visit or notebook preview must
      // leave a retained comparison intact rather than silently apply the default example.
      if (parameters.has("tape") || !parameters.has("lt")) return;
      const state = decodeLightThreadParameters(query);
      if (state.kind !== "accepted") {
        setError(`${state.reason} The last accepted worked example remains displayed.`);
        return;
      }
      const outcome = session.apply(state.parameters);
      if (outcome.kind !== "accepted") {
        setError(outcome.reason);
        return;
      }
      setDraft(draftOf(outcome.parameters));
      setError("");
    }
    restore();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [session, restoreFromLocation]);

  function apply(parameters: LightThreadParameters) {
    const outcome = session.apply(parameters);
    if (outcome.kind !== "accepted") {
      setError(outcome.reason);
      return;
    }
    setDraft(draftOf(outcome.parameters));
    setError("");
    setAnnouncement("All three paper comparisons now use the same accepted settings.");
  }

  function draftParameters(): LightThreadParameters {
    return Object.fromEntries(
      Object.entries(draft).map(([key, value]) => [
        key,
        key === "constantSetId" ? value : value.trim() === "" ? Number.NaN : Number(value),
      ]),
    ) as LightThreadParameters;
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    apply(draftParameters());
  }

  /**
   * The instrument answers an out-of-range setting, not the browser (am-fd1f).
   *
   * Every control carries min and max, so constraint validation ran FIRST and the
   * form never submitted: `apply` was never called, the session never evaluated, and
   * a reader who typed 1.5 for beta was told "Value must be less than or equal to
   * 0.999999" by the widget. Measured in Chromium and WebKit; in both, the browser
   * answered and the instrument never spoke.
   *
   * What the instrument says instead is editorial content rather than an error
   * string: "The observer speed β must be between −0.999999 and 0.999999. These are
   * this instrument's admission bounds." AGENTS.md draws exactly that line - the
   * bounds are numerical admission limits, not claims of physical impossibility -
   * and the page repeats it in its own model-limits disclosure. A widget message
   * replaces the one sentence the edition wanted this reader to have.
   *
   * preventDefault suppresses the native bubble; it does NOT make the form valid, so
   * the control still blocks the value and nothing out of range reaches the model.
   * The refusal text comes from the same evaluator the submit path uses, so there is
   * one source of truth for the wording and no second copy to drift.
   */
  function announceRefusal(event: { preventDefault: () => void }) {
    event.preventDefault();
    apply(draftParameters());
  }

  // Earned per snapshot (am-inst-execution-labels-5ywv): the build-time example is a static worked
  // example, an accepted recalculation a host calculation; without the page's source digest no label
  // is earned.
  const executionKind = executionStateKindFromHostLabel(
    deriveHostExecution(
      view,
      LIGHT_THREAD_OUTPUTS,
      sourceDigest,
      snapshot === session.getServerSnapshot().accepted,
    ).label,
  );
  return (
    <section
      className="laboratory"
      data-instrument-id="light-thread"
      data-constant-set={accepted.constantSetId}
      {...instrumentRootAttributes(view)}
      {...labelRootAttributes(executionKind, view, "frequencyMoving")}
      aria-labelledby={`${id}-title`}
      {...identity(snapshot)}
    >
      <header className="lab-heading">
        <div>
          <p className="eyebrow">One pulse · Three distinct questions</p>
          <h2 id={`${id}-title`}>Follow the energy without confusing the claims</h2>
        </div>
      </header>
      <div className="lab-status-row">
        <ExecutionChrome state={executionKind} view={view} />
      </div>
      <noscript>
        <p className="notice">
          The default worked example and all its numbers are readable without JavaScript. Changing
          settings or restoring a bookmark requires JavaScript.
        </p>
      </noscript>
      <div className="lab-columns">
        <div>
          <form
            noValidate
            className={styles.controls}
            onSubmit={submit}
            aria-label="Light-thread settings"
          >
            <fieldset disabled={!ready}>
              <legend className="visually-hidden">
                Keep the pulse fixed, or change what was emitted
              </legend>
              <details className="lab-predict">
                <summary>Predict first</summary>
                <p>
                  Keep the source frequency and pulse energy fixed. Will a receding observer report
                  less energy per quantum, fewer quanta, or both? Compare E/(hν) in the two frames
                  after changing β. No answer is required to continue.
                </p>
              </details>
              {(["beta"] as const).map((key) => (
                <div className="input-field" key={key}>
                  <label htmlFor={`${id}-${key}`}>{fields[key]}</label>
                  <input
                    id={`${id}-${key}`}
                    name={key}
                    type="number"
                    step="any"
                    min={LIGHT_THREAD_BOUNDS[key].min}
                    max={LIGHT_THREAD_BOUNDS[key].max}
                    required
                    value={draft[key]}
                    onInvalid={announceRefusal}
                    onChange={(event) =>
                      setDraft((previous) => ({ ...previous, [key]: event.target.value }))
                    }
                  />
                </div>
              ))}
              <div className="actions">
                <button type="submit" className="button">
                  Apply settings
                </button>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => apply({ ...accepted, beta: 0 })}
                >
                  Same pulse, source observer
                </button>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => apply(LIGHT_THREAD_DEFAULTS)}
                >
                  Reset worked example
                </button>
              </div>
              <ExperimentSettings contents="source frequency, pulse energy, source-frame angle and constant set">
                <div className="input-grid">
                  {(["frequencyHz", "pulseEnergyJ", "angleDeg"] as const).map((key) => (
                    <div className="input-field" key={key}>
                      <label htmlFor={`${id}-${key}`}>{fields[key]}</label>
                      <input
                        id={`${id}-${key}`}
                        name={key}
                        type="number"
                        step="any"
                        min={LIGHT_THREAD_BOUNDS[key].min}
                        max={LIGHT_THREAD_BOUNDS[key].max}
                        required
                        value={draft[key]}
                        onInvalid={announceRefusal}
                        onChange={(event) =>
                          setDraft((previous) => ({ ...previous, [key]: event.target.value }))
                        }
                      />
                    </div>
                  ))}
                  <div className="input-field">
                    <label htmlFor={`${id}-constantSetId`}>Constants for this comparison</label>
                    <select
                      id={`${id}-constantSetId`}
                      name="constantSetId"
                      value={draft.constantSetId}
                      onChange={(event) =>
                        setDraft((previous) => ({ ...previous, constantSetId: event.target.value }))
                      }
                    >
                      {LIGHT_THREAD_CONSTANT_SETS.map((constantSetId) => (
                        <option key={constantSetId} value={constantSetId}>
                          {LIGHT_THREAD_CONSTANT_LABELS[constantSetId]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <p className="fine">Changes here apply with Apply settings.</p>
              </ExperimentSettings>
            </fieldset>
          </form>
          {error && (
            <p className="notice" role="alert">
              {withScripts(error)}
            </p>
          )}
          <p role="status" aria-live="polite">
            {announcement}
          </p>
          <p className="fine">
            Accepted settings: ν = {display(accepted.frequencyHz)} Hz; E ={" "}
            {display(accepted.pulseEnergyJ)} J per pulse; β = {display(accepted.beta)}; source-frame
            angle = {display(accepted.angleDeg)}°. Changing only β changes the observer, not the
            emitted pulse.
          </p>
          <p className="fine" data-accepted-constants={accepted.constantSetId}>
            Accepted constants:{" "}
            <strong>{LIGHT_THREAD_CONSTANT_LABELS[accepted.constantSetId]}</strong>.
            {accepted.constantSetId === "modern-si-2019" ? (
              <>
                {" "}
                The SI definitions of h and c are exact; the calculations use rounded arithmetic.
              </>
            ) : (
              <>
                {" "}
                The quantum scale uses the printed Wien coefficient β<sub>W</sub> and estimate N,
                with the registry’s editorial 1905 value for R. Its speed of light is the same set’s
                editorial value, converted from centimetres per second. These are rounded historical
                inputs; R and c are not printed numerically in the paper’s §2.
              </>
            )}
          </p>
          <p className="fine">
            <a href={`/lab/light-thread/?${encodeLightThreadParameters(accepted)}`}>
              Bookmark these accepted settings
            </a>
            {/^source:sha256:[a-f0-9]{64}$/.test(sourceDigest) && (
              <>
                {" "}
                ·{" "}
                <a
                  data-light-thread-export
                  href={`data:application/json;charset=utf-8,${encodeURIComponent(exportLightThreadEvidence(snapshot, sourceDigest))}`}
                  download={`light-thread-${accepted.constantSetId}.json`}
                >
                  Export accepted comparison as JSON
                </a>
              </>
            )}
          </p>
          <LabTapeLink sharePath="/lab/light-thread/" link={tapeLink} />
        </div>
        <div className="lab-results">
          <section aria-labelledby={`${id}-quantum`}>
            <h3 id={`${id}-quantum`}>
              1. Light quanta: an energy scale, not a proof of relativity
            </h3>
            <p>
              Einstein’s energy element is (R/N)β<sub>W</sub>ν; its modern counterpart is hν. Here β
              <sub>W</sub> is the Wien constant, distinct from the observer’s speed β.
              {accepted.constantSetId === "modern-si-2019"
                ? " The tables use modern hν."
                : " The tables use (R/N)βWν from the 1905 light-paper set, converted to joules."}{" "}
              Total pulse energy E and frequency ν are independent settings. Their ratio to the
              selected quantum energy is not rounded to an integer.
            </p>
            <p>
              Paper 1’s heuristic concerns dilute radiation in the Wien regime: its entropy behaves
              as if it came from independent elements of this size. This panel only expresses a
              stipulated pulse’s energy in those units. It establishes neither a Wien-regime
              temperature nor the pulse’s structure, and it does not measure a photon count.
            </p>
            <QuantityTable
              snapshot={snapshot}
              caption="Source pulse and quantum-energy comparison"
              ids={[
                "frequencyStationary",
                "energyStationary",
                "quantumEnergyStationary",
                "quantumRatioStationary",
              ]}
            />
            <p>
              <a href="/papers/light-quanta/#s6">Read the light-quanta argument, §6</a> ·{" "}
              <a href="/lab/lq-06/">Compare the entropy coefficients</a>
            </p>
          </section>
          <section aria-labelledby={`${id}-relativity`}>
            <h3 id={`${id}-relativity`}>2. Relativity: energy and frequency change together</h3>
            <p>
              For the same pulse, the wave owners evaluate ν′/ν and E′/E. Both follow q = γ(1 − β
              cos θ), so the pulse-to-quantum energy ratio is unchanged under either selected
              constant set, apart from numerical rounding. The frequency comes from the wave-vector
              transformation; the energy comes from the separately returned density and volume
              factors. This equality compares two computed consequences; it does not independently
              establish light quanta.
            </p>
            <QuantityTable
              snapshot={snapshot}
              caption="The same pulse in the moving frame"
              ids={[
                "frequencyFactor",
                "energyFactor",
                "frequencyMoving",
                "energyMoving",
                "quantumEnergyMoving",
                "quantumRatioMoving",
              ]}
            />
            <p>
              <a href="/papers/special-relativity/#s8">Read relativity, §8</a> ·{" "}
              <a href="/lab/sr-10/">Explore the finite light complex</a>
            </p>
          </section>
          <section aria-labelledby={`${id}-inertia`}>
            <h3 id={`${id}-inertia`}>3. Mass–energy: first specify the system</h3>
            <p>
              A unidirectional light pulse has zero invariant mass. Its energy divided by c² is not
              its rest mass. To connect to the September argument, now add a distinct, equal pulse
              traveling in the opposite direction. Their total source-frame energy is 2E and their
              momenta cancel.
            </p>
            <QuantityTable
              snapshot={snapshot}
              caption="A pulse versus an equal, opposite two-pulse system"
              ids={[
                "pulseEnergyEquivalent",
                "pulseInvariantMass",
                "oppositePulseEnergyMoving",
                "pairEnergyStationary",
                "pairEnergyMoving",
                "pairInvariantMass",
                "bodyMassLoss",
              ]}
            />
            <p>
              For a body initially at rest that emits this balanced pair without recoil, the mass
              decrease is 2E/c². The displayed system invariant mass is a later interpretation. The
              historical argument instead compares two energy ledgers and uses the low-speed
              kinetic-energy premise. It does not require quanta, and we have not assigned the
              unknown initial body energy E₀ = Mc².
            </p>
            <p>
              <a href="/papers/mass-energy/">Read the September paper</a> ·{" "}
              <a href="/lab/me-01/">Follow the two ledgers</a> ·{" "}
              <a href="/lab/me-02/">Inspect the low-speed coefficient</a>
            </p>
          </section>
        </div>
      </div>
      {/* What these numbers are sits directly under them; above the instrument it came between a phone's heading and the result. */}
      <p>
        This is a modern comparison across the papers using the accepted constants declared above.
        Selecting historical constants reconstructs a numerical energy scale; it does not supply a
        historical observation. A programmed consequence is not experimental confirmation.
      </p>

      <p className="fine">
        Not modeled: finite spectral bandwidth, diffraction, media, gravitational shifts, detector
        response, and the recoil from unbalanced single-pulse emission.
      </p>
      <details>
        <summary>Model limits and the code behind the numbers</summary>
        <p>
          The idealization is a unidirectional, monochromatic vacuum pulse between inertial frames.
          The control bounds are numerical admission limits, not claims of physical impossibility.
        </p>
        <p>
          The frequency and energy factors come from the site's code for relativistic waves. Every
          number shown comes from the settings this laboratory last accepted. No FrankenSim result
          is claimed.
        </p>
        <p>
          <a href="https://github.com/Dicklesworthstone/annus-mirabilis.com/blob/main/src/physics/reference/waves.ts">
            Doppler shift and light energy (relativity §§ 7–8)
          </a>{" "}
          ·{" "}
          <a href="https://github.com/Dicklesworthstone/annus-mirabilis.com/blob/main/src/physics/reference/lightThread.ts">
            The light thread across the papers
          </a>{" "}
          ·{" "}
          <a href="https://github.com/Dicklesworthstone/annus-mirabilis.com/blob/main/src/experiments/lightThread/session.ts">
            How the page gathers these results
          </a>
        </p>
      </details>

      {/* The four readings follow the reader's detail setting, as on every other laboratory: direct
          children of the lab root, which labShell.css's detail rules select. */}
      <p className="fine">
        The readings below work through the default modern SI example. The tables above follow your
        accepted settings and constant set.
      </p>
      <p data-detail="0">
        <noscript>
          <b className="reading-label">In one breath</b>
        </noscript>
        {withScripts(LIGHT_THREAD_CAPTION.r0)}
      </p>
      <p data-detail="1">
        <noscript>
          <b className="reading-label">Full explanation</b>
        </noscript>
        {withScripts(LIGHT_THREAD_CAPTION.r1)}
      </p>
      <p data-detail="2" hidden>
        <noscript>
          <b className="reading-label">Every step</b>
        </noscript>
        {withScripts(LIGHT_THREAD_CAPTION.r2)}
      </p>
      <LabMargin>{withScripts(LIGHT_THREAD_CAPTION.r3)}</LabMargin>
    </section>
  );
}
