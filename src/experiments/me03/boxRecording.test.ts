import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import { playWalkthrough } from "../permalink/playWalkthrough.ts";
import { restoreTape } from "../permalink/sessionTape.ts";
import { WALKTHROUGH_CATALOGUE } from "../permalink/walkthroughCatalogue.ts";
import { createMe03Session } from "./session.ts";
import { ME03_TAPE } from "./tape.ts";

test("the 1906 box walkthrough keeps the recoil fixed while the inertia assignment changes", () => {
  const tapeId = "me-03-recoiling-box-2026-12-09";
  const entry = WALKTHROUGH_CATALOGUE.walkthroughs.find((item) => item.tapeId === tapeId);
  assert(entry);
  expect(entry.checkpoints.map((stop) => stop.actionIndex)).toEqual([0, 1, 2]);
  const owner = createMe03Session("recorded-box");
  const played = playWalkthrough(ME03_TAPE, owner, tapeId);
  assert(played.kind === "played");
  expect(played.steps).toBe(2);
  expect(played.isNewRun).toBe(false);

  for (const stop of [...entry.checkpoints].reverse()) {
    assert(stop.tape);
    expect(restoreTape(ME03_TAPE, owner, stop.tape).kind).toBe("restored");
    expect(owner.acceptedParameters().assignLightMass).toBe(stop.actionIndex !== 1);
    const accepted = owner.getSnapshot().accepted;
    assert(accepted?.final);
    for (const reading of stop.expectedDisplayValues ?? []) {
      const row = accepted.outputs.find((output) => output.quantityId === reading.outputId);
      assert(row?.status === "value");
      expect(row.value).toBe(reading.value);
      expect(row.unit).toBe(reading.unit);
      expect(reading.constantSetId).toBe(ME03_TAPE.environment.constantSetId);
    }
    const shift = accepted.outputs.find((output) => output.quantityId === "centerOfMassShift");
    const recoil = accepted.outputs.find((output) => output.quantityId === "boxDisplacement");
    assert(shift?.status === "value" && recoil?.status === "value");
    expect(recoil.value).toBe(-1.1126500560536185e-17);
    expect(shift.value).toBe(stop.actionIndex === 1 ? recoil.value : 0);
  }
  const retained = owner.getSnapshot();
  const historical = playWalkthrough(ME03_TAPE, owner, "the-1906-box");
  assert(historical.kind === "refused");
  expect(historical.code).toBe("tape-artifact-mismatch");
  expect(owner.getSnapshot()).toBe(retained);
});
