import { afterEach, beforeAll, expect, test } from "bun:test";
import assert from "node:assert/strict";
import type { LabReference } from "../../reader/stack/stackStore.ts";
import {
  type Bm05ReplayFixture,
  bm05Laboratory,
  bm05ReplayFixture,
} from "../../testing/bm05ReplayHarness.ts";
import { verifyBm05ScientificCheckpoint } from "../bm05/tapeCheckpoint.ts";
import { applyWorkerSettings, restoreWorkerTape } from "../permalink/workerSessionTape.ts";
import { MAX_READER_CHECKPOINT_BYTES } from "./checkpointLimits.ts";
import { checkpointJson } from "./instanceCheckpoint.ts";
import {
  type CompactWorkerReaderCheckpointArchive,
  createWorkerReaderCheckpointBinding,
  type WorkerReaderCheckpointArchive,
  workerReaderCheckpointDigest,
  workerReaderTapeJson,
} from "./workerReaderCheckpoint.ts";

let fixture: Bm05ReplayFixture;
const active: ReturnType<typeof bm05Laboratory>[] = [];
const placement = '["/papers/brownian-motion/","instrument-view","bm-05","s4-p1"]';
const identity = () => ({
  experimentId: "bm-05",
  instanceId: "compact-walk-reader",
  sourceDigest: fixture.sourceDigest,
});

beforeAll(async () => {
  fixture = await bm05ReplayFixture();
}, 30_000);
afterEach(() => {
  for (const lab of active) lab.session.disconnect();
  active.length = 0;
});

function laboratory() {
  const lab = bm05Laboratory(fixture);
  active.push(lab);
  return { ...lab, reader: createWorkerReaderCheckpointBinding(lab.binding) };
}

async function recorded(walkers = 5000) {
  const lab = laboratory();
  const outcome = await applyWorkerSettings(lab.session, {
    ...fixture.example.parameters,
    seed: "18446744073709551615",
    walkers,
    bias: -0,
  });
  assert(outcome.kind === "restored", JSON.stringify(outcome));
  const accepted = lab.session.getSnapshot().accepted;
  assert(accepted);
  const saved = await lab.reader.capture(lab.session, identity(), placement);
  assert(saved, "A complete walk with thousands of logical streams must remain recoverable.");
  const reference: LabReference = {
    experimentId: "bm-05",
    instanceId: accepted.instanceId,
    runId: accepted.runId,
    modelIdentity: fixture.sourceDigest,
    ...saved,
  };
  const archive = JSON.parse(reference.compactTape) as CompactWorkerReaderCheckpointArchive;
  return { lab, accepted, reference, archive };
}

test("a complete large walk is archived losslessly within the unchanged reader budget", async () => {
  const original = await recorded();
  expect(original.archive.workerReaderCheckpointVersion).toBe(2);
  expect(new TextEncoder().encode(original.reference.compactTape).byteLength).toBeLessThan(
    MAX_READER_CHECKPOINT_BYTES,
  );
  const inspected = original.lab.reader.inspect(original.reference, identity(), placement);
  assert(inspected.kind === "checkpoint", JSON.stringify(inspected));
  const state = inspected.tape.acceptedCheckpoint.scientificState;
  assert(state);
  expect(state.streamPositions.length).toBe(5000);
  expect(state.streamPositions.at(-1)?.tile).toBe("4999");
  expect(state.seed).toBe("18446744073709551615");
  expect(Object.is(inspected.tape.initialConditions.bias, -0)).toBe(true);
  expect(original.archive.tape).toContain("streamPositionRanges");
  expect(workerReaderTapeJson(inspected.tape)).toBe(original.archive.tape);
  expect(original.lab.channels).toHaveLength(1);

  const receiving = laboratory();
  const result = await restoreWorkerTape(receiving.binding, receiving.session, inspected.tape);
  expect(result).toEqual({ kind: "restored" });
  const publication = receiving.session.acceptedPublication?.();
  assert(publication);
  expect(
    await verifyBm05ScientificCheckpoint(inspected.tape, publication, fixture.sourceDigest),
  ).toBeNull();
  expect(receiving.session.getSnapshot().accepted?.runId).not.toBe(original.accepted.runId);
});

test("existing version-one reader records still restore their complete stochastic tape", async () => {
  const original = await recorded(4);
  const inspected = original.lab.reader.inspect(original.reference, identity(), placement);
  assert(inspected.kind === "checkpoint");
  const legacy: WorkerReaderCheckpointArchive = {
    ...original.archive,
    workerReaderCheckpointVersion: 1,
    tape: inspected.tape,
  };
  const reference = {
    ...original.reference,
    compactTape: checkpointJson(legacy, MAX_READER_CHECKPOINT_BYTES),
    checkpointDigest: workerReaderCheckpointDigest(legacy),
  };
  expect(original.lab.reader.inspect(reference, identity(), placement)).toEqual(inspected);
});

test("oversized ranges, hidden fields and private predictions cannot enter a compact reader archive", async () => {
  const original = await recorded();
  const payload = JSON.parse(original.archive.tape);
  const state = payload.acceptedCheckpoint.scientificState;
  const mutations = [
    { ...payload, unknown: "discarded-by-schema" },
    { ...payload, predictions: [] },
    { ...payload, acceptedCheckpoint: { ...payload.acceptedCheckpoint, hidden: true } },
    {
      ...payload,
      acceptedCheckpoint: {
        ...payload.acceptedCheckpoint,
        scientificState: {
          ...state,
          streamPositionRanges: [{ ...state.streamPositionRanges[0], count: 30001 }],
        },
      },
    },
    {
      ...payload,
      acceptedCheckpoint: {
        ...payload.acceptedCheckpoint,
        scientificState: {
          ...state,
          streamPositionRanges: [
            { ...state.streamPositionRanges[0], firstTile: "18446744073709551615", count: 2 },
          ],
        },
      },
    },
  ];
  const receiving = laboratory();
  for (const tape of mutations) {
    const archive = { ...original.archive, tape: checkpointJson(tape) };
    const reference = {
      ...original.reference,
      compactTape: checkpointJson(archive, MAX_READER_CHECKPOINT_BYTES),
      checkpointDigest: workerReaderCheckpointDigest(archive),
    };
    expect(receiving.reader.inspect(reference, identity(), placement).kind).toBe("not-restored");
  }
  expect(receiving.channels).toHaveLength(0);
});

test("a forged scientific result with a valid compact-envelope checksum preserves the current owner", async () => {
  const original = await recorded();
  const inspected = original.lab.reader.inspect(original.reference, identity(), placement);
  assert(inspected.kind === "checkpoint");
  const tape = {
    ...inspected.tape,
    acceptedCheckpoint: {
      ...inspected.tape.acceptedCheckpoint,
      digest: `host:sha256:${"0".repeat(64)}`,
    },
  };
  const archive = { ...original.archive, tape: workerReaderTapeJson(tape) };
  const reference = {
    ...original.reference,
    compactTape: checkpointJson(archive, MAX_READER_CHECKPOINT_BYTES),
    checkpointDigest: workerReaderCheckpointDigest(archive),
  };
  const receiving = laboratory();
  const before = receiving.session.getSnapshot();
  const accepted = receiving.reader.inspect(reference, identity(), placement);
  assert(accepted.kind === "checkpoint");
  const outcome = await restoreWorkerTape(receiving.binding, receiving.session, accepted.tape);
  expect(outcome.kind).toBe("not-restored");
  expect(receiving.session.getSnapshot()).toBe(before);
  expect(receiving.channels).toHaveLength(1);
  expect(receiving.channels[0]?.disposed).toBe(true);
});
