import {
  DISSERTATION_PRINTED as printed,
  DISSERTATION_RECONSTRUCTION as solved,
  DISSERTATION_SOURCES as sources,
} from "../../../discovery/connections/dissertationHistorical.ts";
import "./dissertationWorkbench.css";

const number = (value: number) => `${Number((value / 1e23).toPrecision(5))} × 10²³ mol⁻¹`;
const radius = (value: number) => `${Number((value * 1e9).toPrecision(5))} nm`;

/**
 * Both choices are native radio groups. The four finite cases are rendered at build time so the
 * comparison, including its counterfactual, also works with JavaScript disabled or in print.
 */
export function DissertationWorkbench() {
  const cases = [
    {
      observations: "main",
      coefficient: 1,
      title: "Reconstruct the main text",
      radius: solved.main.radius.value,
      count: solved.main.molecularNumber.value,
      interpretation: (
        <>
          Dividing the rounded products gives P². Its positive square root gives P, and dividing NP
          by that radius gives N. The page prints P = {radius(printed.main.radius)} and N ={" "}
          {number(printed.main.molecularNumber)}. The calculations here keep the difference caused
          by the printed precision.
        </>
      ),
    },
    {
      observations: "main",
      coefficient: 2.5,
      title: "Apply the later law to the original products",
      radius: solved.correctedMain.radius.value,
      count: solved.correctedMain.molecularNumber.value,
      interpretation: (
        <>
          This is a counterfactual. Only the coefficient changed. The 1911 paper applied its
          correction to the supplement, which had already replaced the observations.
        </>
      ),
    },
    {
      observations: "supplement",
      coefficient: 1,
      title: "Read the supplement’s published pair",
      radius: printed.supplement.radius,
      count: printed.supplement.molecularNumber,
      interpretation: (
        <>
          These two numbers are printed results from the changed observations. The page gives P as
          0.78 × 10⁻⁶ mm. Converting its unit gives the radius shown here.
        </>
      ),
    },
    {
      observations: "supplement",
      coefficient: 2.5,
      title: "Reconstruct the 1911 correction",
      radius: solved.correctedSupplement.radius.value,
      count: solved.correctedSupplement.molecularNumber.value,
      interpretation: (
        <>
          With the supplement’s observations fixed, N increases by √2.5 and P decreases by the same
          factor. The correction prints N = {number(printed.correction.molecularNumber)}. The radius
          here follows from the revised coefficient. The correction gives no radius.
        </>
      ),
    },
  ] as const;

  return (
    <section
      id="dissertation-reconstruction"
      className="reading page-flush dissertation-workbench"
      aria-labelledby="dissertation-title"
    >
      <h2 id="dissertation-title">What changed Einstein’s estimate of the molecular number?</h2>
      <p>
        First Einstein replaced the sugar-solution observations. Later he corrected the coefficient
        of the volume fraction in the viscosity law. Change either choice to see its effect on the
        molecular radius P and the number of molecules per gram-molecule N.
      </p>
      <div className="dissertation-choices">
        <fieldset>
          <legend>Which observations?</legend>
          <label>
            <input type="radio" name="dissertation-observations" value="main" defaultChecked /> Main
            text, dated 1905
          </label>
          <label>
            <input type="radio" name="dissertation-observations" value="supplement" /> January 1906
            supplement
          </label>
        </fieldset>
        <fieldset>
          <legend>Which coefficient of the volume fraction?</legend>
          <label>
            <input type="radio" name="dissertation-coefficient" value="1" defaultChecked /> 1, as
            originally printed
          </label>
          <label>
            <input type="radio" name="dissertation-coefficient" value="2.5" /> 2.5, corrected in
            1911
          </label>
        </fieldset>
      </div>
      <div aria-live="polite" aria-atomic="true">
        {cases.map((entry) => (
          <section
            key={entry.title}
            data-observations={entry.observations}
            data-coefficient={entry.coefficient}
          >
            <h3>{entry.title}</h3>
            <dl className="dissertation-results">
              <div>
                <dt>Molecular radius P</dt>
                <dd>{radius(entry.radius)}</dd>
              </div>
              <div>
                <dt>Molecular number N</dt>
                <dd>{number(entry.count)}</dd>
              </div>
            </dl>
            <p>{entry.interpretation}</p>
          </section>
        ))}
      </div>
      <div data-observations="main">
        <p>
          The main text prints NP = 2.08 × 10¹⁶ cm/mol and NP³ = 200 cm³/mol under the original law.
          Its viscosity information came from sugar solution at 20 °C. The diffusion measurement
          came from a ten-percent solution at 9.5 °C. Combining them assumes the radius stays the
          same at both temperatures and extends a dilute-solution calculation to that concentration.
        </p>
        <p>
          <a href={sources.dissertation.inversionHref}>Read the two equations on p. 304</a>
          {" · "}
          <a href={sources.dissertation.mainHref}>Check the printed products on p. 305</a>
        </p>
      </div>
      <div data-observations="supplement">
        <p>
          Thovert measured a diffusivity of 0.33 cm²/day at 18.5 °C in a 0.005 mol/litre solution.
          Hosking’s viscosity observations supplied an interpolated increment at that temperature.
          This reconstruction starts from the pair Einstein reported for those observations.
        </p>
        <p>
          <a href={sources.dissertation.supplementHref}>
            Read the supplement’s observations and results on p. 306
          </a>
        </p>
      </div>
      <details>
        <summary>Why does the coefficient change the inferred radius?</summary>
        <p>
          Einstein writes k for the viscosity of the solvent and k* for the solution. At fixed
          observations the ratio k*/k stays fixed. Replacing k*/k = 1 + φ by k*/k = 1 + 2.5φ divides
          the inferred volume fraction φ by 2.5. In the paper’s example, the hydrodynamic volume of
          one gram of dissolved sugar falls from 2.45 cm³ to 0.98 cm³. The same mass of solid sugar
          occupies 0.61 cm³.
        </p>
        <p>
          With the concentration fixed, NP³ scales with that volume fraction. The diffusion relation
          still fixes NP. Dividing the two products shows that P² falls by 2.5, which explains why
          the radius changes by a square root.
        </p>
        <p>
          <a href={sources.dissertation.viscosityHref}>
            Check the original viscosity example on p. 301
          </a>
          {" · "}
          <a href={sources.correction.href}>
            Read the corrected volume and molecular number on p. 592
          </a>
        </p>
      </details>
      <p className="fine">
        The printed values carry no experimental confidence intervals.{" "}
        <a href="/connections/#avogadro-dissertation">Work through the numerical questions</a>
        {" · "}
        <a href="/sources/molecular-dimensions/">Inspect both facsimile records</a>
      </p>
    </section>
  );
}
