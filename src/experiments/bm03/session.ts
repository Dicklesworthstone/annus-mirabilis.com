import { getConstantSet } from "../../physics/reference/constants.ts";
import {
  configurationFactorRatio,
  configurationVolumeTerm,
  type FactorRatio,
  lockedClusterPressure,
  type RouteAEvaluation,
} from "../../physics/reference/diffusion.ts";
import type { ScientificResult } from "../results/types.ts";
import { createCalculationSession, rejectCalculation } from "../store/calculationSession.ts";
import type { AcceptedSnapshot, ExperimentView, PublishedResult } from "../store/instanceStore.ts";
import { BM03_CLASSES, BM03_DEFAULTS, BM03_OUTPUTS, type Bm03Parameters } from "./definition.ts";
import { validateBm03Parameters } from "./parameters.ts";

export type Bm03Evaluation = Readonly<{
  factorRatio: FactorRatio | RouteAEvaluation;
  deltaF: RouteAEvaluation;
  pressure: RouteAEvaluation;
  lockedClusterPressure: RouteAEvaluation;
  volumeIndependentFactor: ScientificResult;
  momentumIntegrals: ScientificResult;
  freeEnergyOffset: ScientificResult;
  log10Exponent: number;
  naturalLogExponent: number;
  exactDecimalString?: string;
}>;

/** The plot, table and source comparison share this one accepted evaluation. */
export type Bm03ExperimentView = ExperimentView &
  Readonly<{
    accepted: AcceptedSnapshot;
    evaluation: Bm03Evaluation;
  }>;

export function evaluateBm03(
  parameters: Bm03Parameters = BM03_DEFAULTS,
  constantSetId = "modern-si-2019",
): Bm03Evaluation {
  const set = getConstantSet(constantSetId);
  const V0_m3 = parameters.V0 * 1e-18;
  const V_m3 = V0_m3 * parameters.volumeRatio;
  const T = parameters.T;
  const Np = parameters.Np;
  const ratioStr = String(parameters.volumeRatio);

  const lockedRes = lockedClusterPressure(V_m3, T, set);
  const lockedEval = "locked" in lockedRes ? lockedRes.locked : (lockedRes as RouteAEvaluation);
  const independentOutside =
    "independent" in lockedRes ? lockedRes.independent : (lockedRes as RouteAEvaluation);

  if (parameters.model === "locked-cluster") {
    const factorRatio = configurationFactorRatio(1, ratioStr);
    const clusterVolume = configurationVolumeTerm({ Np: 1, V: V_m3, V0: V0_m3, T }, set);
    const clusterDifference = "deltaF" in clusterVolume ? clusterVolume.deltaF : clusterVolume;
    const deltaF: RouteAEvaluation = {
      ...clusterDifference,
      result:
        parameters.volumeRatio === 1 && clusterDifference.result.status === "value"
          ? { ...clusterDifference.result, value: 0 }
          : clusterDifference.result,
      modelIdentity: "locked-cluster",
    };

    const ln = Math.log(parameters.volumeRatio);
    const log10 = ln / Math.LN10;

    return Object.freeze({
      factorRatio,
      deltaF,
      pressure: independentOutside,
      lockedClusterPressure: lockedEval,
      volumeIndependentFactor: {
        quantityId: "freeEnergy",
        unit: "1",
        semanticKind: "volume-independent-integral",
        ownerId: "diffusion.configurationVolumeTerm",
        status: "symbolic" as const,
        expressionRef: "configuration-factor-J",
        unspecifiedSymbols: ["J"],
      },
      momentumIntegrals: {
        quantityId: "freeEnergy",
        unit: "1",
        semanticKind: "momentum-integrals-factor",
        ownerId: "diffusion.configurationVolumeTerm",
        status: "symbolic" as const,
        expressionRef: "momentum-integrals",
        unspecifiedSymbols: ["p"],
      },
      freeEnergyOffset: {
        quantityId: "freeEnergy",
        unit: "J",
        semanticKind: "constant-free-energy-offset",
        ownerId: "diffusion.configurationVolumeTerm",
        status: "symbolic" as const,
        expressionRef: "free-energy-offset",
        unspecifiedSymbols: ["F0"],
      },
      log10Exponent: log10,
      naturalLogExponent: ln,
      ...("decimal" in factorRatio && factorRatio.decimal !== undefined
        ? { exactDecimalString: factorRatio.decimal }
        : {}),
    });
  }

  // Independent particles model
  const termRes = configurationVolumeTerm({ Np, V: V_m3, V0: V0_m3, T }, set);
  const factorRatio = configurationFactorRatio(Np, ratioStr);

  const deltaF: RouteAEvaluation =
    "deltaF" in termRes
      ? parameters.volumeRatio === 1
        ? {
            ...termRes.deltaF,
            result: { ...termRes.deltaF.result, status: "value", value: 0 },
          }
        : termRes.deltaF
      : (termRes as RouteAEvaluation);

  const pressure: RouteAEvaluation =
    "pressure" in termRes ? termRes.pressure : (termRes as RouteAEvaluation);

  const volumeIndependentFactor: ScientificResult =
    "volumeIndependentFactor" in termRes
      ? termRes.volumeIndependentFactor
      : {
          quantityId: "freeEnergy",
          unit: "1",
          semanticKind: "volume-independent-integral",
          ownerId: "diffusion.configurationVolumeTerm",
          status: "symbolic" as const,
          expressionRef: "configuration-factor-J",
          unspecifiedSymbols: ["J"],
        };

  const momentumIntegrals: ScientificResult =
    "momentumIntegrals" in termRes
      ? termRes.momentumIntegrals
      : {
          quantityId: "freeEnergy",
          unit: "1",
          semanticKind: "momentum-integrals-factor",
          ownerId: "diffusion.configurationVolumeTerm",
          status: "symbolic" as const,
          expressionRef: "momentum-integrals",
          unspecifiedSymbols: ["p"],
        };

  const freeEnergyOffset: ScientificResult =
    "freeEnergyOffset" in termRes
      ? termRes.freeEnergyOffset
      : {
          quantityId: "freeEnergy",
          unit: "J",
          semanticKind: "constant-free-energy-offset",
          ownerId: "diffusion.configurationVolumeTerm",
          status: "symbolic" as const,
          expressionRef: "free-energy-offset",
          unspecifiedSymbols: ["F0"],
        };

  const ln = "ln" in factorRatio ? factorRatio.ln : Np * Math.log(parameters.volumeRatio);
  const log10 = "log10" in factorRatio ? factorRatio.log10 : ln / Math.LN10;

  return Object.freeze({
    factorRatio,
    deltaF,
    pressure,
    lockedClusterPressure: lockedEval,
    volumeIndependentFactor,
    momentumIntegrals,
    freeEnergyOffset,
    log10Exponent: log10,
    naturalLogExponent: ln,
    ...("decimal" in factorRatio && factorRatio.decimal !== undefined
      ? { exactDecimalString: factorRatio.decimal }
      : {}),
  });
}

