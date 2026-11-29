import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, StrictMode } from "react";
import type { Root } from "react-dom/client";
import { SpectrumLab } from "../../components/lab/lq03/SpectrumLab.tsx";
import { EntropyWorkbenchLab } from "../../components/lab/lq04/EntropyWorkbenchLab.tsx";
import { FluorescenceLab } from "../../components/lab/lq07/FluorescenceLab.tsx";
import { LorentzMapLab } from "../../components/lab/sr04/LorentzMapLab.tsx";
import sourceDigests from "../../generated/lab-source-digests.json";
import entropyExample from "../../generated/lq04-example.json";
import type { LabReference } from "../../reader/stack/stackStore.ts";
import { TestLogger } from "../../testing/log/logger.ts";
import { installDom, uninstallDom } from "../../testing/reactDom.ts";
import { LQ03_DEFAULTS } from "../lq03/definition.ts";
import { evaluateLq03 } from "../lq03/session.ts";
import { LQ07_DEFAULTS } from "../lq07/definition.ts";
import { SR04_DEFAULTS } from "../sr04/definition.ts";
import { evaluateSr04 } from "../sr04/session.ts";
import type { ReaderCheckpointArchive } from "./readerCheckpoint.ts";
import { RetainedSessionProvider } from "./retainedSession.tsx";
import { createSessionRetention, type SessionRetention } from "./sessionRetention.ts";

let root: Root;
let container: HTMLElement;
let cache: SessionRetention;
let reference: LabReference | null;
const report = (value: LabReference) => {
  reference = value;
};
const logger = new TestLogger("core-laboratory-reader-return");
afterAll(() => logger.flush());
type CoreLabId = "lq-03" | "lq-04" | "lq-07" | "sr-04";

beforeEach(async () => {
  await installDom();
  container = document.createElement("div");
  document.body.append(container);
  const { createRoot } = await import("react-dom/client");
  root = createRoot(container);
  cache = createSessionRetention({ maxIdleSessions: 0 });
  reference = null;
});
afterEach(async () => {
  await act(async () => root.unmount());
  cache.dispose();
  await uninstallDom();
});

function instrument(id: CoreLabId) {
  switch (id) {
    case "lq-03":
      return (
        <SpectrumLab
          instanceId="reader-lab"
          restoreFromLocation={false}
          example={{
            parameters: LQ03_DEFAULTS,
            evaluation: evaluateLq03(LQ03_DEFAULTS),
            sourceDigest: sourceDigests[id],
          }}
        />
      );
    case "lq-04":
      return (
        <EntropyWorkbenchLab
          instanceId="reader-lab"
          restoreFromLocation={false}
          example={entropyExample}
        />
      );
    case "lq-07":
      return (
        <FluorescenceLab
          instanceId="reader-lab"
          restoreFromLocation={false}
          example={{
            parameters: LQ07_DEFAULTS,
            sourceDigest: sourceDigests[id],
            results: [],
            stepIndex: 0,
            simulationTime: 0,
          }}
        />
      );
    case "sr-04":
      return (
        <LorentzMapLab
          instanceId="reader-lab"
          restoreFromLocation={false}
          example={{
            parameters: SR04_DEFAULTS,
            evaluation: evaluateSr04(SR04_DEFAULTS),
            sourceDigest: sourceDigests[id],
          }}
        />
      );
  }
}

async function render(id: CoreLabId) {
  await act(async () => {
    root.render(
      <StrictMode>
        <RetainedSessionProvider
          cache={cache}
          placementKey={`/paper/passage/${id}`}
          instanceId="reader-lab"
          previous={reference}
          onReference={report}
        >
          {instrument(id)}
        </RetainedSessionProvider>
      </StrictMode>,
    );
  });
}

function archived(): ReaderCheckpointArchive {
  if (!reference?.compactTape)
    throw new Error("The mounted laboratory did not archive its accepted result.");
  return JSON.parse(reference.compactTape);
}

async function recreateDocument(id: CoreLabId) {
  await act(async () => root.render(null));
  expect(cache.size()).toBe(0);
  cache.dispose();
  cache = createSessionRetention({ maxIdleSessions: 0 });
  await render(id);
}

