import { describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { getConstantSet, withHistoricalGuard } from "../constants.ts";
import {
  planckBandEnergyDensity,
  planckCutoffEnergyDensity,
  planckTotalEnergyDensity,
} from "./bandIntegration.ts";
import { classicalCutoffEnergyDensity } from "./classical.ts";
import type { RadiationResult } from "./types.ts";

const modern = getConstantSet("modern-si-2019");
function value(result: RadiationResult<number>): number {
  assert.equal(result.status, "value");
  assert.ok(result.linearRepresentable && Number.isFinite(result.value) && result.value > 0);
  return result.value;
}
function agrees(actual: number, expected: number, relative = 2e-12): void {
  expect(Math.abs(actual / expected - 1)).toBeLessThan(relative);
}

describe("the complete Planck interval starts at zero", () => {
  test("cutoff energies match independent high-precision dimensionless integrals", () => {
    // mpmath at 60 digits, integrating x^3/expm1(x), with the exact SI h, k_B and c.
    // These are cumulative energies, not samples of the density at the right edge.
    for (const [cutoff, expected] of [
      [1e13, 0.000005699524565455897],
      [1e14, 0.001670602564626171],
      [1e15, 0.003830152457683833],
    ]) {
      assert.ok(cutoff !== undefined && expected !== undefined);
      agrees(value(planckCutoffEnergyDensity(cutoff, 1500, modern)), expected);
    }
    agrees(value(planckTotalEnergyDensity(1500, modern)), 0.0038301524579542525);
  });

  test("the small-cutoff limit agrees with classical allocation without losing the zero endpoint", () => {
    const classical = value(classicalCutoffEnergyDensity(1e7, 1500, modern));
    const planck = value(planckCutoffEnergyDensity(1e7, 1500, modern));
    expect(planck).toBeLessThan(classical);
    agrees(planck, classical, 2e-7);
  });

  test("differences of cumulative energies equal independently integrated finite bands", () => {
    for (const T of [500, 1500, 10000]) {
      const low = value(planckCutoffEnergyDensity(1e13, T, modern));
      const high = value(planckCutoffEnergyDensity(1e14, T, modern));
      agrees(high - low, value(planckBandEnergyDensity(1e13, 1e14, T, modern)));
    }
  });

  test("widening the range approaches a finite total instead of retaining cubic growth", () => {
    const total = value(planckTotalEnergyDensity(1500, modern));
    let previous = 0;
    for (const cutoff of [1e11, 1e12, 1e13, 1e14, 1e15, 1e16]) {
      const current = value(planckCutoffEnergyDensity(cutoff, 1500, modern));
      expect(current).toBeGreaterThanOrEqual(previous);
      expect(current).toBeLessThanOrEqual(total * (1 + 1e-13));
      previous = current;
    }
    agrees(previous, total);
    const ratio =
      value(planckCutoffEnergyDensity(1e15, 1500, modern)) /
      value(planckCutoffEnergyDensity(1e14, 1500, modern));
    expect(ratio).toBeGreaterThan(2);
    expect(ratio).toBeLessThan(3); // A copied classical cutoff law would give 1000.
  });

  test("temperature scales the finite total by its fourth power", () => {
    agrees(
      value(planckTotalEnergyDensity(3000, modern)) / value(planckTotalEnergyDensity(1500, modern)),
      16,
    );
    agrees(
      value(planckCutoffEnergyDensity(2e14, 3000, modern)) /
        value(planckCutoffEnergyDensity(1e14, 1500, modern)),
      16,
    );
  });

  test("printed spectral coefficients calibrate the cumulative integral without modern borrowing", () => {
    const printed = getConstantSet("einstein-1905-light-quanta-printed");
    const low = withHistoricalGuard(() => value(planckCutoffEnergyDensity(1e14, 5000, printed)));
    const high = withHistoricalGuard(() => value(planckCutoffEnergyDensity(2e14, 5000, printed)));
    agrees(high - low, value(planckBandEnergyDensity(1e14, 2e14, 5000, printed)));
    expect(high).not.toBe(value(planckCutoffEnergyDensity(2e14, 5000, modern)));
    agrees(
      value(planckCutoffEnergyDensity(1e17, 5000, printed)),
      value(planckTotalEnergyDensity(5000, printed)),
    );
  });

  test("logarithmic scaling preserves finite answers whose intermediate powers overflow", () => {
    const total = value(planckTotalEnergyDensity(1e80, modern));
    agrees(total, 7.565733250280007e304);
    const hotCutoff = value(planckCutoffEnergyDensity(1e14, 1e300, modern));
    agrees(hotCutoff, value(classicalCutoffEnergyDensity(1e14, 1e300, modern)));
  });

  test("unrepresentable energies are numerical limits, not zero, infinity or divergent physics", () => {
    for (const T of [1e300, 1e-300]) {
      expect(planckTotalEnergyDensity(T, modern)).toMatchObject({
        status: "outside-domain",
        domainKind: "numerical",
        condition: "planck-energy-not-representable",
      });
    }
    expect(planckCutoffEnergyDensity(1e-300, 1500, modern)).toMatchObject({
      status: "outside-domain",
      domainKind: "numerical",
    });
  });

  test("invalid requested bounds and temperatures are refused, never silently replaced", () => {
    for (const cutoff of [0, -1, Number.NaN, Number.POSITIVE_INFINITY])
      expect(planckCutoffEnergyDensity(cutoff, 1500, modern)).toMatchObject({
        status: "outside-domain",
        condition: "nonpositive-cutoff-frequency",
      });
    for (const T of [0, -1, Number.NaN, Number.POSITIVE_INFINITY])
      expect(planckCutoffEnergyDensity(1e14, T, modern)).toMatchObject({
        status: "outside-domain",
        condition: "nonpositive-temperature",
      });
  });
});
