import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import { decodeTapePermalink, encodeTapePermalink } from "../permalink/codec.ts";
import {
  calculateTapeAsNewRun,
  replayTapeOnSession,
  restoreTape,
  tapeForSettings,
} from "../permalink/sessionTape.ts";
import type { TapeV2 } from "../permalink/types.ts";
import { avogadroBasis } from "./basis.ts";
import { AVOGADRO_DEFAULTS, type AvogadroParameters } from "./definition.ts";
import { AVOGADRO_READER_CHECKPOINT } from "./readerCheckpoint.ts";
import { createAvogadroSession } from "./session.ts";
import { AVOGADRO_TAPE } from "./tape.ts";

function tape(changes: Partial<AvogadroParameters> = {}): TapeV2 {
  const captured = tapeForSettings(AVOGADRO_TAPE, { ...AVOGADRO_DEFAULTS, ...changes });
  assert.ok(captured, "The real comparison owner must accept the recorded settings.");
  return captured;
}

test("public recordings and retained reader views share one scientific identity", () => {
  expect(AVOGADRO_READER_CHECKPOINT.tape).toBe(AVOGADRO_TAPE);
  expect(AVOGADRO_TAPE.environment.artifactDigest).toMatch(/^host:sha256:[a-f0-9]{64}$/);
});

for (const constantBasis of [0, 1]) {
  for (const boundary of ["interval", "unknown-radius", "dependent-observations"] as const) {
    test(`a ${boundary} recording restores every route with constant basis ${constantBasis}`, () => {
      const parameters = {
        ...AVOGADRO_DEFAULTS,
        constantBasis,
        alphaScale: 1.2,
        coefficient: 1,
        meanSquareUm2: 1.1,
        soluteDiffusionUm2S: 450,
        radiusInterval: boundary === "interval" ? 1 : 0,
        radiusLowerUm: 0.4,
        radiusUpperUm: 0.7,
        radiusCoveragePercent: 99,
        radiusKnown: boundary === "unknown-radius" ? 0 : 1,
        independentModel: boundary === "dependent-observations" ? 0 : 1,
      };
      const original = createAvogadroSession(`source-${constantBasis}-${boundary}`, parameters);
      const record = tape(original.acceptedParameters());
      expect(record.constantSetId).toBe(avogadroBasis(parameters).setId);
      expect(record.initialConditions).toEqual(parameters);
      const decoded = decodeTapePermalink(encodeTapePermalink(record));
      assert.ok(decoded.kind === "success");
      const receiver = createAvogadroSession(`receiver-${constantBasis}-${boundary}`);
      expect(restoreTape(AVOGADRO_TAPE, receiver, decoded.tape).kind).toBe("restored");
      expect(receiver.acceptedParameters()).toEqual(parameters);
      expect(receiver.getSnapshot().accepted?.outputs).toEqual(
        original.getSnapshot().accepted?.outputs,
      );
      expect(tape(receiver.acceptedParameters()).acceptedCheckpoint.digest).toBe(
        record.acceptedCheckpoint.digest,
      );
      const brownian = receiver
        .getSnapshot()
        .accepted?.outputs.find((output) => output.quantityId === "brownianNumber");
      expect(brownian?.status).toBe(
        boundary === "interval"
          ? "value"
          : boundary === "unknown-radius"
            ? "underdetermined"
            : "outside-domain",
      );
    });
  }
}

test("a constant header cannot reinterpret a historical gas measurement as a modern consistency check", () => {
  const owner = createAvogadroSession("avogadro-conflicting-constants");
  const before = owner.getSnapshot();
  const historical = tape({ constantBasis: 1 });
  const mismatched = { ...historical, constantSetId: "modern-si-2019" };
  expect(replayTapeOnSession(AVOGADRO_TAPE, owner, mismatched)).toMatchObject({
    kind: "refusal",
    refusalCode: "tape-constant-set-mismatch",
  });
  expect(owner.getSnapshot()).toBe(before);
  expect(owner.acceptedParameters()).toBe(before.accepted?.parameters);
});

test("a refused confidence declaration and a late invalid control never replace accepted work", () => {
  const owner = createAvogadroSession("avogadro-refused-recording", {
    ...AVOGADRO_DEFAULTS,
    constantBasis: 1,
    alphaScale: 1.3,
  });
  const before = owner.getSnapshot();
  const recorded = tape({ radiusInterval: 1, radiusCoveragePercent: 99 });
  const insufficientCoverage: TapeV2 = {
    ...recorded,
    initialConditions: { ...recorded.initialConditions, radiusCoveragePercent: 95 },
  };
  const lateInvalid: TapeV2 = {
    ...recorded,
    events: [
      { actionIndex: 1, commandClass: "setup-change", paramId: "alphaScale", value: 2 },
      { actionIndex: 2, commandClass: "setup-change", paramId: "radiusUm", value: -1 },
    ],
    acceptedCheckpoint: { ...recorded.acceptedCheckpoint, acceptedActionIndex: 2 },
  };
  for (const invalid of [insufficientCoverage, lateInvalid]) {
    expect(restoreTape(AVOGADRO_TAPE, owner, invalid).kind).toBe("not-restored");
    expect(owner.getSnapshot()).toBe(before);
    expect(owner.acceptedParameters()).toBe(before.accepted?.parameters);
  }
  expect(
    tapeForSettings(AVOGADRO_TAPE, {
      ...AVOGADRO_DEFAULTS,
      radiusInterval: 1,
      radiusCoveragePercent: 95,
    }),
  ).toBeNull();
});

test("an incompatible recording calculates only as an explicit new run and retains the original", () => {
  const owner = createAvogadroSession("avogadro-current-model-calculation");
  const before = owner.getSnapshot();
  const recorded = tape({ constantBasis: 1, radiusKnown: 0, coefficient: 1 });
  const historical: TapeV2 = {
    ...recorded,
    modelIdentity: { ...recorded.modelIdentity, modelVersion: 0 },
  };
  const untouched = JSON.stringify(historical);
  expect(restoreTape(AVOGADRO_TAPE, owner, historical).kind).toBe("not-restored");
  expect(owner.getSnapshot()).toBe(before);
  expect(calculateTapeAsNewRun(AVOGADRO_TAPE, owner, { tape: historical }).kind).toBe("calculated");
  expect(owner.acceptedParameters()).toEqual(recorded.initialConditions);
  expect(owner.getSnapshot().accepted?.runId).not.toBe(before.accepted?.runId);
  expect(owner.getSnapshot().accepted?.parentRunId).toBe(before.accepted?.runId);
  expect(JSON.stringify(historical)).toBe(untouched);
});
