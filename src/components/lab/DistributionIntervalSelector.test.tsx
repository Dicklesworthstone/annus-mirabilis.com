import { afterEach, beforeEach, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import {
  brownianReplayFixture,
  brownianReplayLaboratory,
} from "../../testing/brownianGroupReplayHarness.ts";
import { createContainer, installDom, uninstallDom } from "../../testing/reactDom.ts";
import { BrownianLab } from "./BrownianLab.tsx";

// Real BM-06 host, evaluator and session. Only worker delivery timing and DOM geometry are
// controlled: happy-dom has no layout engine and cannot produce trusted pointer events.
const fixture = await brownianReplayFixture();
let root: Root | null = null;
let lab: ReturnType<typeof brownianReplayLaboratory> | undefined;

beforeEach(async () => {
  await installDom({ intersections: "visible" });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  lab?.disconnect();
  lab = undefined;
  await uninstallDom();
});

async function mount(options: Parameters<typeof brownianReplayLaboratory>[1] = {}) {
  const laboratory = brownianReplayLaboratory(fixture, options);
  lab = laboratory;
  window.history.replaceState({}, "", "/lab/bm-06/");
  root = createRoot(createContainer());
  await act(async () =>
    root?.render(
      <BrownianLab
        example={fixture.density}
        workerFactory={laboratory.inputs.workerFactories[1]}
      />,
    ),
  );
  await click("Skip prediction");
  return laboratory;
}

async function until(ready: () => boolean) {
  const deadline = Date.now() + 10000;
  while (!ready()) {
    assert.ok(Date.now() < deadline, "The real spreading laboratory must finish its action.");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 2)));
  }
}

function page(): HTMLElement {
  const found = document.querySelector<HTMLElement>('.laboratory[data-instrument-id="bm-06"]');
  assert.ok(found);
  return found;
}

function output(): number {
  const value = page().querySelector('[data-output="intervalProbability"]');
  assert.ok(value);
  return Number.parseFloat(value.textContent ?? "");
}

function field(name: string): HTMLInputElement {
  const found = document.querySelector<HTMLInputElement>(`form input[name="${name}"]`);
  assert.ok(found);
  return found;
}

function handle(endpoint: "lower" | "upper"): SVGGElement {
  const found = document.querySelector<SVGGElement>(`[data-interval-handle="${endpoint}"]`);
  assert.ok(found);
  return found;
}

function reactProps(element: Element): Record<string, (event: unknown) => void> {
  const key = Object.keys(element).find((item) => item.startsWith("__reactProps$"));
  assert.ok(key);
  const props = (element as unknown as Record<string, Record<string, (event: unknown) => void>>)[
    key
  ];
  assert.ok(props);
  return props;
}

async function edit(name: string, value: string) {
  const change = reactProps(field(name)).onChange;
  assert.ok(change);
  await act(async () => change({ target: { value } }));
}

async function click(label: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent === label,
  );
  assert.ok(button, `Missing button: ${label}`);
  await act(async () => button.click());
}

async function key(endpoint: "lower" | "upper", value: string, shiftKey = false) {
  const target = handle(endpoint);
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: value, shiftKey, bubbles: true }));
  });
}

async function pointer(
  endpoint: "lower" | "upper",
  action: "Down" | "Move" | "Up" | "Cancel" | "LostPointerCapture",
  clientX: number,
  pointerId = 1,
) {
  const target = handle(endpoint);
  const svg = target.ownerSVGElement;
  assert.ok(svg);
  Object.defineProperty(svg, "getBoundingClientRect", {
    configurable: true,
    value: () => ({ left: 0, width: 300 }),
  });
  const listener =
    reactProps(target)[
      action === "LostPointerCapture" ? "onLostPointerCapture" : `onPointer${action}`
    ];
  assert.ok(listener);
  await act(async () =>
    listener({ currentTarget: target, clientX, pointerId, button: 0, preventDefault() {} }),
  );
}

function shade() {
  const rect = document.querySelector(".lab-results figure.plot clipPath rect");
  return rect?.outerHTML;
}

test("the static worked example keeps its density and values without inert plot handles", () => {
  const html = renderToStaticMarkup(<BrownianLab example={fixture.density} />);
  expect(html).toContain("Displacement probability density");
  expect(html).toContain("intervalProbability");
  expect(html).not.toContain("data-interval-handle");
  expect(html).not.toContain("Apply interval");
});

test("drag edits only the shared form, then accepts one owner-backed interval on release", async () => {
  const laboratory = await mount({ densityHold: () => true });
  const initialProbability = output();
  const initialShade = shade();
  const run = page().getAttribute("data-run-id");
  const revision = page().getAttribute("data-accepted-input-revision");
  await pointer("lower", "Down", 125);
  await pointer("lower", "Move", 158);
  expect(field("lower").value).toBe("0");
  expect(laboratory.requests()).toBe(0);
  expect(output()).toBe(initialProbability);
  expect(shade()).toBe(initialShade);

  await pointer("lower", "Up", 158);
  await until(() => laboratory.density[0]?.results.length === 1);
  expect(laboratory.requests()).toBe(1);
  expect(page().getAttribute("data-pending")).toBe("true");
  expect(output()).toBe(initialProbability);
  expect(shade()).toBe(initialShade);
  await act(async () => laboratory.density[0]?.release());
  await until(() => page().getAttribute("data-pending") === "false");
  // The density is symmetric: [0, a] holds half the probability of [-a, a].
  expect(output()).toBeCloseTo(initialProbability / 2, 2);
  expect(shade()).not.toBe(initialShade);
  expect(page().getAttribute("data-run-id")).toBe(run);
  expect(page().getAttribute("data-accepted-input-revision")).toBe(revision);
  expect(page().getAttribute("data-accepted-measurement-revision")).toBe("1");
});

