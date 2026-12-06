"use client";

import { useId, useState } from "react";
import type { CurvePredictionMetadata } from "../../content/schemas/curvePrediction.ts";
import { bm05PredictionCurves } from "../../experiments/bm05/prediction.ts";
import type { PredictionChoice } from "../../experiments/predict/predictState.ts";
import type { AcceptedSnapshot } from "../../experiments/store/instanceStore.ts";
import { PredictOverlay } from "./PredictOverlay.tsx";
import { display, identity } from "./presentation.ts";

/** A prediction is fixed; switching the comparison projects a different accepted output only. */
export function WalkPrediction({
  snapshot,
  choice,
  axes,
  onClear,
}: {
  snapshot: AcceptedSnapshot;
  choice: PredictionChoice;
  axes: CurvePredictionMetadata;
  onClear(): void;
}) {
  const id = useId();
  const [comparison, setComparison] = useState<"model" | "ensemble">("model");
  const curves = bm05PredictionCurves(snapshot);
  const outsidePredictionRange =
    curves.kind === "curves"
      ? curves[comparison].filter(([, value]) => value < axes.y.min || value > axes.y.max).length
      : 0;
  return (
    <section {...identity(snapshot)} data-prediction-comparison="bm-05">
      {curves.kind === "unavailable" ? (
        <div className="notice">
          <p>{curves.reason} Your recorded prediction is unchanged.</p>
          <button type="button" className="secondary" onClick={onClear}>
            Clear comparison
          </button>
        </div>
      ) : (
        <>
          <label htmlFor={`${id}-comparison`}>Compare your prediction with</label>
          <select
            id={`${id}-comparison`}
            value={comparison}
            onChange={(event) =>
              setComparison(event.target.value === "ensemble" ? "ensemble" : "model")
            }
          >
            <option value="model">The model mean square</option>
            <option value="ensemble">The recorded ensemble mean square</option>
          </select>
          <p className="fine">
            Both comparisons use the same scale: {curves.referenceSteps} steps and the model’s mean
            square at that step, {display(curves.referenceMeanSquare, 1e12)} μm². The finite
            ensemble is not rescaled to make its last point match the model.
          </p>
          {outsidePredictionRange > 0 && (
            <p className="notice" data-growth-outside-range={outsidePredictionRange}>
              {outsidePredictionRange} accepted {comparison}{" "}
              {outsidePredictionRange === 1 ? "sample falls" : "samples fall"} outside the
              prediction’s vertical range of {axes.y.min} to {axes.y.max}. The plot is clipped to
              that range. Read the full accepted values in “Read model and ensemble values together”
              below; the axis limit is not their value.
            </p>
          )}
          <PredictOverlay
            choice={choice}
            predictionLabel="Recorded growth prediction"
            resultPoints={curves[comparison]}
            resultLabel={
              comparison === "model"
                ? "Accepted model mean square"
                : "Accepted ensemble mean square"
            }
            valueTargets={axes.valueTargets}
            xRange={[axes.x.min, axes.x.max]}
            yRange={[axes.y.min, axes.y.max]}
            xLabel="Step fraction"
            yLabel="Mean-square fraction"
            onClear={onClear}
          />
          <details>
            <summary>Read model and ensemble values together</summary>
            <table data-growth-comparison-table="">
              <caption>All accepted whole-step samples, before scaling the axes</caption>
              <thead>
                <tr>
                  <th scope="col">Steps</th>
                  <th scope="col">Model mean square (μm²)</th>
                  <th scope="col">Ensemble mean square (μm²)</th>
                </tr>
              </thead>
              <tbody>
                {curves.rows.map((row) => (
                  <tr key={row.steps} data-growth-step={row.steps}>
                    <th scope="row">{row.steps}</th>
                    <td data-model-mean-square={row.modelMeanSquare}>
                      {display(row.modelMeanSquare, 1e12)}
                    </td>
                    <td data-ensemble-mean-square={row.ensembleMeanSquare}>
                      {display(row.ensembleMeanSquare, 1e12)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
          <p className="fine">
            The plot joins accepted whole-step samples; it does not add states between jumps.
            Numerical prediction targets are guesses about the trend, not extra sampled states. The
            ensemble is a finite synthetic sample, so its mean square fluctuates around the model.
            Changing settings updates only the accepted comparison; your original prediction stays
            until you clear it.
          </p>
        </>
      )}
    </section>
  );
}
