import { afterEach, beforeEach, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { installDom, uninstallDom } from "../../testing/reactDom.ts";
import { ExperimentDispatch } from "../dispatch.tsx";
import { ME03_TAPE } from "../me03/tape.ts";
import { decodeTapePermalink, encodeTapePermalink } from "../permalink/codec.ts";
import { tapeForSettings } from "../permalink/sessionTape.ts";
import { READER_VIEW_LOADERS } from "./readerViewLoaders.ts";

let root: Root;
let container: HTMLElement;

beforeEach(async () => {
  await installDom({ intersections: "visible" });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const foreign = tapeForSettings(ME03_TAPE, { ...ME03_TAPE.defaults, boundary: "radiation" });
  assert.ok(foreign, "The real boundary owner must accept the parent page's shared settings.");
  history.replaceState(
    {},
    "",
    `/papers/mass-energy/?detail=2&tape=${encodeTapePermalink(foreign)}#arg-me-scope`,
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  await uninstallDom();
});

async function until(check: () => boolean, message: string) {
  for (let attempt = 0; attempt < 200 && !check(); attempt++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
  assert.ok(check(), message);
}

const instruments = [
  "me-02",
  "me-03",
  "sr-02",
  "sr-04",
  "sr-06",
  "sr-07",
  "sr-08",
  "sr-09",
  "sr-10",
  "sr-11",
  "sr-12",
  "sr-13",
  "lq-03",
  "lq-04",
  "lq-05",
  "lq-06",
  "lq-07",
  "lq-08",
] as const;

for (const id of instruments) {
  test(`${id}: an inline laboratory records and shares its own accepted state`, async () => {
    await act(async () => {
      root.render(
        <StrictMode>
          <ExperimentDispatch
            id={id}
            instanceId={`reader-recording-${id}`}
            viewLoaders={READER_VIEW_LOADERS}
          />
        </StrictMode>,
      );
    });
    const selector = `[data-instrument-id="${id}"][data-instance-id="reader-recording-${id}"]`;
    await until(
      () => container.querySelector(selector) !== null,
      "The reader must load the real laboratory.",
    );
    const laboratory = container.querySelector<HTMLElement>(selector);
    assert.ok(laboratory);
    const identity = { ...laboratory.dataset };
    const recorder = laboratory.querySelector<HTMLElement>(`[data-experiment-recorder="${id}"]`);
    assert.ok(recorder, "An inline experiment must offer its accepted-state recorder.");
    expect(laboratory.querySelector("[data-tape-notice]")).toBeNull();
    expect(laboratory.querySelector(`[data-walkthrough-player="${id}"]`)).not.toBeNull();

    const shareValue = () =>
      laboratory.querySelector<HTMLInputElement>('[data-testid="selectable-url"]')?.value ?? "";
    await until(() => shareValue() !== "", "The inline laboratory must provide a usable link.");
    const url = new URL(shareValue());
    expect(url.origin).toBe(window.location.origin);
    expect(url.pathname).toBe(`/lab/${id}/`);
    expect([...url.searchParams.keys()]).toEqual(["tape"]);
    expect(url.hash).toBe("");
    const decoded = decodeTapePermalink(url);
    assert.equal(decoded.kind, "success");
    expect(decoded.tape.experimentId).toBe(id);
    expect(decoded.tape.acceptedCheckpoint.digest).toMatch(/^host:sha256:[a-f0-9]{64}$/);
    if (id === "me-03")
      expect(decoded.tape.initialConditions.boundary).toBe(ME03_TAPE.defaults.boundary);

    const capture = [...recorder.querySelectorAll("button")].find(
      (button) => button.textContent === "Save starting point",
    );
    assert.ok(capture, "The reader must be able to keep the current accepted settings.");
    await until(() => !capture.disabled, "The completed result must be recordable.");
    expect(capture.disabled).toBe(false);
    await act(async () => capture.click());
    expect(recorder.querySelector('[data-saved-stop="0"]')?.textContent).toContain("Stop 1");
    expect(recorder.querySelector('[data-recording-outcome="loaded"]')?.textContent).toContain(
      "Save the recording in your notebook or download it",
    );
    expect(recorder.querySelector('[data-recording-outcome="loaded"]')?.textContent).toContain(
      "scientific checkpoint",
    );
    expect({ ...laboratory.dataset }).toEqual(identity);
    expect(laboratory.querySelector("[data-tape-notice]")).toBeNull();
  });
}
