import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { load } from "js-yaml";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { HistoricalModeAllocationLab } from "../../components/lab/HistoricalModeAllocationLab.tsx";
import { createLq02Session, LQ02_OUTPUTS } from "../../experiments/lq02/owner.ts";
import { DEFAULT_LQ02_INPUTS } from "../../experiments/lq02/session.ts";
import {
  installPredictPersistence,
  REMEMBERS_NOTHING,
} from "../../experiments/predict/predictPersistence.ts";
import Lq02ClarificationView from "../../experiments/views/lq02View.tsx";
import { createWeaveEvaluator } from "../../experiments/weave/evaluate.ts";
import { checkPointerVoice } from "../../experiments/weave/pointerVoice.ts";
import { createSessionWeave, weaveOutputs } from "../../experiments/weave/sessionSource.ts";
import { validateWeavePredicate } from "../../experiments/weave/validate.ts";
import { installDom, uninstallDom } from "../../testing/reactDom.ts";
import { LQ02_READER_WEAVE as binding } from "./modeAllocationPassages.ts";

const finiteId = "lq02-s1-finite-range";
const limitId = "lq02-s1-unbounded-total";

test("the declared comparisons resolve in both editions and use the published outputs", () => {
  const content = new URL("../../../content/", import.meta.url);
  const manifest = load(readFileSync(new URL("experiments/lq-02.yaml", content), "utf8")) as {
    weavePredicates: string[];
  };
  const translations = readdirSync(new URL("translation-units/light-quanta/", content));
  expect(binding.predicates.map((p) => p.id)).toEqual(manifest.weavePredicates);
  for (const predicate of binding.predicates) {
    const target = binding.passages[predicate.id]?.sentenceId;
    assert.ok(target);
    const block = target.replace(/-s\d+$/, "");
    const source = load(
      readFileSync(new URL(`source-blocks/light-quanta/${block}.yaml`, content), "utf8"),
    ) as { sentenceSpans: { id: string }[] };
    expect(translations.some((file) => file.endsWith(`-${target}.yaml`))).toBe(true);
    expect(
      validateWeavePredicate(predicate, {
        instrumentOutputIds: new Set(Object.keys(LQ02_OUTPUTS)),
        resolvableTargetIds: new Set(source.sentenceSpans.map((span) => span.id)),
      }),
    ).toEqual(predicate);
    expect(checkPointerVoice(predicate)).toEqual([]);
  }
});

test("finite-range measurements and the owner's analytic divergence have independent evidence", () => {
  const session = createLq02Session("cutoff-source-test");
  const weave = createSessionWeave(session, binding);
  const normal = weave.getSnapshot();
  assert.ok(normal.kind === "ready");
  const outputs = weaveOutputs(normal.accepted);
  const energy = outputs.energyUpToCutoff?.value;
  const wider = outputs.tenfoldWidenedEnergy?.value;
  assert.ok(typeof energy === "number" && typeof wider === "number");
  expect(wider / energy).toBeCloseTo(1000, 10);
  expect(normal.derived.flags[finiteId]?.lit).toBe(true);
  expect(normal.derived.flags[limitId]?.lit).toBe(true);
  for (const reason of ["energy-beyond-number-range", undefined]) {
    const flags = createWeaveEvaluator(binding.predicates).evaluate({
      runId: "test",
      snapshotVersion: 1,
      refused: false,
      outputs: {
        ...outputs,
        classicalTotal: {
          quantityId: "classicalTotal",
          status: "outside-domain",
          ...(reason === undefined ? {} : { outsideDomainCondition: reason }),
        },
      },
    }).flags;
    expect(flags[finiteId]?.lit).toBe(true);
    expect(flags[limitId]?.lit).toBe(false);
  }
  expect(session.apply({ ...DEFAULT_LQ02_INPUTS, nuCutoff: 1e200 }).kind).toBe("accepted");
  const overflow = weave.getSnapshot();
  assert.ok(overflow.kind === "ready");
  expect(overflow.derived.flags[finiteId]?.lit).toBe(false);
  expect(overflow.derived.flags[limitId]?.lit).toBe(true);
  expect(renderToStaticMarkup(<HistoricalModeAllocationLab />)).not.toContain("data-result-weave");
});

