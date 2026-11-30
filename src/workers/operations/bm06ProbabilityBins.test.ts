import { describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { BM06_DEFAULTS } from "../../experiments/bm06/definition.ts";
import { BM06_PROTOCOL, decodeLabResponse, LabProtocolError } from "../protocol/bm06.ts";
import { evaluateBm06 } from "./bm06.ts";
import { remeasureBm06 } from "./bm06Measurement.ts";
import { bm06ProbabilityBins } from "./bm06ProbabilityBins.ts";

/** Independent numerical quadrature of the standard normal, not the owner's erf routine. */
function normalArea(lower: number, upper: number): number {
  const steps = 512;
  const width = (upper - lower) / steps;
  let area = 0;
  for (let index = 0; index <= steps; index++) {
    const x = lower + index * width;
    const weight = index === 0 || index === steps ? 1 : index % 2 ? 4 : 2;
    area += (weight * Math.exp((-x * x) / 2)) / Math.sqrt(2 * Math.PI);
  }
  return (area * width) / 3;
}

describe("exact Gaussian bin probabilities", () => {
  test("every width integrates the curve, rather than multiplying its midpoint by width", () => {
    const evaluated = bm06ProbabilityBins(1e-12, 0.5, 1e-6);
    assert.equal(evaluated.kind, "accepted");
    for (const partition of evaluated.data) {
      expect(partition.edges.length).toBe(partition.probabilities.length + 1);
      let total = 0;
      for (const [index, probability] of partition.probabilities.entries()) {
        const lower = (partition.edges[index] as number) / 1e-6;
        const upper = (partition.edges[index + 1] as number) / 1e-6;
        expect(Math.abs(probability - normalArea(lower, upper))).toBeLessThan(2e-12);
        total += probability;
      }
      expect(Math.abs(total - 0.9999366575163338)).toBeLessThan(2e-12);
      expect(total).toBeLessThan(1); // The picture excludes the two tails; never renormalize it.
    }
    const coarse = evaluated.data[0];
    assert.ok(coarse);
    expect(coarse.probabilities[4]).toBeCloseTo(0.341344746068543, 12);
    const midpointRectangle = Math.exp((-0.5 * 0.5) / 2) / Math.sqrt(2 * Math.PI);
    expect(Math.abs((coarse.probabilities[4] as number) - midpointRectangle)).toBeGreaterThan(0.01);
  });

  test("narrow-bin probabilities add to their parent bins without changing the distribution", () => {
    const evaluated = bm06ProbabilityBins(1e-12, 0.5, 1e-6);
    assert.equal(evaluated.kind, "accepted");
    for (let level = 0; level < evaluated.data.length - 1; level++) {
      const coarse = evaluated.data[level];
      const fine = evaluated.data[level + 1];
      assert.ok(coarse && fine);
      for (const [index, probability] of coarse.probabilities.entries()) {
        const combined =
          (fine.probabilities[2 * index] as number) + (fine.probabilities[2 * index + 1] as number);
        expect(Math.abs(probability - combined)).toBeLessThan(1e-14);
      }
    }
  });

  test("a point at a bin boundary is counted exactly once, at zero time or diffusivity", () => {
    for (const [D, t] of [
      [1e-12, 0],
      [0, 10],
    ]) {
      assert.ok(D !== undefined && t !== undefined);
      const evaluated = bm06ProbabilityBins(D, t, 0);
      assert.equal(evaluated.kind, "accepted");
      for (const partition of evaluated.data) {
        expect(
          [...partition.probabilities].reduce((sum, probability) => sum + probability, 0),
        ).toBe(1);
        for (const [index, probability] of partition.probabilities.entries())
          expect(probability).toBe(index === partition.count / 2 ? 1 : 0);
        expect(partition.edges[0]).toBe(-4e-6);
        expect(partition.edges[partition.count]).toBe(4e-6);
      }
    }
  });

  test("an inadmissible density cannot silently publish empty or fabricated bins", () => {
    expect(bm06ProbabilityBins(-1e-12, 1, 1e-6).kind).toBe("outcome");
  });

  test("interval remeasurement retains the accepted bin arrays and underlying calculation", async () => {
    const first = await evaluateBm06(BM06_DEFAULTS);
    assert.equal(first.kind, "accepted");
    const changed = remeasureBm06(BM06_DEFAULTS, first.data, {
      ...BM06_DEFAULTS,
      lower: 0,
      upper: 2e-6,
    });
    assert.ok(changed);
    assert.equal(changed.kind, "accepted");
    for (const output of first.data.outputs.filter((entry) => entry.quantityId.startsWith("bin")))
      expect(changed.data.outputs.find((entry) => entry.quantityId === output.quantityId)).toBe(
        output,
      );
    expect(changed.data.simulationTime).toBe(first.data.simulationTime);
    expect(changed.data.stepIndex).toBe(first.data.stepIndex);
  });
});

describe("probability-bin wire admission", () => {
  const token = {
    experimentId: "bm-06",
    instanceId: "bins",
    runId: "bins/run/1",
    parentRunId: null,
    actionIndex: 1,
    revisions: { input: 1, observer: 0, measurement: 0, estimator: 0 },
    parameters: BM06_DEFAULTS,
  };
  const digest = `source:sha256:${"b".repeat(64)}`;
  async function envelope() {
    const evaluated = await evaluateBm06(BM06_DEFAULTS);
    assert.equal(evaluated.kind, "accepted");
    return {
      messageKind: "result",
      protocolVersion: BM06_PROTOCOL,
      sourceDigest: digest,
      token,
      result: evaluated,
    };
  }

  test("the actual owner publishes all widths through the normal response decoder", async () => {
    const message = await envelope();
    expect(() => decodeLabResponse(message, token, digest)).not.toThrow();
    expect(
      message.result.data.outputs.filter((output) => output.quantityId.startsWith("bin")).length,
    ).toBeGreaterThan(0);
  });

  test("truncated bin arrays, impossible probabilities and reversed edges are refused", async () => {
    for (const [quantityId, value, reason] of [
      ["binProbabilities8", new Float64Array(7), "declared layout"],
      ["binProbabilities8", Float64Array.of(1.1, 0, 0, 0, 0, 0, 0, 0), "outside zero through one"],
      ["binProbabilities8", new Float64Array(8), "invalid total probability"],
      ["binProbabilities8", new Float64Array(8).fill(0.2), "invalid total probability"],
      ["binEdges8", Float64Array.of(-4, -3, -2, -1, 0, 0, 2, 3, 4), "strictly increasing"],
    ] as const) {
      const message = await envelope();
      const outputs = message.result.data.outputs.map((output) =>
        output.quantityId === quantityId ? { ...output, status: "value" as const, value } : output,
      );
      const malformed = {
        ...message,
        result: { ...message.result, data: { ...message.result.data, outputs } },
      };
      expect(() => decodeLabResponse(malformed, token, digest)).toThrow(reason);
    }
  });

  test("every representation must be complete before its snapshot can publish", async () => {
    for (const quantityId of ["binProbabilities8", "binEdges16", "binProbabilities32"]) {
      const message = await envelope();
      const outputs = message.result.data.outputs.filter(
        (output) => output.quantityId !== quantityId,
      );
      const incomplete = {
        ...message,
        result: { ...message.result, data: { ...message.result.data, outputs } },
      };
      assert.throws(
        () => decodeLabResponse(incomplete, token, digest),
        (error: unknown) =>
          error instanceof LabProtocolError && error.code === "malformed-response",
      );
    }
  });
});
