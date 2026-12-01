import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import { playWalkthrough } from "../permalink/playWalkthrough.ts";
import { restoreTape } from "../permalink/sessionTape.ts";
import { WALKTHROUGH_CATALOGUE } from "../permalink/walkthroughCatalogue.ts";
import { createSr02Session } from "./session.ts";
import { SR02_TAPE } from "./tape.ts";

test("the magnet and conductor walkthrough reproduces each voltage and the final observer change", () => {
  const id = "compare-magnet-conductor-2026-12-01";
  const owner = createSr02Session("recorded-magnet");
  const played = playWalkthrough(SR02_TAPE, owner, id);
  assert.equal(played.kind, "played");
  expect(played.isNewRun).toBe(false);
  expect(owner.acceptedParameters().descriptionFrame).toBe("conductor-rest");
  const recording = WALKTHROUGH_CATALOGUE.walkthroughs.find((t) => t.tapeId === id);
  assert.ok(recording);
  expect(recording.checkpoints.map((stop) => stop.actionIndex)).toEqual([0, 1, 2, 3]);
  for (const stop of [...recording.checkpoints].reverse()) {
    assert.ok(stop.tape);
    expect(restoreTape(SR02_TAPE, owner, stop.tape).kind).toBe("restored");
    const outputs = owner.getSnapshot().accepted?.outputs;
    assert.ok(outputs);
    assert.ok(stop.expectedDisplayValues);
    expect(stop.expectedDisplayValues.map((v) => v.outputId)).toEqual([
      "electromotiveForceMagnetFrame",
      "electromotiveForceConductorFrame",
      "lorentzFactor",
    ]);
    for (const expected of stop.expectedDisplayValues) {
      const actual = outputs.find((o) => o.quantityId === expected.outputId);
      assert.ok(actual && actual.status === "value");
      expect(actual.value).toBe(expected.value);
      expect(actual.unit).toBe(expected.unit);
    }
    expect(outputs.find((o) => o.quantityId === "inducedCircuitCurrent")?.status).toBe(
      "not-applicable",
    );
  }
  const before = owner.getSnapshot();
  const archived = playWalkthrough(SR02_TAPE, owner, "magnet-and-conductor");
  assert.equal(archived.kind, "refused");
  expect(archived.code).toBe("tape-artifact-mismatch");
  expect(owner.getSnapshot()).toBe(before);
});
