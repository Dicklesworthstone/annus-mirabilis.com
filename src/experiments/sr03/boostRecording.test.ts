import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createWalkthroughWorkerChannel } from "../../../scripts/lib/walkthroughWorkerChannel.ts";
import { loadWalkthroughCatalogue } from "../../content/walkthroughs.ts";
import example from "../../generated/sr03-example.json";
import { createSr03Host } from "../../workers/host/sr03Host.ts";
import { restoreWorkerTape } from "../permalink/workerSessionTape.ts";
import type { PreparedSr03Example } from "./session.ts";
import { createSr03TapeBinding } from "./tape.ts";

const original = "the-boost-to-0.6c";
const current = "sr-03-boost-and-rod-2026-12-09";
const { walkthroughs } = loadWalkthroughCatalogue();

function laboratory() {
  const binding = createSr03TapeBinding(example as PreparedSr03Example, () =>
    createWalkthroughWorkerChannel((send) => createSr03Host(send, example.sourceDigest)),
  );
  return { binding, owner: binding.createSession("boost-walkthrough") };
}

test("the boost measures the moving rod and its proper length with the published worker", async () => {
  const entry = walkthroughs.find((item) => item.tapeId === current);
  assert(entry);
  expect(entry.checkpoints.map((stop) => stop.actionIndex)).toEqual([0, 2, 3]);
  const { binding, owner } = laboratory();
  try {
    for (const stop of [...entry.checkpoints].reverse()) {
      assert(stop.tape);
      expect(stop.tape.acceptedCheckpoint.digest).toMatch(/^host:sha256:[a-f0-9]{64}$/);
      expect(await restoreWorkerTape(binding, owner, stop.tape)).toEqual({ kind: "restored" });
      const accepted = owner.getSnapshot().accepted;
      assert(accepted?.final);
      assert(stop.expectedDisplayValues && stop.expectedDisplayValues.length >= 3);
      for (const reading of stop.expectedDisplayValues) {
        const row = accepted.outputs.find((r) => r.quantityId === reading.outputId);
        assert(row?.status === "value", reading.outputId);
        expect(row.value).toBe(reading.value);
        expect(row.unit).toBe(reading.unit);
      }
      expect(stop.tape.predictions?.[0]?.promptId).toBe(
        stop.actionIndex === 0 ? undefined : "sr-03-predict-endpoint-pair",
      );
    }
  } finally {
    owner.disconnect();
  }
});

test("a different route to the same rod result cannot claim the recorded scientific sequence", async () => {
  const tape = walkthroughs.find((item) => item.tapeId === current)?.checkpoints.at(-1)?.tape;
  assert(tape);
  const first = tape.events[0];
  assert(first);
  const { binding, owner } = laboratory();
  try {
    const before = owner.getSnapshot().accepted;
    const altered = {
      ...tape,
      initialConditions: { ...tape.initialConditions, endpointPairId: "causal-lightlike" },
      events: [{ ...first, previousValue: "causal-lightlike" }, ...tape.events.slice(1)],
    };
    expect((await restoreWorkerTape(binding, owner, altered)).kind).toBe("not-restored");
    expect(owner.getSnapshot().accepted).toBe(before);
    const archive = readFileSync(
      new URL(`../../../content/experiments/tapes/${original}.yaml`, import.meta.url),
    );
    expect(createHash("sha256").update(archive).digest("hex")).toBe(
      "be52a4407f48374a29ae1b93e79f7d502c30fc2771f84870871c3448fb4bcbd5",
    );
    const historical = walkthroughs.find((item) => item.tapeId === original)?.checkpoints[0]?.tape;
    assert(historical);
    expect((await restoreWorkerTape(binding, owner, historical)).kind).toBe("not-restored");
    expect(owner.getSnapshot().accepted).toBe(before);
  } finally {
    owner.disconnect();
  }
});
