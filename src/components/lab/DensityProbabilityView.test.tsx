import { afterEach, beforeEach, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import {
  BM06_DEFAULTS,
  BM06_OUTPUTS,
  BM06_PARAMETER_CLASSES,
} from "../../experiments/bm06/definition.ts";
import { createInstanceStore } from "../../experiments/store/instanceStore.ts";
import {
  createContainer,
  installDom,
  removeContainer,
  uninstallDom,
} from "../../testing/reactDom.ts";
import { evaluateBm06 } from "../../workers/operations/bm06.ts";
import { DensityProbabilityView } from "./DensityProbabilityView.tsx";

async function accepted(t = 1) {
  const store = createInstanceStore({
    experimentId: "bm-06",
    instanceId: "density-bin-test",
    initialParameters: { ...BM06_DEFAULTS, t },
    parameterClasses: BM06_PARAMETER_CLASSES,
    outputs: BM06_OUTPUTS,
    allowPartial: true,
  });
  const token = store.issue("setup-change");
  const evaluated = await evaluateBm06(token.parameters);
  assert.equal(evaluated.kind, "accepted");
  expect(store.publish({ ...token, ...evaluated.data, final: true }).accepted).toBe(true);
  const snapshot = store.getSnapshot().accepted;
  assert.ok(snapshot);
  return { store, snapshot };
}

test("no-JavaScript readers retain both density and a real expandable exact-probability table", async () => {
  const { snapshot } = await accepted();
  const html = renderToStaticMarkup(
    <DensityProbabilityView snapshot={snapshot}>
      <p>The density drawing</p>
    </DensityProbabilityView>,
  );
  expect(html).toContain("The density drawing");
  expect(html).toContain("Read exact probabilities in equal displacement bins");
  expect(html).toContain("Accepted probabilities for disjoint displacement bins");
  expect(html).toContain("not rescaled to add up to one");
  expect(html).not.toContain("<select");
  expect(html).not.toContain("hidden=");
});

let container: HTMLElement;
let root: Root;
beforeEach(() => {
  installDom();
  container = createContainer();
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  removeContainer(container);
  await uninstallDom();
});

async function choose(index: number, value: string) {
  const select = container.querySelectorAll("select")[index];
  assert.ok(select);
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

test("switching representation and width reads accepted bins and issues no experiment request", async () => {
  const { store, snapshot } = await accepted();
  const initial = store.getSnapshot();
  await act(async () =>
    root.render(
      <DensityProbabilityView snapshot={snapshot}>
        <p data-density-drawing>The density drawing</p>
      </DensityProbabilityView>,
    ),
  );
  await choose(0, "probability");
  expect(container.querySelector("[data-density-drawing]")?.parentElement?.hidden).toBe(true);
  const panel = container.querySelector<HTMLDetailsElement>("[data-bin-probabilities]");
  expect(panel?.hidden).toBe(false);
  expect(panel?.open).toBe(true);
  const coarse = Number(
    container.querySelectorAll("[data-bin-probability]")[4]?.getAttribute("data-bin-probability"),
  );
  expect(coarse).toBeCloseTo(0.341344746068543, 12);
  await choose(1, "32");
  expect(container.querySelectorAll("[data-bin-probability]").length).toBe(32);
  const narrower = Number(
    container.querySelectorAll("[data-bin-probability]")[16]?.getAttribute("data-bin-probability"),
  );
  expect(narrower).toBeLessThan(coarse);
  expect(store.getSnapshot()).toBe(initial);
  await choose(0, "density");
  expect(container.querySelector("[data-density-drawing]")?.parentElement?.hidden).toBe(false);
  expect(store.getSnapshot()).toBe(initial);
});

test("the zero-time bin represents unit probability, never a finite or infinite density", async () => {
  const { snapshot } = await accepted(0);
  await act(async () =>
    root.render(
      <DensityProbabilityView snapshot={snapshot}>
        <p>Point distribution</p>
      </DensityProbabilityView>,
    ),
  );
  await choose(0, "probability");
  for (const count of [8, 16, 32]) {
    await choose(1, String(count));
    const values = [...container.querySelectorAll("[data-bin-probability]")].map((bar) =>
      Number(bar.getAttribute("data-bin-probability")),
    );
    expect(values.filter((probability) => probability === 1).length).toBe(1);
    expect(values.reduce((sum, probability) => sum + probability, 0)).toBe(1);
  }
  expect(container.textContent).toContain("It is not a finite density at the starting point");
  expect(container.textContent).toContain("1 μm drawing scale is not a nonzero RMS");
  expect(container.innerHTML).not.toMatch(/NaN|Infinity/);
});
