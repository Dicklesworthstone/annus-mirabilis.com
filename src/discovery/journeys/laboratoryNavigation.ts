import { DISCOVERY_PAPERS, type DiscoveryPaper } from "../../content/schemas/discovery.ts";
import type { Stage } from "../../content/schemas/journey.ts";
import { BROWNIAN_STAGES } from "../brownian/stages.ts";
import { LIGHT_QUANTA_STAGES } from "../lightQuanta/stages.ts";
import type { JourneyNavigation } from "../links.ts";
import { MASS_ENERGY_STAGES } from "../massEnergy/stages.ts";
import { NOTE_PAPER_TITLES } from "../notes/manifest.ts";
import { SPECIAL_RELATIVITY_STAGES } from "../relativity/stages.ts";

/** The same authored stages used by the live pages and REAL_JOURNEYS, without laboratory data. */
const STAGES: Readonly<Record<DiscoveryPaper, readonly Stage[]>> = {
  "brownian-motion": BROWNIAN_STAGES,
  "light-quanta": LIGHT_QUANTA_STAGES,
  "special-relativity": SPECIAL_RELATIVITY_STAGES,
  "mass-energy": MASS_ENERGY_STAGES,
};

/** Additional instruments already offered beside each authored stage's primary instrument. */
const ADDITIONAL_LABS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  "brownian-motion": {
    "step-02": ["bm-03", "bm-04"],
    "step-04": ["bm-01", "bm-06"],
  },
  "light-quanta": { "step-04": ["lq-03"], "step-07": ["lq-07", "lq-09"] },
  "special-relativity": { "step-04": ["sr-03"], "step-06": ["sr-06"] },
  "mass-energy": { "step-03": ["sr-10"] },
};

/** This existing world-check section follows the authored argument stages on the live route. */
const WORLD_CHECK_STEPS: Readonly<Record<string, JourneyNavigation["steps"]>> = {
  "special-relativity": [
    {
      id: "step-08",
      anchor: "step-08",
      title: "What had already been measured",
      labs: ["sr-06", "sr-09", "sr-08"],
    },
  ],
};

/** Server projection only: the browser receives addresses and labels, never the physics records. */
export const JOURNEY_LABORATORY_NAVIGATION: readonly JourneyNavigation[] = Object.freeze(
  DISCOVERY_PAPERS.map((paper) =>
    Object.freeze({
      paper,
      title: NOTE_PAPER_TITLES[paper],
      steps: Object.freeze([
        ...STAGES[paper].map((stage) =>
          Object.freeze({
            id: stage.id,
            anchor: stage.id,
            title: stage.title,
            labs: Object.freeze([
              ...(stage.instrument ? [stage.instrument.instrumentId] : []),
              ...(ADDITIONAL_LABS[paper]?.[stage.id] ?? []),
            ]),
          }),
        ),
        ...(WORLD_CHECK_STEPS[paper] ?? []),
      ]),
    }),
  ),
);