test("a paper follows accepted readings, gates predictions, and clears a refused form", async () => {
  await installDom();
  installPredictPersistence(REMEMBERS_NOTHING);
  window.history.replaceState(null, "", "/papers/light-quanta/s1/");
  const main = document.createElement("main");
  const host = document.createElement("div");
  main.innerHTML =
    '<span class="source-sentence" data-sentence-id="s1-p5-s3">Source sentence</span><span class="translation-unit" data-translation-unit-id="s1-p5-s2">Translation</span>';
  const [finite, limit] = main.children;
  assert.ok(finite && limit);
  main.append(host);
  document.body.append(main);
  const root = createRoot(host);
  async function click(label: string) {
    const button = [...host.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === label,
    );
    assert.ok(button, label);
    await act(async () => button.click());
  }
  try {
    await act(async () =>
      root.render(
        <Lq02ClarificationView
          instanceId="reader-mode-allocation"
          mode={null}
          presentation="standard"
        />,
      ),
    );
    const panel = host.querySelector<HTMLDetailsElement>("[data-result-weave]");
    assert.ok(panel);
    await act(async () => {
      panel.open = true;
      panel.dispatchEvent(new Event("toggle"));
    });
    expect(panel.closest("[data-predict-response]")?.getAttribute("data-predict-response")).toBe(
      "awaiting",
    );
    expect(finite.hasAttribute("data-live-weave-owner")).toBe(false);
    await click("Skip prediction");
    expect(finite.getAttribute("data-live-weave-meaning")).toBe("quantity-compared");
    expect(limit.getAttribute("data-live-weave-meaning")).toBe("outside-selected-domain");
    expect(
      panel.querySelector('[href="/papers/light-quanta/view/german/#s1-p5-s2"]'),
    ).not.toBeNull();
    expect(
      panel.querySelector('[href="/papers/light-quanta/view/english/#s1-p5-s3"]'),
    ).not.toBeNull();
    await click("Widen tenfold");
    const before = panel
      .querySelector("[data-weave-snapshot]")
      ?.getAttribute("data-weave-snapshot");
    expect(panel.querySelector('[data-weave-context="nuCutoff"]')?.textContent).toContain(
      "1000000000000000",
    );
    await click("Remove the upper limit");
    expect(panel.querySelector("[data-weave-snapshot]")?.getAttribute("data-weave-snapshot")).toBe(
      before,
    );
    expect(panel.querySelector(`[data-weave-row="${limitId}"]`)?.textContent).toContain(
      "classical allocation assigns unbounded total energy",
    );
    const input = host.querySelector<HTMLInputElement>('input[id$="-nuc"]');
    assert.ok(input);
    const key = Object.keys(input).find((field) => field.startsWith("__reactProps$"));
    assert.ok(key);
    const handlers = (input as unknown as Record<string, { onChange: (event: unknown) => void }>)[
      key
    ];
    assert.ok(handlers);
    await act(async () => {
      input.value = "0";
      handlers.onChange({ target: input });
    });
    expect(finite.hasAttribute("data-live-weave-owner")).toBe(true);
    const form = input.closest("form");
    assert.ok(form);
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(finite.hasAttribute("data-live-weave-owner")).toBe(false);
    expect(limit.hasAttribute("data-live-weave-owner")).toBe(false);
    await click("Widen tenfold");
    expect(finite.hasAttribute("data-live-weave-owner")).toBe(true);
  } finally {
    await act(async () => root.unmount());
    installPredictPersistence(REMEMBERS_NOTHING);
    await uninstallDom();
  }
});