describe("real core laboratories restore their reader archives", () => {
  test("the spectrum restores its accepted wavelength presentation with legacy SI settings", async () => {
    await render("lq-03");
    const original = archived();
    const coordinate = container.querySelector<HTMLSelectElement>('select[name="coordinate"]');
    if (!coordinate) throw new Error("The spectrum coordinate control is missing.");
    await act(async () => {
      coordinate.value = "wavelength";
      coordinate.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const saved = archived();
    expect(saved.checkpoint.accepted.parameters.coordinate).toBe("wavelength");
    expect(saved.checkpoint.accepted.parameters).not.toHaveProperty("constantSetId");
    expect(saved.checkpoint.accepted.runId).toBe(original.checkpoint.accepted.runId);
    expect(saved.checkpoint.accepted.revisions.input).toBe(
      original.checkpoint.accepted.revisions.input,
    );
    await recreateDocument("lq-03");
    expect(archived().checkpoint).toEqual(saved.checkpoint);
    expect(container.querySelector<HTMLSelectElement>('select[name="coordinate"]')?.value).toBe(
      "wavelength",
    );
    expect(container.querySelector("[data-lab-return-notice]")?.textContent).toContain(
      "Restored the recorded accepted experiment",
    );
    logger.log({
      testId: "spectrum-real-reader-return",
      beadId: "am-read-return-stack-oxa",
      instrumentId: "lq-03",
      runId: saved.checkpoint.accepted.runId,
      outcome: "passed",
      message:
        "The spectrum restores its accepted wavelength presentation, scientific outputs and legacy SI parameter shape after eviction.",
    });
  });

  test("the entropy workbench restores a changed volume comparison under its original run", async () => {
    await render("lq-04");
    const original = archived();
    const double = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent?.trim() === "Double",
    );
    if (!double) throw new Error("The entropy volume-ratio preset is missing.");
    await act(async () => double.click());
    const saved = archived();
    expect(saved.checkpoint.accepted.parameters.volumeRatio).toBe(2);
    expect(saved.checkpoint.accepted.runId).toBe(original.checkpoint.accepted.runId);
    expect(saved.checkpoint.accepted.outputs).not.toEqual(original.checkpoint.accepted.outputs);
    await recreateDocument("lq-04");
    expect(archived().checkpoint).toEqual(saved.checkpoint);
    expect(container.querySelector<HTMLInputElement>('input[id$="-ratio"]')?.value).toBe("2");
    expect(container.querySelector("[data-lab-return-notice]")?.textContent).toContain(
      "Restored the recorded accepted experiment",
    );
    logger.log({
      testId: "entropy-real-reader-return",
      beadId: "am-read-return-stack-oxa",
      instrumentId: "lq-04",
      runId: saved.checkpoint.accepted.runId,
      outcome: "passed",
      message:
        "The entropy workbench restores the accepted double-volume comparison, its scientific result and its form under the same physical run.",
    });
  });

  test("fluorescence restores a non-emitting accepted experiment and its form after eviction", async () => {
    await render("lq-07");
    const initial = archived();
    const preset = container.querySelectorAll<HTMLButtonElement>(".lq07-try button")[1];
    if (!preset) throw new Error("The fluorescence transition preset is missing.");
    await act(async () => preset.click());
    const saved = archived();
    expect(saved.checkpoint.accepted.parameters.nu2).not.toBe(
      initial.checkpoint.accepted.parameters.nu2,
    );
    expect(
      saved.checkpoint.accepted.outputs
        .map((output) => JSON.parse(output))
        .find((output) => output.quantityId === "emittedRate").status,
    ).toBe("not-applicable");
    await recreateDocument("lq-07");
    expect(archived().checkpoint).toEqual(saved.checkpoint);
    expect(container.querySelector<HTMLInputElement>('input[id$="-nu2"]')?.value).toBe(
      String(saved.checkpoint.accepted.parameters.nu2),
    );
    expect(container.querySelector("[data-lab-return-notice]")?.textContent).toContain(
      "Restored the recorded accepted experiment",
    );
    expect(
      container.querySelector("[data-instrument-id='lq-07']")?.getAttribute("data-run-id"),
    ).toBe(saved.checkpoint.accepted.runId);
    logger.log({
      testId: "fluorescence-real-reader-return",
      beadId: "am-read-return-stack-oxa",
      instrumentId: "lq-07",
      runId: saved.checkpoint.accepted.runId,
      outcome: "passed",
      message:
        "The actual fluorescence component archives a changed transition, loses its live owner and restores the same result and form.",
    });
  });

  test("a refused fluorescence form keeps its archived result and visibly marks the previous settings", async () => {
    await render("lq-07");
    const accepted = archived().checkpoint;
    const frequency = container.querySelector<HTMLInputElement>('input[id$="-nu1"]');
    const form = frequency?.closest("form");
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (!frequency || !form || !setValue) throw new Error("The fluorescence form is missing.");
    await act(async () => {
      setValue.call(frequency, "-1");
      frequency.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.textContent).toContain("Unapplied parameter edits.");
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('[data-apply-failure="refused"]')).not.toBeNull();
    expect(container.querySelector('[data-currency-state="refused"]')).not.toBeNull();
    expect(archived().checkpoint).toEqual(accepted);
    await recreateDocument("lq-07");
    expect(container.querySelector<HTMLInputElement>('input[id$="-nu1"]')?.value).toBe(
      String(accepted.accepted.parameters.nu1),
    );
    expect(container.querySelector('[data-apply-failure="refused"]')).toBeNull();
    expect(archived().checkpoint).toEqual(accepted);
  });

  test("the Lorentz construction restores a candidate test and its accepted run lineage", async () => {
    await render("sr-04");
    const original = archived();
    const constraintLabel = [...container.querySelectorAll("label")].find((element) =>
      element.textContent?.includes("Right-moving light stays at c"),
    );
    const constraint = constraintLabel?.querySelector<HTMLInputElement>("input");
    if (!constraint) throw new Error("The Lorentz light-constraint control is missing.");
    await act(async () => constraint.click());
    const constrained = archived();
    expect(constrained.checkpoint.accepted.runId).toBe(original.checkpoint.accepted.runId);
    expect(constrained.checkpoint.accepted.revisions.estimator).toBeGreaterThan(
      original.checkpoint.accepted.revisions.estimator,
    );
    const label = [...container.querySelectorAll("label")].find((element) =>
      element.textContent?.includes("Test this candidate against"),
    );
    const candidate = label?.querySelector<HTMLInputElement>("input");
    if (!candidate) throw new Error("The Lorentz candidate control is missing.");
    await act(async () => candidate.click());
    const saved = archived();
    expect(saved.checkpoint.accepted.parameters.testCandidate).toBe(true);
    expect(saved.checkpoint.accepted.parameters.enabledConstraints).toBe("right-moving-light");
    expect(saved.checkpoint.accepted.runId).not.toBe(original.checkpoint.accepted.runId);
    expect(saved.checkpoint.accepted.parentRunId).toBe(original.checkpoint.accepted.runId);
    expect(saved.checkpoint.accepted.revisions.input).toBeGreaterThan(
      original.checkpoint.accepted.revisions.input,
    );
    await recreateDocument("sr-04");
    expect(archived().checkpoint).toEqual(saved.checkpoint);
    const restoredLabel = [...container.querySelectorAll("label")].find((element) =>
      element.textContent?.includes("Test this candidate against"),
    );
    expect(restoredLabel?.querySelector<HTMLInputElement>("input")?.checked).toBe(true);
    expect(container.querySelector("[data-lab-return-notice]")?.textContent).toContain(
      "Restored the recorded accepted experiment",
    );
    logger.log({
      testId: "lorentz-construction-real-reader-return",
      beadId: "am-read-return-stack-oxa",
      instrumentId: "sr-04",
      runId: saved.checkpoint.accepted.runId,
      outcome: "passed",
      message:
        "The actual Lorentz component restores the candidate residuals, form and accepted run lineage after losing its live owner.",
    });
  });
});