export type PreparedBm03Example = Readonly<{
  parameters: Bm03Parameters;
  evaluation: Bm03Evaluation;
  sourceDigest: string;
}>;

export function buildBm03Snapshot(
  instanceId: string,
  runId: string,
  parameters: Bm03Parameters,
  inputRevision = 1,
  actionIndex = 0,
  parentRunId: string | null = null,
): AcceptedSnapshot {
  const evaluation = evaluateBm03(parameters);
  return snapshotFromEvaluation(
    instanceId,
    runId,
    parameters,
    inputRevision,
    actionIndex,
    parentRunId,
    evaluation,
  );
}

/** The scalar publication and the reader's detailed calculation share one result projection. */
function snapshotOutputs(
  evaluation: Bm03Evaluation,
): readonly (PublishedResult & ScientificResult)[] {
  function publish(
    id: keyof typeof BM03_OUTPUTS,
    result: ScientificResult,
  ): PublishedResult & ScientificResult {
    const contract = BM03_OUTPUTS[id];
    const output = {
      ...result,
      quantityId: id,
      unit: contract.unit,
      semanticKind: contract.semanticKind,
      ownerId: contract.ownerId,
    };
    if (output.status !== "value") return Object.freeze(output);
    // This algebraic instrument publishes scalar readings. A mutable owner buffer cannot
    // masquerade as the result store's protected NumericView.
    if (typeof output.value !== "number")
      rejectCalculation("BM-03 requires scalar numeric results.");
    return Object.freeze({ ...output, value: output.value });
  }
  const ratio = evaluation.factorRatio;
  const factorIdentity = {
    quantityId: "factorRatio",
    unit: "1",
    semanticKind: "volume-arrangement-ratio",
    ownerId: "diffusion.configurationFactorRatio",
  };
  const factorResult: ScientificResult =
    "representableDouble" in ratio
      ? ratio.representableDouble !== null
        ? { ...factorIdentity, status: "value", value: ratio.representableDouble }
        : {
            ...factorIdentity,
            status: "outside-domain",
            condition: "binary64-range",
            domainKind: "numerical",
            reason:
              "The arrangement ratio cannot be represented as a normal finite binary64 number; its separately labelled logarithms remain available.",
            boundary: {
              alternativeModel:
                "Use the logarithmic representation of the same configuration model.",
            },
          }
      : ratio.result;

  return Object.freeze([
    publish("factorRatio", factorResult),
    publish("logFactorRatio", {
      ...factorIdentity,
      status: "value",
      value: evaluation.naturalLogExponent,
    }),
    publish("log10FactorRatio", {
      ...factorIdentity,
      status: "value",
      value: evaluation.log10Exponent,
    }),
    publish("deltaF", evaluation.deltaF.result),
    publish("pressure", evaluation.pressure.result),
    publish("lockedClusterPressure", evaluation.lockedClusterPressure.result),
    publish("volumeIndependentFactor", evaluation.volumeIndependentFactor),
    publish("momentumIntegrals", evaluation.momentumIntegrals),
    publish("freeEnergyOffset", evaluation.freeEnergyOffset),
  ]);
}

