import { afterEach, beforeEach, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { PhotoelectricLab } from "../../components/lab/lq08/PhotoelectricLab.tsx";
import { BoundaryLedgerLab } from "../../components/lab/me03/BoundaryLedgerLab.tsx";
import { MovingClocksLab } from "../../components/lab/sr05/MovingClocksLab.tsx";
import { installDom, uninstallDom, waitForDom } from "../../testing/reactDom.ts";
import { createLq08Session } from "../lq08/session.ts";
import { createMe03Session } from "../me03/session.ts";
import { createSr05Session } from "../sr05/session.ts";
import type { SynchronousScientificSession } from "./synchronousScientificTape.ts";

let root: Root | null = null;
let container: HTMLElement;
beforeEach(async () => {
  await installDom();
  container = document.createElement("div");
  document.body.append(container);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  await uninstallDom();
});

function laboratory(id: "lq-08" | "sr-05" | "me-03"): {
  owner: SynchronousScientificSession;
  element: ReactNode;
  selector: string;
} {
  if (id === "lq-08") {
    const owner = createLq08Session("lq08-form-restore");
    return {
      owner,
      selector: 'input[id$="-frequency"]',
      element: (
        <PhotoelectricLab
          session={owner}
          restoreFromLocation={false}
          predict={false}
          readings={false}
          showComparison={false}
        />
      ),
    };
  }
  if (id === "sr-05") {
    const owner = createSr05Session("sr05-form-restore");
    return {
      owner,
      selector: 'input[name="speed"]',
      element: <MovingClocksLab session={owner} restoreFromLocation={false} />,
    };
  }
  const owner = createMe03Session("me03-form-restore");
  return {
    owner,
    selector: 'input[name="emittedEnergy"]',
    element: (
      <BoundaryLedgerLab session={owner} restoreFromLocation={false} showComparison={false} />
    ),
  };
}

type Handlers = {
  onChange?: (event: { target: HTMLInputElement; currentTarget: HTMLInputElement }) => void;
  onBlur?: (event: { target: HTMLInputElement; currentTarget: HTMLInputElement }) => void;
  onSubmit?: (event: { preventDefault(): void }) => void;
};

function props(control: Element, input: HTMLInputElement): Handlers {
  const key = Object.keys(input).find((name) => name.startsWith("__reactProps$"));
  assert(key, "The real mounted input must expose its React event handlers.");
  const handlers = (control as unknown as Record<string, Handlers>)[key];
  assert(handlers);
  return handlers;
}

function edit(input: HTMLInputElement, text: string) {
  const change = props(input, input).onChange;
  assert(change);
  input.value = text;
  change({ target: input, currentTarget: input });
}

function button(label: string) {
  const found = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  assert(found, `The mounted laboratory must offer ${label}.`);
  return found;
}

async function mountAndRecord(id: "lq-08" | "sr-05" | "me-03") {
  const lab = laboratory(id);
  root = createRoot(container);
  await act(async () => root?.render(lab.element));
  const input = container.querySelector<HTMLInputElement>(lab.selector);
  assert(input);
  const original = input.value;
  await waitForDom(
    () => !button("Save starting point").disabled,
    "The real owner must finish its scientific capture.",
  );
  await act(async () => button("Save starting point").click());
  return { ...lab, input, original };
}

for (const id of ["lq-08", "sr-05", "me-03"] as const) {
  test(`${id} restores its form after a previously refused draft`, async () => {
    const lab = await mountAndRecord(id);
    await act(async () => edit(lab.input, ""));
    await act(async () => {
      const blur = props(lab.input, lab.input).onBlur;
      if (blur) blur({ target: lab.input, currentTarget: lab.input });
      else {
        const form = lab.input.closest("form");
        assert(form);
        const submit = props(form, lab.input).onSubmit;
        assert(submit);
        submit({ preventDefault() {} });
      }
    });
    expect(lab.input.value).toBe("");
    await act(async () => button("Restore saved stop").click());
    await waitForDom(
      () => container.querySelector('[data-recording-outcome="replayed"]') !== null,
      "The recording must finish verification before the form is synchronized.",
    );
    expect(lab.input.value).toBe(lab.original);
    expect(container.querySelector("[data-apply-failure]")).toBeNull();
    expect(container.querySelector('[data-currency-state="refused"]')).toBeNull();
  });

  test(`${id} keeps a draft typed after restore starts and publishes no replacement result`, async () => {
    const lab = await mountAndRecord(id);
    const before = lab.owner.getSnapshot();
    await act(async () => {
      // The real SHA-256 verification yields after checking the trial owner. Type before it resumes.
      button("Restore saved stop").click();
      edit(lab.input, "");
    });
    await waitForDom(
      () => container.querySelector('[data-recording-outcome="refused"]') !== null,
      "The newer form edit must refuse the pending recording restore.",
    );
    expect(lab.owner.getSnapshot()).toBe(before);
    expect(lab.input.value).toBe("");
    expect(container.querySelector('[data-recording-outcome="refused"]')?.textContent).toContain(
      "unfinished edits have been kept",
    );
  });
}
