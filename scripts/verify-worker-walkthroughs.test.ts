import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import { loadWalkthroughCatalogue } from "../src/content/walkthroughs.ts";
import type { PreparedSr03Example } from "../src/experiments/sr03/session.ts";
import { createSr03TapeBinding } from "../src/experiments/sr03/tape.ts";
import example from "../src/generated/sr03-example.json";
import { createSr03Host } from "../src/workers/host/sr03Host.ts";
import { createWalkthroughWorkerChannel } from "./lib/walkthroughWorkerChannel.ts";
import { reproduceWorkerWalkthrough } from "./verify-worker-walkthroughs.ts";

test("worker catalogue credit requires both the scientific checkpoint and its printed measurements", async () => {
  const record = loadWalkthroughCatalogue().walkthroughs.find(
    (entry) => entry.tapeId === "sr-03-boost-and-rod-2026-12-09",
  );
  assert(record);
  const stop = record.checkpoints[0];
  assert(stop?.tape);
  const reading = stop.expectedDisplayValues?.[0];
  assert(reading);
  const binding = createSr03TapeBinding(example as PreparedSr03Example, () =>
    createWalkthroughWorkerChannel((send) => createSr03Host(send, example.sourceDigest)),
  );

  expect(await reproduceWorkerWalkthrough(binding, { ...record, checkpoints: [stop] })).toBe(true);
  for (const altered of [
    { ...reading, value: reading.value + 1 },
    { ...reading, unit: "wrong-unit" },
    { ...reading, constantSetId: "wrong-constants" },
    { ...reading, outputId: "different-output" },
  ]) {
    expect(
      await reproduceWorkerWalkthrough(binding, {
        ...record,
        checkpoints: [{ ...stop, expectedDisplayValues: [altered] }],
      }),
    ).toBe(false);
  }
  for (const digest of ["host:sha256:" + "1".repeat(64), "host:fnv1a32:12345678"]) {
    expect(
      await reproduceWorkerWalkthrough(binding, {
        ...record,
        checkpoints: [
          {
            ...stop,
            tape: {
              ...stop.tape,
              acceptedCheckpoint: { ...stop.tape.acceptedCheckpoint, digest },
            },
          },
        ],
      }),
    ).toBe(false);
  }
  expect(await reproduceWorkerWalkthrough(binding, { ...record, checkpoints: [] })).toBe(false);
});
