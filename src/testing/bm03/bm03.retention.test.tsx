import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConfigurationLab } from "../../components/lab/bm03/ConfigurationLab.tsx";
import { BM03_DEFAULTS } from "../../experiments/bm03/definition.ts";
import { evaluateBm03 } from "../../experiments/bm03/session.ts";
import { RetainedSessionProvider } from "../../experiments/store/retainedSession.tsx";
import {
  createSessionRetention,
  type SessionRetention,
} from "../../experiments/store/sessionRetention.ts";
import sourceDigests from "../../generated/lab-source-digests.json";
import type { LabReference } from "../../reader/stack/stackStore.ts";
import { installDom, uninstallDom } from "../reactDom.ts";

let root: Root;
let container: HTMLElement;
let cache: SessionRetention;
let reference: LabReference | null;
const report = (next: LabReference) => {
  reference = next;
};
const example = {
  parameters: BM03_DEFAULTS,
  evaluation: evaluateBm03(BM03_DEFAULTS),
  sourceDigest: sourceDigests["bm-03"],
};

beforeEach(async () => {
  await installDom();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  cache = createSessionRetention();
  reference = null;
});
afterEach(async () => {
  await act(async () => root.unmount());
  cache.dispose();
  await uninstallDom();
});

function required<T extends Element>(selector: string): T {
  const element = container.querySelector<T>(selector);
  assert.ok(element, `The mounted laboratory must render ${selector}.`);
  return element;
}
type Handlers = { onChange?: (event: unknown) => void; onSubmit?: (event: unknown) => void };
function handlers(element: Element): Handlers {
  const key = Object.keys(required('input[name="Np"]')).find((name) =>
    name.startsWith("__reactProps$"),
  );
  assert.ok(key);
  const result = (element as unknown as Record<string, Handlers>)[key];
  assert.ok(result);
  return result;
}
async function editParticleCount(value: string) {
  const input = required<HTMLInputElement>('input[name="Np"]');
  const change = handlers(input).onChange;
  assert.ok(change);
  await act(async () => {
    input.value = value;
    change({ target: input, currentTarget: input });
  });
}
async function apply() {
  const submit = handlers(required('form[aria-label="Configuration integral settings"]')).onSubmit;
  assert.ok(submit);
  await act(async () => submit({ preventDefault() {} }));
}
async function render(sourceDigest = example.sourceDigest) {
  await act(async () =>
    root.render(
      <RetainedSessionProvider
        cache={cache}
        placementKey="/papers/brownian-motion/s2/configuration"
        instanceId="configuration-view"
        previous={reference}
        onReference={report}
      >
        <ConfigurationLab
          instanceId="configuration-view"
          example={{ ...example, sourceDigest }}
          restoreFromLocation={false}
        />
      </RetainedSessionProvider>,
    ),
  );
}
async function discardOriginalOwner() {
  await act(async () => root.render(null));
  cache.dispose();
  expect(cache.size()).toBe(0);
  cache = createSessionRetention();
}
function acceptedIdentity() {
  const lab = required('[data-instrument-id="bm-03"]');
  return [
    "data-instance-id",
    "data-run-id",
    "data-snapshot-version",
    "data-accepted-input-revision",
  ].map((name) => lab.getAttribute(name));
}

describe("configuration laboratory reader reload", () => {
  test("a new reader cache restores the exact accepted experiment, derivation step and controls", async () => {
    await render();
    const initial = acceptedIdentity();
    await editParticleCount("7");
    await apply();
    const derivative = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "4. Volume derivative",
    );
    assert.ok(derivative);
    await act(async () => derivative.click());
    const accepted = acceptedIdentity();
    const pressure = required('[data-output="pressure"]').textContent;
    expect(accepted[1]).not.toBe(initial[1]);
    expect(reference?.compactTape.length).toBeGreaterThan(0);
    expect(pressure).not.toBe("");
    await editParticleCount("unfinished");
    expect(acceptedIdentity()).toEqual(accepted);
    await discardOriginalOwner();
    await render();
    expect(acceptedIdentity()).toEqual(accepted);
    expect(required<HTMLInputElement>('input[name="Np"]').value).toBe("7");
    expect(required('[data-output="pressure"]').textContent).toBe(pressure);
    expect(container.textContent).toContain("Step 4 of 4");
    expect(required('[data-instrument-id="bm-03"]').getAttribute("data-execution-label")).toBe(
      "host",
    );
    expect(required("[data-lab-return-notice]").textContent).toContain(
      "Restored the recorded accepted experiment",
    );
  });

  test("changed scientific source starts a new owner and explains why the recorded run was refused", async () => {
    await render();
    await editParticleCount("7");
    await apply();
    const accepted = acceptedIdentity();
    expect(reference?.compactTape.length).toBeGreaterThan(0);
    await discardOriginalOwner();
    await render(`source:sha256:${"0".repeat(64)}`);
    expect(acceptedIdentity()[0]).not.toBe(accepted[0]);
    expect(required<HTMLInputElement>('input[name="Np"]').value).toBe(String(BM03_DEFAULTS.Np));
    expect(required("[data-lab-return-notice]").textContent).toContain("source has changed");
    expect(required('[data-instrument-id="bm-03"]').getAttribute("data-execution-label")).toBe(
      "static",
    );
  });
});
