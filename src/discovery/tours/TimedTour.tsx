/**
 * A timed tour without equations (am-tour-15min-mass-energy-nqz1): every step rendered in place, at
 * detail 0, from the record content/tours/<id>.yaml as src/content/tours/tours.ts resolves it.
 *
 * What each kind of step shows:
 * - first encounter: the paper's own entrance, through the shared renderer the paper page uses;
 * - reading: each paragraph's R0 overview, and a way to the passage that explains it, labelled as
 *   leaving the equation-free path;
 * - instrument: the prompt's question and its three choices, each opening its response in a native
 *   <details>, so the step works without JavaScript and nothing is scored. All four paper tours
 *   mount compact owner-backed instruments with worked tables in the initial HTML. The Brownian
 *   shape comparison also provides histograms and their accessible data tables;
 * - journey stage: the journey's own move summary, by reference, labelled a draft while it is one.
 */
import { createHash } from "node:crypto";
import brownianEntrance from "../../../content/arguments/brownian-motion/entrance-brownian-motion.json";
import lightQuantaEntrance from "../../../content/arguments/light-quanta/entrance-light-quanta.json";
import relativityEntrance from "../../../content/arguments/special-relativity/entrance-special-relativity.json";
import { validateEntranceRecord } from "../../content/entrances/entranceRecord.ts";
import type { Tour, TourStep } from "../../content/tours/tours.ts";
import entranceExample from "../../generated/mass-energy-entrance.json";
import type { MassEnergyEntranceScenario } from "../../reader/entrances/massEnergyExample.ts";
import {
  LazyClockFirstEncounter,
  LazyLightQuantaFirstEncounter,
  LazyMassEnergyFirstEncounter,
} from "../../reader/lazyIslands.tsx";
import { BrownianTourFirstEncounter } from "./BrownianTourFirstEncounter.tsx";
import { BrownianTourInstrument } from "./BrownianTourInstrument.tsx";
import { brownianTourSpec } from "./brownianTourSpec.ts";
import { LightQuantaTourInstrument } from "./LightQuantaTourInstrument.tsx";
import { lightQuantaTourSpec } from "./lightQuantaTourSpec.ts";
import { MassEnergyTourInstrument } from "./MassEnergyTourInstrument.tsx";
import { massEnergyTourSpec } from "./massEnergyTourSpec.ts";
import { RelativityTourInstrument } from "./RelativityTourInstrument.tsx";
import { relativityTourSpec } from "./relativityTourSpec.ts";
import { MarkTourStop, ResumeTour } from "./TourPlace.tsx";

/** "ME-01" for me-01: the name the laboratory page carries. */
const labName = (id: string) => id.toUpperCase();
const minutesText = (m: number) => `${m} ${m === 1 ? "minute" : "minutes"}`;

function FirstEncounter({
  paper,
  step,
}: {
  paper: string;
  step: Extract<TourStep, { kind: "first-encounter" }>;
}) {
  if (paper === "brownian-motion" && step.recordId === brownianEntrance.id)
    return <BrownianTourFirstEncounter record={validateEntranceRecord(brownianEntrance)} />;
  if (paper === "special-relativity" && step.recordId === relativityEntrance.id)
    return <LazyClockFirstEncounter record={validateEntranceRecord(relativityEntrance)} />;
  if (paper === "light-quanta" && step.recordId === lightQuantaEntrance.id)
    return <LazyLightQuantaFirstEncounter record={validateEntranceRecord(lightQuantaEntrance)} />;
  if (step.recordId !== "entrance-mass-energy")
    return (
      <p className="notice">
        This paper's first encounter cannot be shown inside a tour yet.{" "}
        {/*
          THE PAPER IS THE TOUR'S, NOT MASS-ENERGY'S. This read `/papers/mass-energy/#${step.anchor}`
          while interpolating the OTHER paper's anchor, so the three tours that reach this branch
          sent a reader to a page that does not carry the id: /papers/mass-energy/#entry-brownian-
          motion, #entry-light-quanta and #entry-special-relativity. Each paper's own page does
          carry its entry id, so the link resolves once the path follows the anchor.
        */}
        <a href={`/papers/${paper}/#${step.anchor}`}>Open it on the paper's page</a>.
      </p>
    );
  return (
    // As the paper page mounts it (PaperPage.tsx), from the same prepared record and scenarios.
    <LazyMassEnergyFirstEncounter
      record={validateEntranceRecord(entranceExample.record)}
      scenarios={entranceExample.scenarios as readonly MassEnergyEntranceScenario[]}
      sourceDigest={entranceExample.sourceDigest}
    />
  );
}

function Reading({ paper, step }: { paper: string; step: Extract<TourStep, { kind: "reading" }> }) {
  const passage = step.paragraphs.flatMap((p) => p.passages)[0];
  return (
    <>
      {step.paragraphs.map((p) => (
        <p key={p.anchor} data-tour-anchor={p.anchor}>
          {p.r0}
        </p>
      ))}
      {passage ? (
        <p className="fine">
          <a href={`/papers/${paper}/#${passage}`}>
            See this in the paper (this leaves the equation-free path)
          </a>
        </p>
      ) : null}
    </>
  );
}

