import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import rawExample from "../../generated/bm05-example.json";
import { PREDICT_PROMPTS } from "../../generated/predict-prompts.ts";
import type { AcceptedSnapshot, NumericView } from "../store/instanceStore.ts";
import { BM05_GROWTH_PROMPT, bm05PredictionCurves } from "./prediction.ts";
import { createBm05Session, type PreparedBm05Example } from "./session.ts";

const example = rawExample as unknown as PreparedBm05Example;

function accepted() {
  let workers = 0;
  const session = createBm05Session("walk-growth-projection", example, () => {
    workers++;
    throw new Error("Projecting an accepted comparison must not start a worker.");
  });
  const snapshot = session.getSnapshot().accepted;
  assert.ok(snapshot, "The real prepared walk must supply an accepted result.");
  return { snapshot, session, workers: () => workers };
}

function replaceSamples(
  snapshot: AcceptedSnapshot,
  samples: Readonly<Record<string, readonly number[]>>,
): AcceptedSnapshot {
  return {
    ...snapshot,
    outputs: snapshot.outputs.map((output) => {
      const numbers = samples[output.quantityId];
      if (output.status !== "value" || numbers === undefined) return output;
      const value: NumericView = {
        length: numbers.length,
        at: (index) => numbers[index] ?? Number.NaN,
        copy: () => Float64Array.from(numbers),
      };
      return { ...output, value };
    }),
  };
}

test("the real walk comparison projects every accepted sample and preserves model/ensemble differences", () => {
  const { snapshot, session, workers } = accepted();
  const curves = bm05PredictionCurves(snapshot);
  expect(curves.kind).toBe("curves");
  assert.ok(curves.kind === "curves");
  const steps = snapshot.outputs.find((output) => output.quantityId === "comparisonSteps");
  const model = snapshot.outputs.find((output) => output.quantityId === "comparisonModelMsd");
  const ensemble = snapshot.outputs.find((output) => output.quantityId === "comparisonSampleMsd");
  assert.ok(steps?.status === "value" && typeof steps.value !== "number");
  assert.ok(model?.status === "value" && typeof model.value !== "number");
  assert.ok(ensemble?.status === "value" && typeof ensemble.value !== "number");
  expect(curves.rows.length).toBe(steps.value.length);
  expect(curves.rows.length).toBeGreaterThan(1);
  for (let index = 0; index < curves.rows.length; index++) {
    expect(curves.model[index]).toEqual([
      steps.value.at(index) / curves.referenceSteps,
      model.value.at(index) / curves.referenceMeanSquare,
    ]);
    expect(curves.ensemble[index]).toEqual([
      steps.value.at(index) / curves.referenceSteps,
      ensemble.value.at(index) / curves.referenceMeanSquare,
    ]);
    expect(curves.rows[index]?.modelMeanSquare).toBe(model.value.at(index));
    expect(curves.rows[index]?.ensembleMeanSquare).toBe(ensemble.value.at(index));
    // Check the authored proportional candidate against the real owner's prepared values.
    expect(curves.rows[index]?.modelFraction).toBeCloseTo(
      curves.rows[index]?.stepFraction ?? -1,
      12,
    );
  }
  expect(workers()).toBe(0);
  expect(session.getSnapshot().accepted).toBe(snapshot);
  session.disconnect();
});

test("the projection uses supplied values, including out-of-range samples, without reevaluating a law or forcing the ensemble endpoint", () => {
  const { snapshot, session } = accepted();
  const result = bm05PredictionCurves(
    replaceSamples(snapshot, {
      comparisonSteps: [2, 4, 10],
      comparisonModelMsd: [3, 7, 31],
      comparisonSampleMsd: [5, 1, 62],
    }),
  );
  assert.ok(result.kind === "curves");
  expect(result.model).toEqual([
    [0.2, 3 / 31],
    [0.4, 7 / 31],
    [1, 1],
  ]);
  expect(result.ensemble).toEqual([
    [0.2, 5 / 31],
    [0.4, 1 / 31],
    [1, 2],
  ]);
  expect(result.rows.at(-1)?.ensembleMeanSquare).toBe(62);
  session.disconnect();
});

test("a single comparison, unmatched arrays, invalid scales and unordered samples cannot fabricate a curve", () => {
  const { snapshot, session } = accepted();
  const cases: readonly Readonly<Record<string, readonly number[]>>[] = [
    { comparisonSteps: [1], comparisonModelMsd: [1], comparisonSampleMsd: [1] },
    { comparisonSteps: [1, 2], comparisonModelMsd: [1], comparisonSampleMsd: [1, 2] },
    { comparisonSteps: [1, 2], comparisonModelMsd: [0, 0], comparisonSampleMsd: [0, 0] },
    { comparisonSteps: [2, 1], comparisonModelMsd: [2, 1], comparisonSampleMsd: [2, 1] },
    { comparisonSteps: [1, 2], comparisonModelMsd: [1, 2], comparisonSampleMsd: [1, Infinity] },
  ];
  for (const samples of cases) {
    const result = bm05PredictionCurves(replaceSamples(snapshot, samples));
    expect(result.kind).toBe("unavailable");
    if (result.kind === "unavailable") expect(result.reason.length).toBeGreaterThan(0);
  }
  const absent = bm05PredictionCurves({
    ...snapshot,
    outputs: snapshot.outputs.filter((output) => output.quantityId !== "comparisonSteps"),
  });
  expect(absent.kind).toBe("unavailable");
  session.disconnect();
});

test("the authored growth prompt distinguishes mean square from RMS and supplies all input forms", () => {
  const prompt = PREDICT_PROMPTS["bm-05"]?.find((entry) => entry.promptId === BM05_GROWTH_PROMPT);
  assert.ok(prompt?.curvePrediction, "The registered BM-05 growth prompt must be generated.");
  expect(prompt.supportedCandidateId).toBe("proportional-to-steps");
  expect(prompt.explanation).toContain("RMS displacement");
  const { x, y, valueTargets, verbalChoices } = prompt.curvePrediction;
  expect([x.min, x.max]).toEqual([0, 1]);
  expect(y.max).toBeGreaterThan(1);
  expect(valueTargets.length).toBeGreaterThan(0);
  for (const target of valueTargets) {
    expect(target.x).toBeGreaterThan(0);
    expect(target.x).toBeLessThan(1);
    expect(target.unit).toBe("fraction of final model mean square");
  }
  expect(verbalChoices?.directionChoices.some((choice) => choice.id === "increasing")).toBe(true);
  expect(verbalChoices?.shapeChoices.some((choice) => choice.id === "straight")).toBe(true);
});
