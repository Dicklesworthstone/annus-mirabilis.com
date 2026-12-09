import { expect, test } from "bun:test";
import { gzipSync } from "node:zlib";
import { loadWireTeachingTapes } from "../../content/teachingTapes.ts";
import { loadWalkthroughCatalogue } from "../../content/walkthroughs.ts";
import generatedTeaching from "../../generated/teaching-tapes.json";
import generatedWalkthroughs from "../../generated/walkthroughs.json";
import {
  compactCatalogueTape,
  type GeneratedCatalogueTape,
  readCatalogueTape,
} from "./catalogueWire.ts";
import { TEACHING_TAPE_PROBLEMS, TEACHING_TAPES } from "./teachingTapeCatalogue.ts";
import { WALKTHROUGH_CATALOGUE } from "./walkthroughCatalogue.ts";

test("the shipped catalogues preserve every authored tape and checkpoint, including archives", () => {
  const teaching = loadWireTeachingTapes();
  expect(TEACHING_TAPES.size).toBe(teaching.tapes.size);
  expect(TEACHING_TAPE_PROBLEMS).toEqual(teaching.problems);
  for (const [id, tape] of teaching.tapes)
    expect(JSON.stringify(TEACHING_TAPES.get(id)), id).toBe(JSON.stringify(tape));

  const source = loadWalkthroughCatalogue();
  const authored = new Map(source.walkthroughs.map((entry) => [entry.tapeId, entry]));
  expect(WALKTHROUGH_CATALOGUE.walkthroughs.map((entry) => entry.tapeId).sort()).toEqual(
    [...authored.keys()].sort(),
  );
  expect(WALKTHROUGH_CATALOGUE.problems).toEqual(source.problems);
  for (const exercise of WALKTHROUGH_CATALOGUE.walkthroughs)
    expect(JSON.stringify(exercise), exercise.tapeId).toBe(
      JSON.stringify(authored.get(exercise.tapeId)),
    );

  const expandedTeaching = {
    tapes: Object.fromEntries(TEACHING_TAPES),
    problems: TEACHING_TAPE_PROBLEMS,
  };
  const pairs = [
    [generatedTeaching, expandedTeaching],
    [generatedWalkthroughs, WALKTHROUGH_CATALOGUE],
  ] as const;
  for (const [generated, expanded] of pairs) {
    const shipped = JSON.stringify(generated);
    expect(shipped).toBe(JSON.stringify(expanded, compactCatalogueTape));
    expect(shipped).toContain('"streamPositionRanges"');
    const original = JSON.stringify(expanded);
    expect(Buffer.byteLength(shipped)).toBeLessThan(Buffer.byteLength(original) / 2);
    expect(gzipSync(shipped).byteLength).toBeLessThan(gzipSync(original).byteLength);
  }
});

test("listing a checkpoint does not expand its streams and reading them twice reuses the result", () => {
  const tape = TEACHING_TAPES.get("bm-05-coin-to-bell-2026-12-09");
  if (!tape) throw new Error("The random-walk recording is missing.");
  const state = tape.acceptedCheckpoint.scientificState;
  expect(state?.streamPositions).toHaveLength(2000);
  // Both forms are readable while a previous generated catalogue is still present.
  expect(readCatalogueTape(tape)).toBe(tape);
  const compact = JSON.parse(JSON.stringify(tape, compactCatalogueTape));
  const ranged = compact.acceptedCheckpoint.scientificState;
  let reads = 0;
  const ranges = ranged.streamPositionRanges;
  Object.defineProperty(ranged, "streamPositionRanges", {
    get() {
      reads++;
      return ranges;
    },
  });
  const loaded = readCatalogueTape(compact as GeneratedCatalogueTape);
  expect(loaded.acceptedCheckpoint.digest).toBe(tape.acceptedCheckpoint.digest);
  expect(reads).toBe(0);
  const restored = loaded.acceptedCheckpoint.scientificState;
  expect(reads).toBe(1);
  expect(restored).toEqual(state);
  expect(loaded.acceptedCheckpoint.scientificState).toBe(restored);
  expect(reads).toBe(1);
});
