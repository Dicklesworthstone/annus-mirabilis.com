/**
 * THE GENERATED CATALOGUE REPLAYS WITHOUT A NODE LOADER (am-2rl9, dispatch 382).
 *
 * `teachingTapeReplay.test.ts` exercises the ME-01 replay runner, but it reaches the records
 * through `loadWireTeachingTapes`, which uses `node:fs` and cannot run where an instrument runs.
 * This proves the same replay through the artifact a browser would get: an imported JSON module and
 * nothing else.
 *
 * The two are not redundant. If the generator ever writes a map that differs from the records, the
 * other file stays green and this one goes red, which is the only way that drift becomes visible.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { strictParse } from "../../content/schemas/strictParse.ts";
import { loadWireTeachingTapes } from "../../content/teachingTapes.ts";
import { ME01_TAPE } from "../me01/tape.ts";
import { validateControlTape } from "../tapes/schema.ts";
import { playWalkthrough } from "./playWalkthrough.ts";
import { replayTape } from "./replay.ts";
import { createSessionReplayRunner, tapeForSettings } from "./sessionTape.ts";
import {
  resolveTeachingTape,
  TEACHING_TAPE_PROBLEMS,
  TEACHING_TAPES,
} from "./teachingTapeCatalogue.ts";
import { teachingStepIndexForCheckpoint } from "./teachingTapeResolver.ts";
import type { TapeV2 } from "./types.ts";

const ROOT = resolve(new URL("../../../", import.meta.url).pathname);
const TAPE_ID = "me-01-opposite-pulses-2026-12-09";
const record = validateControlTape(
  strictParse(
    readFileSync(resolve(ROOT, `content/experiments/tapes/${TAPE_ID}.yaml`), "utf8"),
    "yaml",
  ),
);

describe("the generated teaching-tape catalogue", () => {
  test("carries the walkthroughs, and says which records it could not carry", () => {
    /*
     * Non-vacuity on a measured count. An empty catalogue would satisfy every "resolves to null"
     * assertion below, so the floor is the point.
     *
     * 22 OF 22 RECORDS NOW CONVERT, measured 2026-10-20. It was 12 of 22 on 2026-09-28, and the
     * ten that did not were blocked on a checkpoint digest no author may write: it is a hash over
     * the LABORATORY'S whole accepted parameter set, so it can be recorded by driving the lab and
     * never authored (a1cf2d23a). Their labs had only a draft binding then. Every one now exports
     * a `_TAPE` binding, so the eleven missing digests were recorded, and the floor rises with
     * them.
     */
    expect(TEACHING_TAPES.size).toBeGreaterThanOrEqual(22);
    expect(TEACHING_TAPES.has(TAPE_ID)).toBe(true);
    expect(resolveTeachingTape(TAPE_ID)).toBe(TEACHING_TAPES.get(TAPE_ID) as TapeV2);
    expect(resolveTeachingTape("no-such-walkthrough")).toBeNull();
    /*
     * THE SILENCE IS VISIBLE: a record that cannot be carried names its file and its field.
     *
     * This asserted `TEACHING_TAPE_PROBLEMS.length > 0`, which REQUIRED a record to be
     * unconvertible and so went red the moment the last ten were repaired. The intent was never
     * that a problem exist -- it was that a problem, WHEN one exists, is legible. That property
     * holds at zero and at twenty-two, so it is what is asserted now, and the count is reported
     * rather than pinned.
     */
    console.log(
      `[teaching-tape catalogue] ${TEACHING_TAPES.size} record(s) carried, ${TEACHING_TAPE_PROBLEMS.length} that could not be`,
    );
    for (const p of TEACHING_TAPE_PROBLEMS) {
      expect(p).toContain("content/experiments/tapes/");
      // And it names the field, not only the file, or an author cannot act on it.
      expect(p, `problem names no field: ${p}`).toMatch(/\(tape\.[A-Za-z.]+\)|tape\.[A-Za-z.]+:/);
    }
  });

  test("agrees with the records it was generated from, tape for tape", () => {
    // The drift check. The artifact is a build product and `src/generated/` is gitignored, so it
    // can only go stale by a lane failing to run, and this is what notices when it does.
    const { tapes: fromRecords } = loadWireTeachingTapes(ROOT);
    expect(TEACHING_TAPES.size).toBe(fromRecords.size);
    for (const [id, fromDisk] of fromRecords) {
      expect(TEACHING_TAPES.has(id), `${id} missing from the generated catalogue`).toBe(true);
      expect(JSON.stringify(TEACHING_TAPES.get(id)), `${id} differs`).toBe(
        JSON.stringify(fromDisk),
      );
    }
  });

  test("ME-01 reproduces every current two-pulses checkpoint through the catalogue alone", () => {
    const authored = TEACHING_TAPES.get(TAPE_ID);
    if (!authored) throw new Error("the catalogue does not carry the walkthrough");
    const opening = tapeForSettings(ME01_TAPE, {
      ...ME01_TAPE.defaults,
      ...authored.initialConditions,
    });
    if (!opening) throw new Error("ME-01 refused the walkthrough's opening settings");

    expect(record.checkpoints.map((stop) => stop.actionIndex)).toEqual([0, 1, 2, 3]);
    for (const [i, cp] of record.checkpoints.entries()) {
      const stepIndex = teachingStepIndexForCheckpoint(i);
      const runner = createSessionReplayRunner(
        ME01_TAPE,
        ME01_TAPE.createSession(`me-01-catalogue-${i}`),
      );
      const tape: TapeV2 = {
        ...opening,
        acceptedCheckpoint: {
          acceptedActionIndex: cp.actionIndex,
          acceptedInputRevision: 0,
          digest: cp.digest,
        },
        ...(stepIndex === null ? {} : { teachingTapeRef: { tapeId: TAPE_ID, stepIndex } }),
      };
      // The resolver here is the generated one: no node:fs on this path.
      const outcome = replayTape(tape, { ...runner, resolveTeachingTape });
      expect(outcome.kind, cp.label).toBe("success");
      expect(runner.getAcceptedCheckpoint().digest).toBe(cp.digest);
    }
  });

  test("the archived two-pulses catalogue entry retains its incompatible source identity", () => {
    const archivedId = "the-two-pulses";
    expect(resolveTeachingTape(archivedId)?.modelIdentity.artifactDigest).not.toBe(
      ME01_TAPE.environment.artifactDigest,
    );
    const owner = ME01_TAPE.createSession("me-01-catalogue-archive");
    const before = owner.getSnapshot();
    const result = playWalkthrough(ME01_TAPE, owner, archivedId);
    expect(result.kind).toBe("refused");
    if (result.kind === "refused") expect(result.code).toBe("tape-artifact-mismatch");
    expect(owner.getSnapshot()).toBe(before);
  });
});
