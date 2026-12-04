import { constantValue, getConstantSet } from "../../physics/reference/constants.ts";
import { conditionalMolecularNumberInterval } from "../../physics/reference/inference/identifiability.ts";
import {
  estimateSummaryStatistics,
  identifiabilityFamily,
  invertToMolecularNumber,
  summaryChiSquareInterval,
} from "../../physics/reference/inference.ts";
import { inferMolecularDimensions } from "../../physics/reference/molecularDimensions.ts";
import {
  avogadroFromPlanckConstants,
  MODERN_AVOGADRO,
} from "../../physics/reference/radiation/avogadro.ts";
import { ExperimentRuntimeError } from "../refusal.ts";
import { throwApplyFailure } from "../results/applyFailure.ts";
import { refusalSentence } from "../results/refusalSentence.ts";
import type { ResultPayload, ScientificResult } from "../results/types.ts";
import {
  createInstanceStore,
  type OutputContract,
  type ParameterClass,
} from "../store/instanceStore.ts";
import { avogadroBasis } from "./basis.ts";
import {
  AVOGADRO_DEFAULTS,
  type AvogadroParameters,
  refuseAvogadro,
  validateAvogadroParameters,
} from "./definition.ts";

const lightQuantaPrinted = getConstantSet("einstein-1905-light-quanta-printed");

function scalar(
  quantityId: string,
  unit: string,
  ownerId: string,
  payload: ResultPayload,
): ScientificResult {
  return Object.freeze({
    quantityId,
    unit,
    ownerId,
    semanticKind: "avogadro-comparison",
    ...payload,
  });
}
const outside = (reason: string): ResultPayload =>
  Object.freeze({
    status: "outside-domain",
    condition: "inference-not-admitted",
    domainKind: "model",
    reason,
    boundary: Object.freeze({ alternativeModel: "the detailed Brownian inference laboratory" }),
  });

