import { afterEach, beforeEach, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { LIGHT_THREAD_DEFAULTS } from "../../../experiments/lightThread/definition.ts";
import { LIGHT_THREAD_TAPE } from "../../../experiments/lightThread/tape.ts";
import { encodeTapePermalink } from "../../../experiments/permalink/codec.ts";
import { tapeForSettings } from "../../../experiments/permalink/sessionTape.ts";
import labDigests from "../../../generated/lab-source-digests.json";
import {
  createContainer,
  installDom,
  removeContainer,
  uninstallDom,
} from "../../../testing/reactDom.ts";
import { LightThreadLab } from "./LightThreadLab.tsx";

const historical = {
  ...LIGHT_THREAD_DEFAULTS,
  constantSetId: "einstein-1905-light-quanta-printed",
  pulseEnergyJ: 3,
  beta: -0.4,
} as const;
let container: HTMLElement;
let root: Root;

beforeEach(async () => {
  await installDom();
  window.history.replaceState(null, "", "/lab/light-thread/");
  container = createContainer();
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  removeContainer(container);
  await uninstallDom();
});

function element<T extends Element>(selector: string): T {
  const found = container.querySelector<T>(selector);
  assert.ok(found, `Missing ${selector}`);
  return found;
}

function handler(control: Element, name: string) {
  const input = control.closest("form")?.querySelector("input");
  const key = [control, ...(input ? [input] : [])]
    .flatMap((candidate) => Object.keys(candidate))
    .find((candidate) => candidate.startsWith("__reactProps$"));
  assert.ok(key, "The mounted control must have its React handlers.");
  const callback = (control as unknown as Record<string, Record<string, (event: unknown) => void>>)[
    key
  ]?.[name];
  assert.ok(callback, `Missing ${name}`);
  return callback;
}

async function change(selector: string, value: string) {
  const control = element<HTMLInputElement | HTMLSelectElement>(selector);
  const onChange = handler(control, "onChange");
  await act(async () => {
    control.value = value;
    onChange({ target: control, currentTarget: control });
  });
}

async function click(label: string) {
  const button = [...container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === label,
  );
  assert.ok(button, `Missing ${label}`);
  if (label === "Save starting point" || label === "Save current scientific checkpoint") {
    await until(() => !button.disabled);
  }
  expect(button.disabled).toBe(false);
  await act(async () => button.click());
}

async function apply() {
  const form = element<HTMLFormElement>('form[aria-label="Light-thread settings"]');
  await act(async () => handler(form, "onSubmit")({ preventDefault() {} }));
}

async function until(check: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!check() && Date.now() < deadline)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  expect(check()).toBe(true);
}

function evidence() {
  const link = element<HTMLAnchorElement>("[data-light-thread-export]");
  return JSON.parse(decodeURIComponent(link.href.slice(link.href.indexOf(",") + 1)));
}

test("two saved stops restore accepted constants and synchronize the form without adopting drafts", async () => {
  await act(async () =>
    root.render(
      <LightThreadLab sourceDigest={labDigests["light-thread"]} restoreFromLocation={false} />,
    ),
  );
  const original = evidence();
  await click("Save starting point");
  await change('select[name="constantSetId"]', historical.constantSetId);
  await change('input[name="pulseEnergyJ"]', String(historical.pulseEnergyJ));
  await change('input[name="beta"]', String(historical.beta));
  await apply();
  const acceptedHistorical = evidence();
  expect(acceptedHistorical.accepted.parameters).toEqual(historical);
  expect(acceptedHistorical.accepted.results).not.toEqual(original.accepted.results);

  // An unaccepted form edit must not enter the recording.
  await change('input[name="frequencyHz"]', "700000000000000");
  await click("Save current scientific checkpoint");
  expect(element<HTMLSelectElement>("[data-experiment-recorder] select").options.length).toBe(2);
  await click("Restore previous saved stop");
  await until(() => evidence().constantSetId === "modern-si-2019");
  expect(evidence().accepted.parameters).toEqual(LIGHT_THREAD_DEFAULTS);
  expect(evidence().accepted.results).toEqual(original.accepted.results);
  expect(element<HTMLInputElement>('input[name="frequencyHz"]').value).toBe(
    String(LIGHT_THREAD_DEFAULTS.frequencyHz),
  );
  expect(element<HTMLSelectElement>('select[name="constantSetId"]').value).toBe("modern-si-2019");

  await click("Restore next saved stop");
  await until(() => evidence().constantSetId === historical.constantSetId);
  expect(evidence().accepted.parameters).toEqual(historical);
  expect(evidence().accepted.results).toEqual(acceptedHistorical.accepted.results);
  expect(element<HTMLInputElement>('input[name="frequencyHz"]').value).toBe(
    String(historical.frequencyHz),
  );
  expect(element<HTMLSelectElement>('select[name="constantSetId"]').value).toBe(
    historical.constantSetId,
  );
  expect(container.querySelector("[data-recording-outcome='replayed']")).not.toBeNull();
});

test("a historical tape restores through its binding without being parsed as a legacy bookmark", async () => {
  const tape = tapeForSettings(LIGHT_THREAD_TAPE, historical);
  assert.ok(tape);
  window.history.replaceState(null, "", `/lab/light-thread/?tape=${encodeTapePermalink(tape)}`);
  await act(async () => root.render(<LightThreadLab sourceDigest={labDigests["light-thread"]} />));
  await until(() => evidence().constantSetId === historical.constantSetId);
  expect(evidence().accepted.parameters).toEqual(historical);
  expect(element<HTMLInputElement>('input[name="beta"]').value).toBe(String(historical.beta));
  expect(container.querySelector('[role="alert"]')).toBeNull();
  await until(() =>
    element<HTMLInputElement>('[data-testid="selectable-url"]').value.includes("?tape="),
  );
  const publicLink = new URL(element<HTMLInputElement>('[data-testid="selectable-url"]').value);
  expect(publicLink.pathname).toBe("/lab/light-thread/");
  expect(publicLink.hash).toBe("");
  expect([...publicLink.searchParams.keys()]).toEqual(["tape"]);
});

test("an incompatible tape keeps the worked example until an explicit new calculation", async () => {
  const tape = tapeForSettings(LIGHT_THREAD_TAPE, historical);
  assert.ok(tape);
  const incompatible = { ...tape, constantSetId: "modern-si-2019" };
  window.history.replaceState(
    null,
    "",
    `/lab/light-thread/?tape=${encodeTapePermalink(incompatible)}`,
  );
  await act(async () => root.render(<LightThreadLab sourceDigest={labDigests["light-thread"]} />));
  await until(() => container.querySelector("[data-tape-notice]") !== null);
  expect(evidence().accepted.parameters).toEqual(LIGHT_THREAD_DEFAULTS);
  expect(element<HTMLSelectElement>('select[name="constantSetId"]').value).toBe("modern-si-2019");
  await click("Calculate this checkpoint as a new run");
  expect(evidence().accepted.parameters).toEqual(historical);
  expect(element<HTMLSelectElement>('select[name="constantSetId"]').value).toBe(
    historical.constantSetId,
  );
  expect(container.textContent).toContain("The recorded result has not been verified");
  expect(incompatible.constantSetId).toBe("modern-si-2019");
});
