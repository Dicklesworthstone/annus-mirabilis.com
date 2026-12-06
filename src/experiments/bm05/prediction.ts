import type { AcceptedSnapshot } from "../store/instanceStore.ts";
import type { SketchPoint } from "../tapes/schema.ts";

export const BM05_GROWTH_PROMPT = "bm-05-predict-mean-square-growth";

export type Bm05GrowthRow = Readonly<{
  steps: number;
  modelMeanSquare: number;
  ensembleMeanSquare: number;
  stepFraction: number;
  modelFraction: number;
  ensembleFraction: number;
}>;

export type Bm05PredictionCurves =
  | Readonly<{
      kind: "curves";
      referenceSteps: number;
      referenceMeanSquare: number;
      model: readonly SketchPoint[];
      ensemble: readonly SketchPoint[];
      rows: readonly Bm05GrowthRow[];
    }>
  | Readonly<{ kind: "unavailable"; reason: string }>;

/**
 * Project the accepted comparison history. Both curves use the model's final mean square as
 * their common scale: scaling the ensemble by its own endpoint would hide sampling variation.
 * No intermediate steps, model values or sampled walker positions are generated here.
 */
export function bm05PredictionCurves(snapshot: AcceptedSnapshot): Bm05PredictionCurves {
  const steps = snapshot.outputs.find((output) => output.quantityId === "comparisonSteps");
  const model = snapshot.outputs.find((output) => output.quantityId === "comparisonModelMsd");
  const ensemble = snapshot.outputs.find((output) => output.quantityId === "comparisonSampleMsd");
  if (
    steps?.status !== "value" ||
    typeof steps.value === "number" ||
    model?.status !== "value" ||
    typeof model.value === "number" ||
    ensemble?.status !== "value" ||
    typeof ensemble.value === "number" ||
    steps.value.length !== model.value.length ||
    steps.value.length !== ensemble.value.length
  )
    return {
      kind: "unavailable",
      reason: "This accepted result has no matching whole-step comparison samples.",
    };
  if (steps.value.length < 2)
    return {
      kind: "unavailable",
      reason:
        "This recording has fewer than two comparison steps. Record at least sixteen steps to compare growth; no extra states are invented between jumps.",
    };
  const referenceSteps = steps.value.at(steps.value.length - 1);
  const referenceMeanSquare = model.value.at(model.value.length - 1);
  if (
    !Number.isSafeInteger(referenceSteps) ||
    referenceSteps <= 0 ||
    !Number.isFinite(referenceMeanSquare) ||
    referenceMeanSquare <= 0
  )
    return {
      kind: "unavailable",
      reason: "The accepted comparison has no positive finite reference scale.",
    };
  const rows: Bm05GrowthRow[] = [];
  for (let index = 0; index < steps.value.length; index++) {
    const step = steps.value.at(index);
    const modelMeanSquare = model.value.at(index);
    const ensembleMeanSquare = ensemble.value.at(index);
    if (
      !Number.isSafeInteger(step) ||
      step <= 0 ||
      (index > 0 && step <= steps.value.at(index - 1)) ||
      !Number.isFinite(modelMeanSquare) ||
      modelMeanSquare < 0 ||
      !Number.isFinite(ensembleMeanSquare) ||
      ensembleMeanSquare < 0
    )
      return {
        kind: "unavailable",
        reason: "The accepted comparison cannot be represented as ordered finite samples.",
      };
    const stepFraction = step / referenceSteps;
    const modelFraction = modelMeanSquare / referenceMeanSquare;
    const ensembleFraction = ensembleMeanSquare / referenceMeanSquare;
    if (!Number.isFinite(modelFraction) || !Number.isFinite(ensembleFraction))
      return {
        kind: "unavailable",
        reason: "The accepted samples cannot be represented on the comparison axes.",
      };
    rows.push({
      steps: step,
      modelMeanSquare,
      ensembleMeanSquare,
      stepFraction,
      modelFraction,
      ensembleFraction,
    });
  }
  return {
    kind: "curves",
    referenceSteps,
    referenceMeanSquare,
    model: rows.map((row): SketchPoint => [row.stepFraction, row.modelFraction]),
    ensemble: rows.map((row): SketchPoint => [row.stepFraction, row.ensembleFraction]),
    rows,
  };
}