/** Composition only: the radiation, inference and companion owners supply the laws. */
export function evaluateAvogadro(input: unknown) {
  const checked = validateAvogadroParameters(input);
  if (checked.kind !== "accepted") return checked;
  const p = checked.parameters;
  // Only R is used from this set. In particular, the historical estimate of N is NOT an input
  // to either inverse problem. Radiation keeps its own, explicitly historical constant set.
  const constants = getConstantSet(avogadroBasis(p).setId);
  const R = constantValue(constants, "molarGasConstant").value;
  const output: ScientificResult[] = [];
  // N is inversely proportional to alpha with the printed set's other inputs held fixed: a
  // sensitivity comparison of the historical reconstruction, never an observed measurement.
  const radiation = avogadroFromPlanckConstants(lightQuantaPrinted);
  output.push(
    scalar("radiationNumber", "mol^-1", "radiation", {
      status: "value",
      value: radiation.avogadroConstant / p.alphaScale,
    }),
  );
  output.push(
    scalar("definedNumber", "mol^-1", "radiation", { status: "value", value: MODERN_AVOGADRO }),
  );

  const summary = estimateSummaryStatistics({
    meanSquareDisplacement: p.meanSquareUm2 * 1e-12,
    observationInterval: p.observationSeconds,
    independentCoordinateCount: p.coordinateCount,
  });
  let brownian: ResultPayload = outside(
    "The supplied summary is not admitted by the inference owner.",
  );
  let product: ResultPayload = brownian;
  if (p.independentModel === 0) {
    brownian = outside(
      "Noise, blur, drift, overlap or censoring need their own observation model. No independent-increment interval is supplied.",
    );
    product = brownian;
  } else if (summary.kind === "accepted") {
    const family = identifiabilityFamily(
      {
        D: summary.data.dHat,
        T: p.temperature,
        eta: p.viscosityMpaS * 1e-3,
        radiusRange: [p.radiusUm * 1e-6, p.radiusUm * 2e-6],
        synthetic: false,
      },
      constants,
    );
    if (family.kind === "accepted") product = { status: "value", value: family.data.product };
    if (p.radiusKnown === 0) {
      brownian = {
        status: "underdetermined",
        compatibleFamily:
          "a N = RT/(6 pi eta D). Doubling the radius halves the compatible molecular number.",
        neededInformation: Object.freeze(["An independently established particle radius."]),
      };
    } else {
      const interval = summaryChiSquareInterval(summary.data, 0.05);
      if (interval.kind === "accepted") {
        const inverse = invertToMolecularNumber(
          {
            T: p.temperature,
            eta: p.viscosityMpaS * 1e-3,
            a: p.radiusUm * 1e-6,
            radiusProvenance: "independently-declared",
            dHat: summary.data.dHat,
            interval: interval.data,
            synthetic: false,
          },
          constants,
        );
        if (inverse.kind === "accepted") {
          let molecularInterval = inverse.data.interval;
          if (p.radiusInterval === 1) {
            const combined = conditionalMolecularNumberInterval(
              {
                // For the admitted known-zero-drift model, the summary mean square gives the
                // unbiased D estimate and the independent coordinate count gives q. No raw
                // trajectory, fitted drift, latent generating radius or extra sample is invented.
                estimate: {
                  unbiasedDHat: summary.data.dHat,
                  q: p.coordinateCount,
                  estimatorId: "summary-statistic",
                },
                T: p.temperature,
                eta: p.viscosityMpaS * 1e-3,
                alpha: 0.05,
                synthetic: false,
                radiusProvenance: "independently-declared",
                radius: {
                  value: p.radiusUm * 1e-6,
                  interval: {
                    lower: p.radiusLowerUm * 1e-6,
                    upper: p.radiusUpperUm * 1e-6,
                    coverage: p.radiusCoveragePercent / 100,
                  },
                  provenance:
                    "Reader-declared interval for an illustrative tracer radius; no measured calibration dataset is asserted.",
                },
              },
              constants,
            );
            // A requested confidence procedure that the owner cannot admit must leave every
            // previously accepted route intact. In particular, never relabel 95% radius coverage
            // as the 97.5% marginal coverage required for this two-interval Bonferroni allocation.
            if (combined.kind === "no-value") return refuseAvogadro(combined.reason);
            if (combined.kind === "outcome") return combined;
            if (combined.kind === "refused")
              return Object.freeze({
                ...combined,
                reason: refusalSentence(combined.refusal),
              });
            molecularInterval = combined.data;
          }
          brownian = {
            status: "value",
            value: inverse.data.estimate,
            uncertainty: Object.freeze({
              kind: "statistical-interval",
              lower: molecularInterval.lower,
              upper: molecularInterval.upper,
              coverage: molecularInterval.coverage,
              sampleSize: p.coordinateCount,
              method:
                p.radiusInterval === 1
                  ? "Independent Gaussian coordinate increments, known zero drift; Bonferroni union bound across diffusion and the declared radius interval. Coverage is conditional on the declared marginal coverage; temperature, viscosity, selected gas constant, timing and calibration are held exact."
                  : "Independent Gaussian coordinate increments, known zero drift; exact auxiliary inputs; conditional 95% chi-square interval.",
            }),
          };
        } else if (inverse.kind === "no-value") brownian = outside(inverse.reason);
      }
    }
  }
  output.push(scalar("brownianNumber", "mol^-1", "diffusion-inference", brownian));
  output.push(scalar("brownianRadiusProduct", "m/mol", "diffusion-inference", product));
  const companion = inferMolecularDimensions({
    temperature: p.temperature,
    viscosity: p.viscosityMpaS * 1e-3,
    diffusion: p.soluteDiffusionUm2S * 1e-12,
    molarConcentration: p.molarConcentration,
    specificViscosity: p.specificViscosity,
    gasConstant: R,
    viscosityCoefficient: p.coefficient === 1 ? 1 : 2.5,
  });
  output.push(
    companion.radius,
    companion.molecularNumber,
    companion.radiusTimesMolecularNumber,
    companion.volumeFraction,
  );
  return Object.freeze({
    kind: "accepted" as const,
    parameters: p,
    outputs: Object.freeze(output),
  });
}

