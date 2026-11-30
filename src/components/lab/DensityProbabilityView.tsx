"use client";

import { type ReactNode, useEffect, useId, useState } from "react";
import type { BM06_PROBABILITY_BIN_COUNTS } from "../../experiments/bm06/definition.ts";
import type { AcceptedSnapshot } from "../../experiments/store/instanceStore.ts";
import { array, display, identity, result } from "./presentation.ts";

/** Two readings of one accepted distribution. View changes never issue a scientific command. */
export function DensityProbabilityView({
  snapshot,
  children,
}: {
  snapshot: AcceptedSnapshot;
  children: ReactNode;
}) {
  const id = useId();
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<"density" | "probability">("density");
  const [count, setCount] = useState<(typeof BM06_PROBABILITY_BIN_COUNTS)[number]>(8);
  useEffect(() => setReady(true), []);
  const edges = array(snapshot, `binEdges${count}`);
  const probabilities = array(snapshot, `binProbabilities${count}`);
  const rows = Array.from({ length: probabilities.length }, (_, index) => ({
    lower: edges.at(index),
    upper: edges.at(index + 1),
    probability: probabilities.at(index),
  }));
  const left = edges.at(0);
  const right = edges.at(edges.length - 1);
  const width = edges.at(1) - left;
  const peak = Math.max(...rows.map((row) => row.probability));
  const point = result(snapshot, "probabilityDensity").status === "analytic-limit";

  return (
    <section
      {...identity(snapshot)}
      aria-label="Density and interval probability"
      data-density-probability
    >
      {ready && (
        <div className="input-field">
          <label htmlFor={`${id}-view`}>Read the distribution as</label>
          <select
            id={`${id}-view`}
            value={view}
            onChange={(event) => {
              if (event.target.value === "density" || event.target.value === "probability")
                setView(event.target.value);
            }}
          >
            <option value="density">Probability density</option>
            <option value="probability">Probability in equal bins</option>
          </select>
        </div>
      )}
      <div hidden={ready && view !== "density"}>{children}</div>
      <details
        open={ready && view === "probability"}
        hidden={ready && view !== "probability"}
        data-bin-probabilities
      >
        <summary>Read exact probabilities in equal displacement bins</summary>
        <p>
          A density height is measured per unit length. Each bar here is a dimensionless
          probability: the area of the density over that bin, computed by the same probability owner
          as the selected interval. Changing bin width changes the question, not the underlying
          distribution.
        </p>
        {ready && (
          <div className="input-field">
            <label htmlFor={`${id}-bins`}>Bin width</label>
            <select
              id={`${id}-bins`}
              value={count}
              onChange={(event) => {
                const next = Number(event.target.value);
                if (next === 8 || next === 16 || next === 32) setCount(next);
              }}
            >
              <option value={8}>{point ? "1 μm" : "One RMS distance"} (8 bins)</option>
              <option value={16}>{point ? "0.5 μm" : "Half an RMS distance"} (16 bins)</option>
              <option value={32}>
                {point ? "0.25 μm" : "A quarter of an RMS distance"} (32 bins)
              </option>
            </select>
          </div>
        )}
        <p data-bin-width>
          Each bin is {display(width, 1e6)} μm wide.
          {point
            ? " At the starting instant, all probability belongs to the bin containing zero. The 1 μm drawing scale is not a nonzero RMS displacement."
            : " The picture extends four RMS distances on either side of zero. Its bars exclude the probability in the tails beyond the picture and are not rescaled to add up to one."}
        </p>
        <figure className="plot">
          <svg
            viewBox="0 0 300 260"
            role="img"
            aria-label="Probability in equal displacement bins; every bin's endpoints and probability follow in the table."
          >
            <text x="38" y="20">
              Probability per bin
            </text>
            <text x="38" y="43">
              {display(peak, 100)}%
            </text>
            <line className="axis" x1="38" x2="278" y1="205" y2="205" />
            {rows.map((row) => (
              <rect
                key={row.lower}
                className="area"
                x={38 + (240 * (row.lower - left)) / (right - left)}
                y={205 - (150 * row.probability) / peak}
                width={240 / count}
                height={(150 * row.probability) / peak}
                stroke="currentColor"
                strokeWidth="1"
                data-bin-probability={row.probability}
              />
            ))}
            <text x="38" y="226" textAnchor="middle">
              {display(left, 1e6)}
            </text>
            <text x="158" y="226" textAnchor="middle">
              0
            </text>
            <text x="278" y="226" textAnchor="middle">
              {display(right, 1e6)}
            </text>
            <text x="158" y="250" textAnchor="middle">
              Signed displacement (μm)
            </text>
          </svg>
          <figcaption>
            {point
              ? "The unit-height bar is the probability of an interval. It is not a finite density at the starting point."
              : "Bar height is probability, not density. Narrower bins contain less probability even though the density curve stays the same. The vertical scale is labelled separately for each width."}
          </figcaption>
        </figure>
        <details>
          <summary>Read all {count} bin probabilities</summary>
          <div className="table-scroll">
            <table {...identity(snapshot)}>
              <caption>Accepted probabilities for disjoint displacement bins</caption>
              <thead>
                <tr>
                  <th scope="col">Lower limit (μm)</th>
                  <th scope="col">Upper limit (μm)</th>
                  <th scope="col">Probability</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.lower}>
                    <th scope="row">{display(row.lower, 1e6)}</th>
                    <td>{display(row.upper, 1e6)}</td>
                    <td>{display(row.probability, 100)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        <p className="fine">
          Bins include their lower endpoint and exclude their upper endpoint; the last includes
          both. At time zero this puts the point at zero in exactly one bin. The independently
          selected interval above includes both endpoints, so either closed interval ending or
          starting at zero contains the point.
        </p>
      </details>
    </section>
  );
}
