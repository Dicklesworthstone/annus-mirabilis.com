import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import { tapeIdentityReport } from "../../content/teachingTapes.ts";
import { createSr09Session } from "../sr09/session.ts";
import { SR09_TAPE } from "../sr09/tape.ts";
import { createSr10Session } from "../sr10/session.ts";
import { SR10_TAPE } from "../sr10/tape.ts";
import { createSr11Session } from "../sr11/session.ts";
import { SR11_TAPE } from "../sr11/tape.ts";
import { playWalkthrough } from "./playWalkthrough.ts";
import { restoreTape } from "./sessionTape.ts";
import { WALKTHROUGH_CATALOGUE } from "./walkthroughCatalogue.ts";

const recordings = [
  {
    tapeId: "compare-wave-directions-2026-12-01",
    archived: "doppler-aberration",
    binding: SR09_TAPE,
    create: createSr09Session,
    quantities: ["waveFrequencyMoving", "propagationAngleMoving"],
  },
  {
    tapeId: "compare-light-packet-energy-2026-12-01",
    archived: "finite-light-complex",
    binding: SR10_TAPE,
    create: createSr10Session,
    quantities: ["energyDensityFactor", "lightComplexVolumeMoving", "lightComplexEnergyMoving"],
  },
  {
    tapeId: "compare-mirror-motion-2026-12-01",
    archived: "moving-mirror",
    binding: SR11_TAPE,
    create: createSr11Session,
    quantities: ["frequencyRatio", "radiationPressure", "workRate"],
  },
] as const;

for (const { tapeId, archived, binding, create, quantities } of recordings) {
  test(`${tapeId} plays in the laboratory and reproduces its measurements when scrubbed backward`, () => {
    const owner = create(`optics-play-${tapeId}`);
    expect(tapeIdentityReport().undeclared).not.toContain(tapeId);
    const complete = playWalkthrough(binding, owner, tapeId);
    assert.equal(complete.kind, "played");
    expect(complete.isNewRun).toBe(false);
    const walkthrough = WALKTHROUGH_CATALOGUE.walkthroughs.find((w) => w.tapeId === tapeId);
    assert.ok(walkthrough);
    expect(walkthrough.checkpoints.map((c) => c.actionIndex)).toEqual([0, 1, 2, 3]);

    for (const stop of [...walkthrough.checkpoints].reverse()) {
      assert.ok(stop.tape);
      expect(restoreTape(binding, owner, stop.tape).kind).toBe("restored");
      const outputs = owner.getSnapshot().accepted?.outputs;
      assert.ok(outputs);
      if (binding === SR11_TAPE && stop.actionIndex === 3) {
        // A missed mirror has no reflected beam. A numerical zero would claim a measurement.
        expect(stop.expectedDisplayValues ?? []).toHaveLength(0);
        for (const id of quantities) {
          expect(outputs.find((o) => o.quantityId === id)?.status).toBe("not-applicable");
        }
      } else {
        assert.ok(stop.expectedDisplayValues);
        expect(stop.expectedDisplayValues.map((v) => v.outputId)).toEqual([...quantities]);
        for (const reading of stop.expectedDisplayValues) {
          const output = outputs.find((o) => o.quantityId === reading.outputId);
          assert.ok(output && output.status === "value" && typeof output.value === "number");
          expect(output.unit).toBe(reading.unit);
          expect(reading.constantSetId).toBe(binding.environment.constantSetId);
          expect(Math.abs(output.value - reading.value)).toBeLessThanOrEqual(
            1e-12 * Math.max(1, Math.abs(reading.value)),
          );
        }
      }
    }

    const restored = owner.getSnapshot();
    const historical = playWalkthrough(binding, owner, archived);
    assert.equal(historical.kind, "refused");
    expect(historical.code).toBe("tape-artifact-mismatch");
    expect(owner.getSnapshot()).toBe(restored);
  });
}
