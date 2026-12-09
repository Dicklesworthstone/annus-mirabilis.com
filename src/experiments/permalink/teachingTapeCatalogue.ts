/**
 * THE AUTHORED WALKTHROUGHS WHERE AN INSTRUMENT RUNS (am-2rl9, dispatch 382).
 *
 * `loadWireTeachingTapes` reads the YAML records with `node:fs`, which is right for a server
 * component and impossible in a browser. This is the same map as a build product, imported the way
 * every other laboratory result already reaches a page, so `resolveTeachingTape` works on both
 * sides of that line with one implementation behind it.
 *
 * `src/generated/teaching-tapes.json` is written by `scripts/generate-tape-links.ts`, which
 * `prepare:lab` runs, beside `tape-links.json` and from the same source. It is NEVER hand-edited
 * and never committed: `src/generated/` is in `.gitignore` ("regenerated before dev/build/test"),
 * so the artifact cannot drift from the records by anyone's hand, only by a lane failing to run.
 *
 * Scientific checkpoints use the same lossless stream ranges as share links. Only a reader
 * accessing a ranged checkpoint materializes its individual stream positions.
 */

import generated from "../../generated/teaching-tapes.json";
import { type GeneratedCatalogueTape, readCatalogueTape } from "./catalogueWire.ts";
import { createTeachingTapeResolver, type TeachingTapeResolver } from "./teachingTapeResolver.ts";
import type { TapeV2 } from "./types.ts";

const payload = generated as unknown as {
  tapes: Record<string, GeneratedCatalogueTape>;
  problems: readonly string[];
};

/** Every authored walkthrough that can be carried in a link, by tape id. */
export const TEACHING_TAPES: ReadonlyMap<string, TapeV2> = new Map(
  Object.entries(payload.tapes).map(([id, tape]) => [id, readCatalogueTape(tape)]),
);

/** The records that could not be carried, each naming its file and the field that stopped it. */
export const TEACHING_TAPE_PROBLEMS: readonly string[] = payload.problems;

/**
 * The `ReplayRunner.resolveTeachingTape` hook over the generated catalogue. Give it to a runner and
 * a permalink tape carrying a `teachingTapeRef` replays the authored walkthrough instead of its own
 * recorded events.
 */
export const resolveTeachingTape: TeachingTapeResolver = createTeachingTapeResolver(TEACHING_TAPES);
