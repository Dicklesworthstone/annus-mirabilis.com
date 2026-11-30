/**
 * Classical Rayleigh-Jeans mode allocation, ultraviolet divergence, and mean resonator energy (LQ-02).
 * Specification: am-ref-radiation-15c.
 */

import { type ConstantSet, constantValue, thermalConstant } from "../constants.ts";
import { thermalConstantSI } from "./quantumConstants.ts";
import { spectralSpeedOfLightSI } from "./spectralConstants.ts";
import type { CyclicFrequency, RadiationOutsideDomain, RadiationResult } from "./types.ts";

const JOULES_PER_EV = 1.602176634e-19;

function invalidTemperature(quantityId: string, unit: string): RadiationOutsideDomain {
  return {
    status: "outside-domain",
    quantityId,
    unit,
    condition: "nonpositive-temperature",
    domainKind: "physical",
    reason: "Temperature must be positive and finite.",
  };
}

/** Classical cutoff energy density U(nu_c) = (8 * pi * k_B * T / (3 * c^3)) * nu_c^3 in J m^-3. */
export function classicalCutoffEnergyDensity(
  nuCutoff: CyclicFrequency | number,
  T: number,
  set: ConstantSet,
): RadiationResult<number> {
  const quantityId = "radiationEnergy";
  const unit = "J/m^3";
  if (!Number.isFinite(T) || T <= 0) return invalidTemperature(quantityId, unit);
  if (nuCutoff === Number.POSITIVE_INFINITY) return classicalTotalEnergy(T, set);
  if (!Number.isFinite(nuCutoff) || nuCutoff <= 0) {
    return {
      status: "outside-domain",
      quantityId,
      unit,
      condition: "nonpositive-cutoff-frequency",
      domainKind: "physical",
      reason: `Cutoff frequency must be positive and finite (got ${nuCutoff}).`,
    };
  }
  const c = spectralSpeedOfLightSI(set);
  const kB = thermalConstantSI(set, { read: constantValue, thermal: thermalConstant });
  // Cubing the frequency first can overflow while the physical energy is still finite.
  const spatialFrequency = nuCutoff / c;
  const thermalScale = ((8 * Math.PI) / 3) * kB * T;
  const direct = thermalScale * spatialFrequency * spatialFrequency * spatialFrequency;
  // A subnormal intermediate may lose significant digits before a later large factor rescales it.
  const minNormal = 2 ** -1022;
  const uCutoff =
    thermalScale >= minNormal &&
    Number.isFinite(thermalScale) &&
    spatialFrequency >= minNormal &&
    direct >= minNormal &&
    Number.isFinite(direct)
      ? direct
      : Math.exp(
          Math.log((8 * Math.PI) / 3) + Math.log(kB) + Math.log(T) +
            3 * (Math.log(nuCutoff) - Math.log(c)),
        );
  if (!Number.isFinite(uCutoff) || uCutoff === 0) {
    return {
      status: "outside-domain",
      quantityId,
      unit,
      condition: uCutoff === 0 ? "cutoff-energy-underflow" : "energy-beyond-number-range",
      domainKind: "numerical",
      reason:
        uCutoff === 0
          ? "The finite band has positive energy below the numerical range of this calculation."
          : "The finite band has more energy than this calculation can represent.",
    };
  }

  return {
    status: "value",
    quantityId,
    unit,
    value: uCutoff,
    linearRepresentable: true,
  };
}

/** Classical total energy integral over [0, infinity] diverges. */
export function classicalTotalEnergy(T: number, _set: ConstantSet): RadiationResult<number> {
  if (!Number.isFinite(T) || T <= 0) return invalidTemperature("radiationEnergy", "J/m^3");
  return {
    status: "outside-domain",
    quantityId: "radiationEnergy",
    unit: "J/m^3",
    condition: "classical-total-diverges",
    domainKind: "physical",
    reason: "the classical allocation assigns unbounded total energy",
  };
}

/** Mean resonator energy E_bar = k_B * T = (R/N) * T. */
export function meanResonatorEnergy(
  T: number,
  set: ConstantSet,
): Readonly<{
  status: "value";
  quantityId: "meanResonatorEnergy";
  unit: "J";
  value: number;
  valueEv: number;
  linearRepresentable: true;
  ratioToFreeMoleculeKineticEnergy: number;
}> | RadiationOutsideDomain {
  if (!Number.isFinite(T) || T <= 0) return invalidTemperature("meanResonatorEnergy", "J");
  const kB = thermalConstantSI(set, { read: constantValue, thermal: thermalConstant });
  const energyJoules = kB * T;
  if (energyJoules === 0) {
    return {
      status: "outside-domain", quantityId: "meanResonatorEnergy", unit: "J",
      condition: "resonator-energy-underflow", domainKind: "numerical",
      reason: "The mean energy is positive but too small to represent in joules.",
    };
  }
  const energyEv = (kB / JOULES_PER_EV) * T;

  return {
    status: "value",
    quantityId: "meanResonatorEnergy",
    unit: "J",
    value: energyJoules,
    valueEv: energyEv,
    linearRepresentable: true,
    ratioToFreeMoleculeKineticEnergy: 2 / 3, // E_bar / (3/2 * k_B * T) = 2/3
  };
}

/**
 * Classical mode allocation for LQ-02 modes.
 * Mode "lq-02:1904" is symbolic unless revealCoefficient is true.
 */
export function classicalModeAllocation(
  mode: string,
  nuCutoff: CyclicFrequency | number,
  T: number,
  set: ConstantSet,
  options: { revealCoefficient?: boolean } = {},
): RadiationResult<number> {
  const quantityId = "radiationEnergy";
  const unit = "J/m^3";

  if (mode === "lq-02:1904") {
    if (!options.revealCoefficient) {
      return {
        status: "symbolic",
        quantityId,
        unit,
        expressionRef: "eq-lq-02-1904-mode-allocation",
        unspecifiedSymbols: ["universalGasConstantPerMolecule", "boltzmannConstant"],
      };
    }
    const res = classicalCutoffEnergyDensity(nuCutoff, T, set);
    if (res.status !== "value") return res;
    return {
      ...res,
      historicalStatus: "parallel-work-1905",
    };
  }

  if (mode === "standard" || mode === "lq-02:1905") {
    return classicalCutoffEnergyDensity(nuCutoff, T, set);
  }

  return {
    status: "outside-domain",
    quantityId,
    unit,
    condition: "unknown-mode",
    domainKind: "input",
    reason: `Unknown mode "${mode}".`,
  };
}
