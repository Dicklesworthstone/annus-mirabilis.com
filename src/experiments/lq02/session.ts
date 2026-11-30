/**
 * LQ-02, the classical mode-energy allocation with the cutoff
 * (am-lq-02-mode-allocation-vy60). This module composes the real owner
 * functions in src/physics/reference/radiation into one accepted snapshot;
 * it never recomputes a physical law itself. A view renders this snapshot
 * only.
 *
 * Classical and Planck energies use the same modern SI calibration. The optional Planck
 * comparison is a second model, not a repair to classical equipartition. The separate 1904
 * reconstruction lives in historical.ts; the Avogadro readout retains its own printed inputs.
 */

import { getConstantSet } from "../../physics/reference/constants";
import {
  avogadroFromPlanckConstants,
  classicalCutoffEnergyDensity,
  classicalTotalEnergy,
  meanResonatorEnergy,
  planckCutoffEnergyDensity,
  planckTotalEnergyDensity,
  regimeRelativeErrors,
} from "../../physics/reference/radiation";
import { classicalCutoffGrowth, classicalShareAboveProbe } from "../../physics/reference/radiation/classicalRelative.ts";
import type {
  AvogadroReadout,
  RadiationOutsideDomain,
  RadiationResult,
} from "../../physics/reference/radiation/types";

export type { AvogadroReadout, RadiationOutsideDomain, RadiationResult };

export type Lq02Inputs = Readonly<{
  /** Temperature, in kelvin. */
  T: number;
  /** Highest resonator frequency (the modern lens: a mode cutoff), in Hz. */
  nuCutoff: number;
  /** A probe frequency at or below nuCutoff, for the "share above" comparison, in Hz. */
  probeFrequency: number;
  constantSetId: "modern-si-2019";
}>;

export const DEFAULT_LQ02_INPUTS: Lq02Inputs = Object.freeze({
  T: 1500,
  nuCutoff: 1e14,
  probeFrequency: 1e13,
  constantSetId: "modern-si-2019",
});

export type Lq02Snapshot = Readonly<{
  inputs: Lq02Inputs;
  meanResonatorEnergy: ReturnType<typeof meanResonatorEnergy>;
  energyUpToCutoff: RadiationResult<number>;
  energyUpToProbe: RadiationResult<number>;
  shareAboveProbe: RadiationResult<number>;
  tenfoldWidenedEnergy: RadiationResult<number>;
  classicalTotal: RadiationResult<number>;
  planckEnergyUpToCutoff: RadiationResult<number>;
  planckTenfoldWidenedEnergy: RadiationResult<number>;
  planckTotal: RadiationResult<number>;
  growthRatio: number | null;
  regimeBoundaries: Readonly<{ classicalBoundaryX: number; wienBoundaryX: number }>;
  avogadro: AvogadroReadout;
}>;

function widenedEnergy(
  calculate: typeof classicalCutoffEnergyDensity,
  quantityId: string,
  inputs: Lq02Inputs,
  set: ReturnType<typeof getConstantSet>,
): RadiationResult<number> {
  const wider = 10 * inputs.nuCutoff;
  if (Number.isFinite(inputs.nuCutoff) && wider === Number.POSITIVE_INFINITY)
    return {
      status: "outside-domain",
      quantityId,
      unit: "J/m^3",
      condition: "widened-cutoff-beyond-number-range",
      domainKind: "numerical",
      reason: "The tenfold cutoff is finite, but its frequency exceeds the numerical range.",
    };
  return calculate(wider, inputs.T, set);
}

/**
 * Composes one accepted snapshot for the given inputs. Every physical
 * quantity comes from a call into src/physics/reference/radiation; this
 * function only derives arithmetic ratios and shares from those results
 * (never a new physical law) and decides which owner calls to make.
 */
export function computeLq02Snapshot(inputs: Lq02Inputs): Lq02Snapshot {
  const set = getConstantSet(inputs.constantSetId);

  const mean = meanResonatorEnergy(inputs.T, set);
  const energyUpToCutoff = classicalCutoffEnergyDensity(inputs.nuCutoff, inputs.T, set);
  const energyUpToProbe = classicalCutoffEnergyDensity(inputs.probeFrequency, inputs.T, set);
  const tenfoldWidenedEnergy = widenedEnergy(classicalCutoffEnergyDensity, "radiationEnergy", inputs, set);
  const classicalTotal = classicalTotalEnergy(inputs.T, set);
  const planckEnergyUpToCutoff = planckCutoffEnergyDensity(inputs.nuCutoff, inputs.T, set);
  const planckTenfoldWidenedEnergy = widenedEnergy(planckCutoffEnergyDensity, "energyDensityBelowCutoff", inputs, set);
  const planckTotal = planckTotalEnergyDensity(inputs.T, set);
  // Absolute SI energies can exceed the numerical range while their ratio remains well defined.
  const validTemperature = Number.isFinite(inputs.T) && inputs.T > 0;
  const shareAboveProbe: RadiationResult<number> = validTemperature
    ? classicalShareAboveProbe(inputs.nuCutoff, inputs.probeFrequency)
    : {
        status: "outside-domain", quantityId: "energyShareAboveProbe", unit: "1",
        condition: "nonpositive-temperature", domainKind: "physical",
        reason: "A classical radiation energy share requires positive finite temperature.",
      };
  const growth = classicalCutoffGrowth(10);
  const growthRatio =
    validTemperature && Number.isFinite(inputs.nuCutoff) && inputs.nuCutoff > 0 && growth.status === "value"
      ? growth.value : null;

  const regime = regimeRelativeErrors(inputs.nuCutoff, inputs.T, set);
  const avogadro = avogadroFromPlanckConstants();

  return Object.freeze({
    inputs,
    meanResonatorEnergy: mean,
    energyUpToCutoff,
    energyUpToProbe,
    shareAboveProbe,
    tenfoldWidenedEnergy,
    classicalTotal,
    planckEnergyUpToCutoff,
    planckTenfoldWidenedEnergy,
    planckTotal,
    growthRatio,
    regimeBoundaries: Object.freeze({
      classicalBoundaryX: regime.rayleighJeansBoundaryX,
      wienBoundaryX: regime.wienBoundaryX,
    }),
    avogadro,
  });
}

/**
 * "Remove the upper limit": the classical total over [0, infinity)
 * diverges. This is a distinct action from computeLq02Snapshot, never a
 * field of it, so the caller can keep the last accepted finite-range
 * snapshot visible alongside this refusal.
 */
export function removeUpperLimit(inputs: Lq02Inputs): RadiationResult<number> {
  const set = getConstantSet(inputs.constantSetId);
  return classicalTotalEnergy(inputs.T, set);
}
