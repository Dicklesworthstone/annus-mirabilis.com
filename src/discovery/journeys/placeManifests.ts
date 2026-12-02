import { DISCOVERY_PAPERS } from "../../content/schemas/discovery.ts";
import type { JourneyPlaceManifest } from "../journeyPlace.ts";
import { NOTE_PAPER_TITLES } from "../notes/manifest.ts";
import { REAL_JOURNEYS } from "./realJourneys.ts";

/** Server projection of the actual four guides; the browser receives no physics or private notes. */
export const JOURNEY_PLACE_MANIFESTS: readonly JourneyPlaceManifest[] = Object.freeze(
  DISCOVERY_PAPERS.flatMap((paper) => {
    const journey = REAL_JOURNEYS.find((item) => item.paper === paper);
    return journey
      ? [
          Object.freeze({
            paper,
            revision: String(journey.revision),
            title: NOTE_PAPER_TITLES[paper],
            stages: Object.freeze(
              journey.stages.map(({ id, title, question }) =>
                Object.freeze({ id, title, question }),
              ),
            ),
          }),
        ]
      : [];
  }),
);
