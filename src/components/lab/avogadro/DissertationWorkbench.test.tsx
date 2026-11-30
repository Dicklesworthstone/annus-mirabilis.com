import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import AvogadroPage from "../../../app/lab/avogadro-lab/page.tsx";
import { DISSERTATION_SOURCES } from "../../../discovery/connections/dissertationHistorical.ts";

test("the served Avogadro page contains both independent historical choices, all four results, and the underlying printings", () => {
  const html = renderToStaticMarkup(<AvogadroPage />);
  const workbench = html.slice(html.indexOf('id="dissertation-reconstruction"'));
  expect(workbench).toContain('name="dissertation-observations"');
  expect(workbench).toContain('name="dissertation-coefficient"');
  for (const [data, coefficient, radius, number, explanation] of [
    ["main", "1", "0.98058 nm", "2.1212", "rounded products"],
    ["main", "2.5", "0.62017 nm", "3.3539", "counterfactual"],
    ["supplement", "1", "0.78 nm", "4.15", "printed results"],
    ["supplement", "2.5", "0.49332 nm", "6.5617", "gives no radius"],
  ] as const) {
    const start = `<section data-observations="${data}" data-coefficient="${coefficient}">`;
    expect(workbench).toContain(start);
    const selected = workbench.split(start)[1]?.split("</section>")[0] ?? "";
    expect(selected).toContain(radius);
    expect(selected).toContain(`${number} × 10²³ mol⁻¹`);
    expect(selected).toContain(explanation);
  }
  const { dissertation, correction } = DISSERTATION_SOURCES;
  for (const href of [
    dissertation.viscosityHref,
    dissertation.inversionHref,
    dissertation.mainHref,
    dissertation.supplementHref,
    correction.href,
  ])
    expect(workbench).toContain(`href="${href}"`);
  expect(workbench).toContain("0.98 cm³");
  expect(workbench).toContain("0.61 cm³");
});
