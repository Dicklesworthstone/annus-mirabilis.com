import { BM06_PROBABILITY_BIN_COUNTS } from "../../experiments/bm06/definition.ts";
import { executionOutcomeRegistry } from "../../experiments/results/outcomes.ts";
import { intervalProbability } from "../../physics/reference/diffusion/distributions.ts";
import type { Computation } from "../../physics/reference/diffusion/ftcs.ts";

type ProbabilityBins = Readonly<{
  count: (typeof BM06_PROBABILITY_BIN_COUNTS)[number];
  edges: Float64Array;
  probabilities: Float64Array;
}>;

/**
 * Read exact interval probabilities from the same unbounded owner as the selected interval.
 * These are partitions of the fixed picture, not samples or a midpoint-density approximation.
 * All three widths travel with the accepted calculation, so changing the drawing starts no work.
 */
export function bm06ProbabilityBins(
  D: number,
  t: number,
  rms: number,
): Computation<readonly ProbabilityBins[]> {
  // A point distribution has no RMS width. Keep a finite, explicitly labelled 1 µm scale.
  const scale = rms || 1e-6;
  const partitions: ProbabilityBins[] = [];
  for (const count of BM06_PROBABILITY_BIN_COUNTS) {
    const edges = Float64Array.from(
      { length: count + 1 },
      (_, index) => ((8 * index) / count - 4) * scale,
    );
    const probabilities = new Float64Array(count);
    for (let index = 0; index < count; index++) {
      const lower = edges[index] as number;
      const upper = edges[index + 1] as number;
      const probability = intervalProbability(lower, upper, t, D).result;
      if (probability.status !== "value" || typeof probability.value !== "number")
        return {
          kind: "outcome",
          outcome: {
            outcome: "invariant-violation",
            ...executionOutcomeRegistry["invariant-violation"],
          },
        };
      // Partition bins include their lower endpoint and exclude their upper endpoint (the
      // final bin includes both). At t = 0, closed intervals on either side of zero would
      // otherwise count the same unit point mass twice. Continuous densities have no such atom.
      probabilities[index] =
        (t === 0 || D === 0) && upper === 0 && index < count - 1 ? 0 : probability.value;
    }
    partitions.push({ count, edges, probabilities });
  }
  return { kind: "accepted", data: partitions };
}