async function Instrument({ step }: { step: Extract<TourStep, { kind: "instrument" }> }) {
  const lightQuanta = await lightQuantaTourSpec(step);
  if (lightQuanta)
    return (
      <LightQuantaTourInstrument
        step={step}
        spec={lightQuanta}
        instanceId={"tour-" + step.id + "-" + lightQuanta.id}
      />
    );
  const spec = massEnergyTourSpec(step);
  if (spec)
    return (
      <MassEnergyTourInstrument step={step} spec={spec} instanceId={`tour-${step.id}-${spec.id}`} />
    );
  const brownian = await brownianTourSpec(step);
  if (brownian)
    return (
      <BrownianTourInstrument
        step={step}
        spec={brownian}
        instanceId={`tour-${step.id}-${brownian.id}`}
      />
    );
  const relativity = await relativityTourSpec(step);
  if (relativity)
    return (
      <RelativityTourInstrument
        step={step}
        spec={relativity}
        instanceId={`tour-${step.id}-${relativity.id}`}
      />
    );
  return (
    <div data-instrument-step={step.instrumentId} data-prompt-id={step.promptId}>
      <p className="notice">
        The equation-free version of {labName(step.instrumentId)} is not built yet, so this step
        asks its question here. The laboratory itself shows equations.
      </p>
      <p>
        <strong>{step.question}</strong>
      </p>
      <p className="fine">Open the answer you expect. Nothing is scored.</p>
      {step.choices.map((c) => (
        <details key={c.candidateId} data-candidate-id={c.candidateId}>
          <summary>{c.text}</summary>
          <p>{c.response}</p>
        </details>
      ))}
      <div className="guided-tour-actions">
        <a href={`/lab/${step.instrumentId}/`}>
          Open {labName(step.instrumentId)} in full (this shows equations)
        </a>
      </div>
    </div>
  );
}

function JourneyStage({ step }: { step: Extract<TourStep, { kind: "journey-stage" }> }) {
  return (
    <>
      <p data-move-summary={step.journeyId}>{step.summary}</p>
      {/* No "This summary is a draft: no physics reviewer has checked it yet."
          (D-2026-09-25-no-review-status-banners); the step's reviewState stays in its record. */}
      <div className="guided-tour-actions">
        <a href={step.href}>Follow the longer discovery path</a>
      </div>
    </>
  );
}

export function TimedTour({ tour }: { tour: Tour }) {
  const stops = tour.steps.map((step) => ({
    id: step.id,
    title: step.title,
    href: `#tour-step-${step.id}`,
  }));
  // Timed routes have no numeric guide revision. Bind the place to their ordered stop identities.
  const revision = createHash("sha256")
    .update(JSON.stringify(stops.map((stop) => stop.id)))
    .digest("hex");
  return (
    <article className="guided-tour-page" data-timed-tour={tour.id}>
      <header className="page-intro">
        <p className="eyebrow">
          Guided reading · About {minutesText(tour.totalMinutes)} · No equations
        </p>
        <h1>{tour.title}</h1>
        <p className="lead">{tour.introduction}</p>
        <p className="notice">
          The times are estimates for reading at a steady pace, and you can take as long as you
          like.
        </p>
        <ResumeTour tourId={tour.id} revision={revision} stops={stops} />
      </header>
      <ol className="guided-tour-stops">
        {tour.steps.map((step, i) => (
          <li key={step.id} id={`tour-step-${step.id}`} data-step-kind={step.kind}>
            <section aria-labelledby={`title-${step.id}`}>
              <p className="eyebrow">
                Step {i + 1} of {tour.steps.length} · about {minutesText(step.minutes)}
              </p>
              <h2 id={`title-${step.id}`}>{step.title}</h2>
              <p>{step.purpose}</p>
              {step.kind === "first-encounter" ? (
                <FirstEncounter paper={tour.paper} step={step} />
              ) : null}
              {step.kind === "reading" ? <Reading paper={tour.paper} step={step} /> : null}
              {step.kind === "instrument" ? <Instrument step={step} /> : null}
              {step.kind === "journey-stage" ? <JourneyStage step={step} /> : null}
              <a href={`#tour-step-${step.id}`}>Link to this step</a>
              <MarkTourStop tourId={tour.id} revision={revision} id={step.id} />
            </section>
          </li>
        ))}
      </ol>
      <section id="tour-finish" aria-labelledby="tour-finish-title">
        <h2 id="tour-finish-title">What you can now say</h2>
        <p>{tour.completion}</p>
        <div className="guided-tour-actions">
          <a href={`/papers/${tour.paper}/`}>Read the full paper</a>
          <a href="/tours/">Choose another guided path</a>
        </div>
      </section>
    </article>
  );
}
