import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import type { LabReference } from "../../reader/stack/stackStore.ts";
import { bm06ReplayFixture, bm06ReplayLaboratory } from "../../testing/bm06ReplayHarness.ts";
import { TestLogger } from "../../testing/log/logger.ts";
import { BM06_DEFAULTS, type Bm06Parameters } from "../bm06/definition.ts";
import type { PreparedBm06Example } from "../bm06/session.ts";
import { createBm06TapeBinding } from "../bm06/tape.ts";
import { bm06CheckpointDigest, verifyBm06ScientificCheckpoint } from "../bm06/tapeCheckpoint.ts";
import {
  applyWorkerSettings,
  restoreWorkerTape,
  type WorkerTapeSession,
} from "../permalink/workerSessionTape.ts";
import { encodeResult } from "../results/codec.ts";
import { MAX_READER_CHECKPOINT_BYTES } from "./checkpointLimits.ts";
import { checkpointJson } from "./instanceCheckpoint.ts";
import {
  createWorkerReaderCheckpointBinding,
  type WorkerReaderCheckpointArchive,
  workerReaderCheckpointDigest,
} from "./workerReaderCheckpoint.ts";

let example: PreparedBm06Example;
let sequence = 0;
const placement = '["/papers/brownian-motion/","instrument-view","bm-06","s4-p3","try-a"]';
const active = new Set<WorkerTapeSession>();
const logger = new TestLogger("worker-reader-scientific-checkpoint");
const identity = () => ({
  experimentId: "bm-06",
  instanceId: "instrument-view:bm-06",
  sourceDigest: example.sourceDigest,
});

beforeAll(async () => {
  example = await bm06ReplayFixture();
}, 30_000);
afterEach(() => {
  for (const session of active) session.disconnect();
  active.clear();
});
afterAll(() => logger.flush());

function laboratory(options: Parameters<typeof bm06ReplayLaboratory>[1] = {}) {
  const lab = bm06ReplayLaboratory(example, options);
  const tape = createBm06TapeBinding(example, lab.workerFactory, lab.resources);
  const binding = createWorkerReaderCheckpointBinding(tape);
  const create = () => {
    const session = tape.createSession(`reader-bm06-test-${++sequence}`);
    active.add(session);
    return session;
  };
  return { ...lab, tape, binding, create };
}

async function recorded(parameters: Partial<Bm06Parameters> = {}) {
  const lab = laboratory();
  const session = lab.create();
  const applied = await applyWorkerSettings(session, { ...BM06_DEFAULTS, t: 2, ...parameters });
  assert(applied.kind === "restored", JSON.stringify(applied));
  const accepted = session.getSnapshot().accepted;
  assert(accepted);
  const saved = await lab.binding.capture(session, identity(), placement);
  assert(saved, "A real accepted probability result must be archivable.");
  const reference: LabReference = {
    experimentId: "bm-06",
    instanceId: accepted.instanceId,
    runId: accepted.runId,
    modelIdentity: example.sourceDigest,
    ...saved,
  };
  return { lab, session, accepted, reference };
}

