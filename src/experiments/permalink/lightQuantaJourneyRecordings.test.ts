import { describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { strictParse } from "../../content/schemas/strictParse.ts";
import { tapeIdentityReport } from "../../content/teachingTapes.ts";
import { LQ05_TAPE } from "../lq05/tape.ts";
import { LQ06_TAPE } from "../lq06/tape.ts";
import { LQ07_TAPE } from "../lq07/tape.ts";
import { LQ09_TAPE } from "../lq09/tape.ts";
import type { ExperimentView } from "../store/instanceStore.ts";
import { validateControlTape } from "../tapes/schema.ts";
import { playWalkthrough } from "./playWalkthrough.ts";
import { createSessionReplayRunner, type LabTapeBinding, restoreTape } from "./sessionTape.ts";
import { WALKTHROUGH_CATALOGUE } from "./walkthroughCatalogue.ts";

const journeys: readonly [LabTapeBinding, string, string][] = [
  [LQ05_TAPE, "lq-05-journey-stage-e-2026-12-09", "lq-05-journey-stage-e"],
  [LQ06_TAPE, "lq-06-the-move-2026-12-09", "the-move"],
  [LQ07_TAPE, "lq-07-journey-stage-g-2026-12-09", "lq-07-journey-stage-g"],
  [LQ09_TAPE, "lq-09-threshold-and-count-2026-12-09", "ionization-bounds"],
];

describe("recorded stages of the light-quanta argument", () => {
  for (const [binding, tapeId, archivedId] of journeys) {
    test(`${tapeId} reproduces every control, checkpoint and displayed reading`, () => {
      const path = new URL(`../../../content/experiments/tapes/${tapeId}.yaml`, import.meta.url);
      const record = validateControlTape(strictParse(readFileSync(path, "utf8"), "yaml"));
      expect(tapeIdentityReport().undeclared).not.toContain(tapeId);
      expect(record.modelIdentity.artifactDigest).toBe(binding.environment.artifactDigest);
      const owner = binding.createSession(`${tapeId}-readings`);
      const runner = createSessionReplayRunner(binding, owner);
      runner.applyInitialConditions(record.initialConditions);
      expect(record.checkpoints.map((stop) => stop.actionIndex)).toEqual([
        0,
        ...record.events.map((event) => event.actionIndex),
      ]);
      for (const stop of record.checkpoints) {
        const event = record.events.find((action) => action.actionIndex === stop.actionIndex);
        if (event) {
          assert(event.kind === "control");
          runner.applyEvent({
            actionIndex: event.actionIndex,
            commandClass: event.commandClass,
            paramId: event.parameterId,
            value: event.value,
          });
        }
        expect(runner.getAcceptedCheckpoint().digest).toBe(stop.digest);
        const accepted = (owner.getSnapshot() as ExperimentView).accepted;
        assert(accepted?.final);
        expect(stop.expectedDisplayValues?.length).toBeGreaterThan(0);
        for (const reading of stop.expectedDisplayValues ?? []) {
          const row = accepted.outputs.find((output) => output.quantityId === reading.outputId);
          assert(row?.status === "value", reading.label);
          expect(row.value).toBe(reading.value);
          expect(row.unit).toBe(reading.unit);
          expect(reading.constantSetId).toBe(binding.environment.constantSetId);
        }
      }
    });

    test(`${tapeId} plays through the public catalogue and restores stops in reverse`, () => {
      const owner = binding.createSession(`${tapeId}-catalogue`);
      const entry = WALKTHROUGH_CATALOGUE.walkthroughs.find((item) => item.tapeId === tapeId);
      assert(entry && entry.checkpoints.length > 1);
      expect(playWalkthrough(binding, owner, tapeId).kind).toBe("played");
      for (const stop of [...entry.checkpoints].reverse()) {
        assert(stop.tape);
        expect(restoreTape(binding, owner, stop.tape).kind).toBe("restored");
      }
      const retained = owner.getSnapshot();
      const archived = playWalkthrough(binding, owner, archivedId);
      assert(archived.kind === "refused");
      expect(archived.code).toBe("tape-artifact-mismatch");
      expect(owner.getSnapshot()).toBe(retained);
    });
  }
});

test("below threshold, absorbed energy stays positive and the ionization count is not applicable", () => {
  const owner = LQ09_TAPE.createSession("below-threshold-ionization");
  const played = playWalkthrough(LQ09_TAPE, owner, "lq-09-threshold-and-count-2026-12-09");
  assert(played.kind === "played");
  const accepted = (owner.getSnapshot() as ExperimentView).accepted;
  assert(accepted?.final);
  const absorbed = accepted.outputs.find((row) => row.quantityId === "absorbedLightEnergy");
  const allowed = accepted.outputs.find((row) => row.quantityId === "singleQuantumAllowed");
  const count = accepted.outputs.find((row) => row.quantityId === "ionizationCount");
  assert(absorbed?.status === "value" && allowed?.status === "value");
  expect(absorbed.value).toBe(1e-6);
  expect(allowed.value).toBe(0);
  expect(count?.status).toBe("not-applicable");
});