/**
 * ONE SITE FOR `publication-refused`, BECAUSE IT IS ONE CONDITION (am-muyh).
 *
 * The store's publish decision was checked in two places, on opening and inside apply(), and each threw
 * its own `publication-refused`. That put one code at two sites, and the refusal ratchet credits a code
 * only where EVERY site carrying it is cited: both were therefore uncredited and the lane was red while
 * the guard was, in substance, tested.
 *
 * Collapsing them is the fix rather than citing two lines. The condition is identical -- the instance
 * store declined to publish an accepted snapshot -- and a second copy of the sentence is a second place
 * for it to drift.
 */
function publishedOrRefused(decision: Readonly<{ accepted: boolean; reason?: string }>): void {
  if (!decision.accepted)
    throw new ExperimentRuntimeError(
      "publication-refused",
      `Avogadro publication refused: ${decision.reason}`,
      "avogadro",
    );
}

export function createAvogadroSession(
  instanceId: string,
  initialParameters: AvogadroParameters = AVOGADRO_DEFAULTS,
) {
  const initial = evaluateAvogadro(initialParameters);
  if (initial.kind === "outcome") throwApplyFailure(initial);
  if (initial.kind !== "accepted")
    throw new ExperimentRuntimeError("parameters-rejected", initial.reason, "avogadro");
  const acceptedInitialParameters = initial.parameters;
  const classes: Record<string, ParameterClass> = Object.fromEntries(
    Object.keys(AVOGADRO_DEFAULTS).map((key) => [key, "input"]),
  );
  const outputs: Record<string, OutputContract> = Object.fromEntries(
    initial.outputs.map((r) => [
      r.quantityId,
      {
        unit: r.unit,
        semanticKind: r.semanticKind,
        ownerId: r.ownerId,
        statuses: Object.freeze(["value", "outside-domain", "underdetermined"] as const),
      },
    ]),
  );
  const store = createInstanceStore({
    experimentId: "avogadro-lab",
    instanceId,
    initialParameters: initial.parameters,
    parameterClasses: classes,
    outputs,
    allowPartial: true,
  });
  const first = store.publish({
    ...store.issue("setup-change"),
    stepIndex: 0,
    simulationTime: 0,
    final: true,
    outputs: initial.outputs,
  });
  publishedOrRefused(first);
  const serverSnapshot = store.getSnapshot();
  function apply(input: unknown, newRun = false) {
    // A refused draft never relabels old numbers or leaves a pending revision.
    const evaluated = evaluateAvogadro(input);
    if (evaluated.kind !== "accepted") return evaluated;
    // The diff below reads keys from Object.entries, so they arrive typed as `string`. Both sides
    // of this union are object types with no index signature, and indexing them with a string is
    // what TS7053 refuses. Annotating the binding as a read-only bag says what the diff actually
    // does - compare values by identity, key by key - without asserting which keys exist, which a
    // cast at the index site would have done silently.
    const previous: Readonly<Record<string, unknown>> =
      store.getSnapshot().accepted?.parameters ?? acceptedInitialParameters;
    const changed = Object.fromEntries(
      Object.entries(evaluated.parameters).filter(
        ([key, value]) => !Object.is(previous[key], value),
      ),
    );
    if (newRun || Object.keys(changed).length) {
      const decision = store.publish({
        ...store.issue("setup-change", changed),
        stepIndex: 0,
        simulationTime: 0,
        final: true,
        outputs: evaluated.outputs,
      });
      publishedOrRefused(decision);
    }
    return Object.freeze({ kind: "accepted" as const, parameters: evaluated.parameters });
  }

  return Object.freeze({
    getSnapshot: store.getSnapshot,
    getServerSnapshot: () => serverSnapshot,
    subscribe: store.subscribe,
    exportCheckpoint: store.exportCheckpoint,
    restoreCheckpoint: store.restoreCheckpoint,
    acceptedParameters: (): AvogadroParameters =>
      (store.getSnapshot().accepted?.parameters as AvogadroParameters | undefined) ??
      acceptedInitialParameters,
    apply: (input: unknown) => apply(input),
    startNewRun: (input: unknown) => apply(input, true),
    /** The contract this store enforces, for deriving the execution label (am-inst-execution-labels-5ywv). */
    outputContracts: outputs,
  });
}