function altered(
  reference: LabReference,
  change: (archive: WorkerReaderCheckpointArchive) => unknown,
): LabReference {
  const archive = change(JSON.parse(reference.compactTape) as WorkerReaderCheckpointArchive);
  return {
    ...reference,
    compactTape: checkpointJson(archive, MAX_READER_CHECKPOINT_BYTES),
    checkpointDigest: workerReaderCheckpointDigest(archive as WorkerReaderCheckpointArchive),
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("explicit probability recovery from the reader's scientific archive", () => {
  test("the prepared worked example cannot create a scientific archive or start a worker", async () => {
    const lab = laboratory();
    const session = lab.create();
    const before = session.getSnapshot();
    expect(before.accepted).not.toBeNull();
    expect(session.acceptedPublication?.()).toBeNull();
    expect(await lab.binding.capture(session, identity(), placement)).toBeNull();
    expect(lab.channels).toHaveLength(0);
    expect(session.getSnapshot()).toBe(before);
  });

  test("capture and inspection preserve the complete owner digest without executing another worker", async () => {
    const { lab, session, accepted, reference } = await recorded();
    const archive = JSON.parse(reference.compactTape) as WorkerReaderCheckpointArchive;
    const publication = session.acceptedPublication?.();
    assert(publication);
    const digest = await bm06CheckpointDigest(publication, example.sourceDigest, 0);
    assert(digest.kind === "digest");
    expect(archive.workerReaderCheckpointVersion).toBe(1);
    expect(archive.placementKey).toBe(placement);
    expect(archive.sourceDigest).toBe(example.sourceDigest);
    expect(archive.instanceId).toBe(accepted.instanceId);
    expect(archive.runId).toBe(accepted.runId);
    expect(archive.tape.acceptedCheckpoint.digest).toBe(digest.digest);
    expect(digest.digest).toMatch(/^host:sha256:[a-f0-9]{64}$/);
    expect(archive.tape.events).toEqual([]);
    expect(archive.tape.acceptedCheckpoint.acceptedActionIndex).toBe(0);
    expect(reference.compactTape).not.toContain("outputs");
    expect(reference.compactTape).not.toContain("privateNotes");
    expect(reference.compactTape).not.toContain("predictions");
    expect(new TextEncoder().encode(reference.compactTape).byteLength).toBeLessThan(
      MAX_READER_CHECKPOINT_BYTES,
    );
    expect(lab.binding.inspect(reference, identity(), placement).kind).toBe("checkpoint");
    expect(lab.channels).toHaveLength(1);
    expect(lab.requests()).toBe(1);
    expect(session.getSnapshot().accepted).toBe(accepted);
  });

  test("explicit guarded replay reproduces every scientific output in a fresh local run", async () => {
    const original = await recorded({ lower: -2e-6, upper: 3e-6, t: 3 });
    const publication = original.session.acceptedPublication?.();
    assert(publication);
    original.session.disconnect();
    const lab = laboratory();
    const session = lab.create();
    const before = session.getSnapshot();
    const inspected = lab.binding.inspect(
      JSON.parse(JSON.stringify(original.reference)),
      identity(),
      placement,
    );
    assert(inspected.kind === "checkpoint", JSON.stringify(inspected));
    expect(lab.channels).toHaveLength(0);
    expect(session.getSnapshot()).toBe(before);
    const restored = await restoreWorkerTape(lab.tape, session, inspected.tape);
    expect(restored).toEqual({ kind: "restored" });
    const accepted = session.getSnapshot().accepted;
    const reproduced = session.acceptedPublication?.();
    assert(accepted && reproduced);
    expect(accepted.parameters).toEqual(original.accepted.parameters);
    expect(accepted.instanceId).not.toBe(original.accepted.instanceId);
    expect(accepted.runId).not.toBe(original.accepted.runId);
    expect(reproduced.outputs.map(encodeResult)).toEqual(publication.outputs.map(encodeResult));
    expect(
      await verifyBm06ScientificCheckpoint(inspected.tape, reproduced, example.sourceDigest),
    ).toBeNull();
    expect(lab.channels.map((channel) => channel.requests)).toEqual([1, 1]);
    expect(lab.channels[0]?.disposed).toBe(true);
    expect(lab.channels[1]?.disposed).toBe(false);
    logger.log({
      testId: "reader-probability-explicit-scientific-recovery",
      beadId: "am-read-return-stack-oxa",
      instrumentId: "bm-06",
      instanceId: accepted.instanceId,
      runId: accepted.runId,
      snapshotVersion: accepted.snapshotVersion,
      outcome: "passed",
      message:
        "Reader inspection starts no worker; explicit replay verifies complete probability outputs in private and visible owners while retaining fresh local run identity.",
    });
  });

  test("source, placement, model, deterministic state and envelope tampering fail without a worker", async () => {
    const { reference } = await recorded();
    const lab = laboratory();
    const damaged: LabReference[] = [
      { ...reference, compactTape: "not-json" },
      { ...reference, compactTape: "x".repeat(MAX_READER_CHECKPOINT_BYTES + 1) },
      { ...reference, checkpointDigest: "host:0000000000000000" },
      { ...reference, instanceId: "different-instance" },
      { ...reference, runId: "different-run" },
      { ...reference, experimentId: "bm-01" },
      { ...reference, modelIdentity: `source:sha256:${"0".repeat(64)}` },
    ];
    const mutations: ((archive: WorkerReaderCheckpointArchive) => unknown)[] = [
      (archive) => ({ ...archive, workerReaderCheckpointVersion: 2 }),
      (archive) => ({ ...archive, placementKey: "other-placement" }),
      (archive) => ({ ...archive, sourceDigest: `source:sha256:${"0".repeat(64)}` }),
      (archive) => ({ ...archive, privateNotes: "Unrelated reader notes" }),
      (archive) => ({ ...archive, tape: { ...archive.tape, mode: "bm-06:other" } }),
      (archive) => ({ ...archive, tape: { ...archive.tape, seed: "1" } }),
      (archive) => ({ ...archive, tape: { ...archive.tape, streamVersion: "random" } }),
      (archive) => ({ ...archive, tape: { ...archive.tape, allocationId: "other" } }),
      (archive) => ({ ...archive, tape: { ...archive.tape, constantSetId: "other" } }),
      (archive) => ({ ...archive, tape: { ...archive.tape, predictions: [] } }),
      (archive) => ({ ...archive, tape: { ...archive.tape, privateNotes: "Private" } }),
      (archive) => ({
        ...archive,
        tape: {
          ...archive.tape,
          modelIdentity: { ...archive.tape.modelIdentity, modelVersion: 2 },
        },
      }),
      (archive) => ({
        ...archive,
        tape: {
          ...archive.tape,
          modelIdentity: {
            ...archive.tape.modelIdentity,
            artifactDigest: `host:sha256:${"0".repeat(64)}`,
          },
        },
      }),
      (archive) => ({
        ...archive,
        tape: {
          ...archive.tape,
          acceptedCheckpoint: { ...archive.tape.acceptedCheckpoint, acceptedActionIndex: 1 },
        },
      }),
      (archive) => {
        const { n: _n, ...incomplete } = archive.tape.initialConditions;
        return { ...archive, tape: { ...archive.tape, initialConditions: incomplete } };
      },
      (archive) => ({
        ...archive,
        tape: {
          ...archive.tape,
          initialConditions: { ...archive.tape.initialConditions, n: -1 },
        },
      }),
    ];
    for (const change of mutations) damaged.push(altered(reference, change));
    for (const candidate of damaged)
      expect(lab.binding.inspect(candidate, identity(), placement).kind).toBe("not-restored");
    expect(lab.binding.inspect(reference, identity(), `${placement}-other`).kind).toBe(
      "not-restored",
    );
    expect(
      lab.binding.inspect(
        reference,
        { ...identity(), sourceDigest: `source:sha256:${"0".repeat(64)}` },
        placement,
      ).kind,
    ).toBe("not-restored");
    expect(lab.channels).toHaveLength(0);
  });

  test("a recomputed envelope checksum cannot make a fabricated scientific digest replace live results", async () => {
    const { reference } = await recorded();
    const forged = altered(reference, (archive) => ({
      ...archive,
      tape: {
        ...archive.tape,
        acceptedCheckpoint: {
          ...archive.tape.acceptedCheckpoint,
          digest: `host:sha256:${"0".repeat(64)}`,
        },
      },
    }));
    const lab = laboratory();
    const session = lab.create();
    const before = session.getSnapshot();
    const inspected = lab.binding.inspect(forged, identity(), placement);
    assert(inspected.kind === "checkpoint", JSON.stringify(inspected));
    expect(lab.channels).toHaveLength(0);
    const restored = await restoreWorkerTape(lab.tape, session, inspected.tape);
    expect(restored.kind).toBe("not-restored");
    expect(session.getSnapshot()).toBe(before);
    expect(lab.channels).toHaveLength(1);
    expect(lab.channels[0]?.disposed).toBe(true);
  });

  test("a 2049-cell grid archives without numeric arrays and verifies its entire untruncated field", async () => {
    const original = await recorded({ gridEnabled: true, n: 2049, t: 1, steps: 250 });
    const archive = JSON.parse(original.reference.compactTape) as WorkerReaderCheckpointArchive;
    const publication = original.session.acceptedPublication?.();
    assert(publication);
    const field = publication.outputs.find((output) => output.quantityId === "gridDensity");
    assert(field?.status === "value" && field.value instanceof Float64Array);
    expect(field.value.length).toBe(2049);
    expect(archive.tape.initialConditions.n).toBe(2049);
    expect(archive.tape.acceptedCheckpoint.scientificState).toBeUndefined();
    expect(original.reference.compactTape).not.toContain("gridDensity");
    expect(original.reference.compactTape).not.toContain("cellMasses");
    expect(original.reference.compactTape).not.toContain("Float64Array");
    expect(new TextEncoder().encode(original.reference.compactTape).byteLength).toBeLessThan(
      MAX_READER_CHECKPOINT_BYTES,
    );
    const alteredPublication = structuredClone(publication);
    const alteredField = alteredPublication.outputs.find(
      (output) => output.quantityId === "gridDensity",
    );
    assert(alteredField?.status === "value" && alteredField.value instanceof Float64Array);
    alteredField.value[2048] = (alteredField.value[2048] ?? 0) + 1;
    expect(
      await verifyBm06ScientificCheckpoint(archive.tape, alteredPublication, example.sourceDigest),
    ).not.toBeNull();
    const lab = laboratory();
    const session = lab.create();
    const inspected = lab.binding.inspect(original.reference, identity(), placement);
    assert(inspected.kind === "checkpoint", JSON.stringify(inspected));
    expect(await restoreWorkerTape(lab.tape, session, inspected.tape)).toEqual({
      kind: "restored",
    });
    const reproduced = session.acceptedPublication?.();
    assert(reproduced);
    expect(
      await verifyBm06ScientificCheckpoint(archive.tape, reproduced, example.sourceDigest),
    ).toBeNull();
    const restoredField = reproduced.outputs.find((output) => output.quantityId === "gridDensity");
    assert(restoredField?.status === "value" && restoredField.value instanceof Float64Array);
    expect(restoredField.value.length).toBe(2049);
    expect(restoredField.value).toEqual(field.value);
  });

  test("a late archive capture cannot save an accepted result that the reader has superseded", async () => {
    const { lab, session, accepted } = await recorded();
    const capturing = deferred();
    const deliver = deferred();
    const delayed = createWorkerReaderCheckpointBinding({
      ...lab.tape,
      async capture(owner, snapshot) {
        assert(lab.tape.capture);
        const result = await lab.tape.capture(owner, snapshot);
        capturing.resolve();
        await deliver.promise;
        return result;
      },
    });
    const saving = delayed.capture(session, identity(), placement);
    await capturing.promise;
    expect(await applyWorkerSettings(session, { ...session.acceptedParameters(), t: 4 })).toEqual({
      kind: "restored",
    });
    const newer = session.getSnapshot().accepted;
    assert(newer);
    expect(newer).not.toBe(accepted);
    deliver.resolve();
    expect(await saving).toBeNull();
    expect(session.getSnapshot().accepted).toBe(newer);
    expect(await lab.binding.capture(session, identity(), placement)).not.toBeNull();
  });

  test("a newer visible calculation made during private replay survives the delayed verification", async () => {
    const original = await recorded();
    const lab = laboratory({ hold: (index) => index === 0 });
    const session = lab.create();
    const inspected = lab.binding.inspect(original.reference, identity(), placement);
    assert(inspected.kind === "checkpoint", JSON.stringify(inspected));
    const recovering = restoreWorkerTape(lab.tape, session, inspected.tape);
    await lab.firstResult;
    const applied = await applyWorkerSettings(session, { ...BM06_DEFAULTS, t: 5 });
    assert(applied.kind === "restored", JSON.stringify(applied));
    const newer = session.getSnapshot().accepted;
    assert(newer);
    lab.channels[0]?.release();
    const recovered = await recovering;
    expect(recovered.kind).toBe("not-restored");
    expect(session.getSnapshot().accepted).toBe(newer);
    expect(newer.parameters.t).toBe(5);
    expect(lab.channels.map((channel) => channel.requests)).toEqual([1, 1]);
    expect(lab.channels[0]?.disposed).toBe(true);
  });
});