test("crossing endpoints is refused, without a swapped interval or a worker request", async () => {
  const laboratory = await mount();
  const original = output();
  const initialShade = shade();
  await pointer("lower", "Down", 125);
  await pointer("lower", "Move", 270);
  await pointer("lower", "Up", 270);
  expect(Number(field("lower").value)).toBeGreaterThan(Number(field("upper").value));
  expect(handle("lower").getAttribute("aria-invalid")).toBe("true");
  expect(document.querySelector("[data-interval-draft-invalid]")).not.toBeNull();
  expect(page().querySelector('[data-apply-failure="refused"]')).not.toBeNull();
  expect(laboratory.requests()).toBe(0);
  expect(output()).toBe(original);
  expect(shade()).toBe(initialShade);
});

test("pointer cancellation and release outside the plotted range restore the pre-drag draft", async () => {
  const laboratory = await mount();
  await edit("lower", "-0.2500");
  for (const reason of ["Cancel", "LostPointerCapture", "Up"] as const) {
    await pointer("lower", "Down", 150);
    await pointer("lower", "Move", 158);
    expect(field("lower").value).toBe("0");
    await pointer("lower", reason, 299);
    expect(field("lower").value).toBe("-0.2500");
    expect(laboratory.requests()).toBe(0);
  }
});

test("a second pointer cannot steal or cancel the active interval gesture", async () => {
  const laboratory = await mount();
  await pointer("lower", "Down", 125, 1);
  await pointer("lower", "Move", 158, 1);
  await pointer("upper", "Down", 200, 2);
  await pointer("upper", "Move", 250, 2);
  await pointer("upper", "Cancel", 250, 2);
  expect(field("lower").value).toBe("0");
  expect(field("upper").value).toBe("1");
  await pointer("lower", "Up", 158, 1);
  await until(() => laboratory.requests() === 1 && page().getAttribute("data-pending") === "false");
  expect(field("lower").value).toBe("0");
});

test("keyboard drafts, cancellation, and exact typed bounds use the same committed action", async () => {
  const laboratory = await mount();
  const original = output();
  const lower = field("lower").value;
  await key("lower", "ArrowRight");
  expect(Number(field("lower").value)).toBeGreaterThan(Number(lower));
  expect(laboratory.requests()).toBe(0);
  expect(output()).toBe(original);
  await key("lower", "Escape");
  expect(field("lower").value).toBe(lower);
  await edit("lower", "0");
  await act(async () => handle("lower").focus());
  await key("lower", "Enter");
  await until(() => laboratory.requests() === 1 && page().getAttribute("data-pending") === "false");
  expect(output()).toBeCloseTo(original / 2, 2);
  expect(document.activeElement).toBe(handle("lower"));
  await edit("lower", "");
  await click("Apply interval");
  expect(laboratory.requests()).toBe(1);
  expect(page().querySelector("[data-apply-failure]")?.textContent).toContain("enter a number");
  expect(output()).toBeCloseTo(original / 2, 2);
});

test("plot interval actions cannot apply or erase an unrelated uncommitted physical setting", async () => {
  const laboratory = await mount();
  await edit("T", "300");
  expect(handle("lower").getAttribute("aria-disabled")).toBe("true");
  await key("lower", "ArrowRight");
  await pointer("lower", "Down", 125);
  await pointer("lower", "Move", 158);
  await pointer("lower", "Up", 158);
  expect(field("T").value).toBe("300");
  expect(field("lower").value).toBe("-1");
  expect(laboratory.requests()).toBe(0);
});

test("the point distribution keeps its closed-interval rule and offscale inputs remain exact", async () => {
  const laboratory = await mount();
  await edit("t", "0");
  await click("Apply settings");
  await until(() => laboratory.requests() === 1 && page().getAttribute("data-pending") === "false");
  expect(output()).toBe(100);
  await edit("lower", "0");
  await edit("upper", "0");
  await click("Apply interval");
  await until(() => laboratory.requests() === 2 && page().getAttribute("data-pending") === "false");
  expect(output()).toBe(100);
  await edit("lower", "5");
  await edit("upper", "6");
  expect(handle("lower").getAttribute("data-interval-offscale")).toBe("");
  await key("upper", "Enter");
  await until(() => laboratory.requests() === 3 && page().getAttribute("data-pending") === "false");
  expect(output()).toBe(0);
  expect(field("lower").value).toBe("5");
  expect(field("upper").value).toBe("6");
  expect(page().textContent).not.toMatch(/NaN|Infinity/);
  expect(page().textContent).toContain("A point distribution, not an infinitely high bar");
});
