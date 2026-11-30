import type { AcceptedSnapshot } from "../../experiments/store/instanceStore.ts";
import { array, display, identity } from "./presentation.ts";

/** Draw both projections on the same physical axes from the accepted worker samples. */
export function RadialDensityComparison({ snapshot }: { snapshot: AcceptedSnapshot }) {
  const two = snapshot.outputs.find((item) => item.quantityId === "radialDensity2d");
  const three = snapshot.outputs.find((item) => item.quantityId === "radialDensity3d");
  if (two?.status === "analytic-limit" && three?.status === "analytic-limit")
    return <p>At the starting instant, both radii are exactly zero with probability one. Neither distance has a finite density curve.</p>;
  if (two?.status !== "value" || three?.status !== "value") return null;

  const radii = array(snapshot, "radialCoordinate");
  const planar = array(snapshot, "radialDensity2d");
  const spatial = array(snapshot, "radialDensity3d");
  const samples = Array.from({ length: radii.length }, (_, i) => ({
    radius: radii.at(i),
    planar: planar.at(i),
    spatial: spatial.at(i),
  }));
  const maxRadius = radii.at(radii.length - 1);
  const peak = Math.max(...samples.map((row) => Math.max(row.planar, row.spatial)));
  const points = (series: "planar" | "spatial") => samples.map((row) =>
    `${34 + 234 * (row.radius / maxRadius)},${167 - 115 * (row[series] / peak)}`
  ).join(" ");
  return (
    <div {...identity(snapshot)} data-view-id="radial-rings">
      <figure className="plot">
        <svg viewBox="0 0 300 212" role="img" aria-label="Radial probability density against distance. Both curves rise from zero. The peak lies farther out in three dimensions.">
          <text x="34" y="18">Density per µm</text>
          <text x="34" y="43">{display(peak, 1e-6)}</text>
          <line className="axis" x1="34" y1="52" x2="34" y2="167" />
          <line className="axis" x1="34" y1="167" x2="268" y2="167" />
          <polyline className="curve" fill="none" points={points("planar")} />
          <polyline className="curve" fill="none" strokeDasharray="6 4" points={points("spatial")} />
          <text x="34" y="184" textAnchor="middle">0</text>
          <text x="268" y="184" textAnchor="end">{display(maxRadius, 1e6)}</text>
          <text x="151" y="205" textAnchor="middle">Distance from start (µm)</text>
        </svg>
        <figcaption>
          The solid line follows distance in a plane. The dashed line follows distance in space.
          Area under either curve between two radii gives the probability of landing in that ring
          or shell. Both distributions extend beyond the plotted range.
        </figcaption>
      </figure>
      <details>
        <summary>Read both radial density curves as numbers</summary>
        <div className="table-scroll">
          <table>
            <caption>Radial density at each sampled distance</caption>
            <thead><tr>
              <th scope="col">Radius (µm)</th>
              <th scope="col">2D density (per µm)</th>
              <th scope="col">3D density (per µm)</th>
            </tr></thead>
            <tbody>{samples.map((row) => (
              <tr key={row.radius}>
                <th scope="row">{display(row.radius, 1e6)}</th>
                <td>{display(row.planar, 1e-6)}</td>
                <td>{display(row.spatial, 1e-6)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
