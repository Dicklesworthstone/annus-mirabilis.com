import { DISCOVERY_PAPERS, type DiscoveryPaper } from "../../content/schemas/discovery.ts";
import type { SourceJump } from "../../content/schemas/journey.ts";
import { SOURCE_JUMPS as BROWNIAN_SOURCE_JUMPS } from "../brownian/journeyII.ts";
import { SOURCE_JUMPS as LIGHT_QUANTA_SOURCE_JUMPS } from "../lightQuanta/journeyI.ts";
import { SOURCE_JUMPS as MASS_ENERGY_SOURCE_JUMPS } from "../massEnergy/journeyIV.ts";
import { NOTE_PAPER_TITLES } from "../notes/manifest.ts";
import { SOURCE_JUMPS as RELATIVITY_SOURCE_JUMPS } from "../relativity/journeyIII.ts";
import type { JourneySourceNavigation } from "../sourceHandoff.ts";

/** These are the actual primary owners of the four rendered WorldCheck compositions. */
const WORLD_CHECK_OWNERS: Readonly<
  Record<DiscoveryPaper, Readonly<{ laboratory: string; step: string }>>
> = {
  "brownian-motion": { laboratory: "bm-01", step: "step-06" },
  "light-quanta": { laboratory: "lq-08", step: "step-08" },
  "special-relativity": { laboratory: "sr-05", step: "step-08" },
  "mass-energy": { laboratory: "me-03", step: "step-06" },
};

const JUMPS: Readonly<Record<DiscoveryPaper, readonly SourceJump[]>> = {
  "brownian-motion": BROWNIAN_SOURCE_JUMPS,
  "light-quanta": LIGHT_QUANTA_SOURCE_JUMPS,
  "special-relativity": RELATIVITY_SOURCE_JUMPS,
  "mass-energy": MASS_ENERGY_SOURCE_JUMPS,
};

/** Server projection: clients receive addresses and labels, not the authored physics records. */
export const JOURNEY_SOURCE_NAVIGATION: readonly JourneySourceNavigation[] = Object.freeze(
  DISCOVERY_PAPERS.map((paper) =>
    Object.freeze({
      paper,
      title: NOTE_PAPER_TITLES[paper],
      ...WORLD_CHECK_OWNERS[paper],
      jumps: Object.freeze(
        JUMPS[paper].map((jump) =>
          Object.freeze({
            id: jump.id,
            path: jump.section
              ? `/papers/${jump.paperId}/${jump.section}/`
              : `/papers/${jump.paperId}/`,
            anchor: jump.targetAnchor,
            label: jump.label,
          }),
        ),
      ),
    }),
  ),
);