function snapshotFromEvaluation(
  instanceId: string,
  runId: string,
  parameters: Bm03Parameters,
  inputRevision: number,
  actionIndex: number,
  parentRunId: string | null,
  evaluation: Bm03Evaluation,
): AcceptedSnapshot {
  const outputs = snapshotOutputs(evaluation);

  return Object.freeze({
    experimentId: "bm-03",
    instanceId,
    runId,
    parentRunId,
    actionIndex,
    revisions: {
      input: inputRevision,
      observer: 0,
      measurement: 0,
      estimator: 0,
    },
    parameters: Object.freeze({ ...parameters }),
    stepIndex: 0,
    simulationTime: 0,
    final: true,
    snapshotVersion: inputRevision,
    outputs: Object.freeze(outputs),
  });
}

export function createBm03Session(
  instanceId = "bm03-default",
  initialParameters: Bm03Parameters = BM03_DEFAULTS,
) {
  // Step and notation only describe the accepted calculation. They must not rerun its physics,
  // even though their complete parameter record still travels with a checkpoint and its tape.
  let calculationParameters: Bm03Parameters | undefined;
  let calculation: Bm03Evaluation | undefined;
  const physicalKeys = Object.keys(BM03_CLASSES).filter(
    (key) => BM03_CLASSES[key as keyof Bm03Parameters] === "input",
  ) as (keyof Bm03Parameters)[];
  const session = createCalculationSession({
    experimentId: "bm-03",
    instanceId,
    initialParameters,
    parameterClasses: BM03_CLASSES,
    outputs: BM03_OUTPUTS,
    validate: validateBm03Parameters,
    evaluate(parameters) {
      if (
        calculation &&
        calculationParameters &&
        physicalKeys.every((key) => Object.is(calculationParameters?.[key], parameters[key]))
      )
        return calculation;
      calculation = evaluateBm03(parameters);
      calculationParameters = parameters;
      return calculation;
    },
    results: snapshotOutputs,
  });
  const views = new WeakMap<ExperimentView, Bm03ExperimentView>();
  let refusedView: Bm03ExperimentView | null = null;
  const listeners = new Set<() => void>();
  const subscriptions = new Set<() => void>();
  function project(view = session.getSnapshot()): Bm03ExperimentView {
    const cached = views.get(view);
    if (cached) return cached;
    if (!view.accepted) rejectCalculation("BM-03: no accepted configuration calculation.");
    const projected = Object.freeze({
      ...view,
      accepted: view.accepted,
      evaluation: session.getCalculation(),
    });
    views.set(view, projected);
    return projected;
  }
  const serverView = project(session.getServerSnapshot());

  function apply(input: unknown, newRun = false) {
    const validated = validateBm03Parameters(input);
    if (validated.kind === "refused") {
      refusedView = Object.freeze({ ...project(), status: "refused", refusal: validated.refusal });
      for (const listener of listeners) listener();
      return validated;
    }
    if (validated.kind !== "accepted") return validated;
    refusedView = null;
    return newRun ? session.startNewRun(validated.data) : session.apply(validated.data);
  }

  return Object.freeze({
    ...session,
    subscribe(callback: () => void) {
      listeners.add(callback);
      const unsubscribe = session.subscribe(callback);
      subscriptions.add(unsubscribe);
      return () => {
        listeners.delete(callback);
        subscriptions.delete(unsubscribe);
        unsubscribe();
      };
    },
    getSnapshot: (): Bm03ExperimentView => refusedView ?? project(),
    // Archive restoration replaces the live view; React's server example stays the build's point.
    getServerSnapshot: (): Bm03ExperimentView => serverView,
    evaluate: evaluateBm03,
    apply: (input: unknown) => apply(input),
    startNewRun: (input: unknown) => apply(input, true),
    restoreCheckpoint(input: unknown) {
      const previousRefusal = refusedView;
      refusedView = null;
      const restored = session.restoreCheckpoint(input);
      if (restored.kind !== "restored") refusedView = previousRefusal;
      return restored;
    },
    disconnect() {
      listeners.clear();
      for (const unsubscribe of subscriptions) unsubscribe();
      subscriptions.clear();
      session.disconnect();
    },
    defaults: BM03_DEFAULTS,
  });
}
