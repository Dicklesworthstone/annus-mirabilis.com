import { afterEach, beforeEach, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { PhotoelectricLab } from "../../components/lab/lq08/PhotoelectricLab.tsx";
import { createLq08Session } from "../../experiments/lq08/session.ts";
import { decodeTapePermalink } from "../../experiments/permalink/codec.ts";
import {
  createContainer,
  installDom,
  removeContainer,
  uninstallDom,
  waitForDom,
} from "../../testing/reactDom.ts";
import { getNotebookStore } from "./browserStore.ts";
import { exportNotebookJson } from "./export.ts";
import { openNotebookRecording } from "./recordingEntry.ts";
import { appendRecordingView } from "./recordingView.ts";
import { makeRecordingEntry } from "./saveRecording.ts";
import { parseNotebookDocument } from "./schema.ts";

const redLight = "Red light, 450 THz, below the threshold";
const greenLight = "Green light, 600 THz, on a 2.0 eV metal";
type Session = ReturnType<typeof createLq08Session>;
let container: HTMLElement;
let root: Root | null;

beforeEach(async () => {
  await installDom();
  history.replaceState({}, "", "/lab/lq-08/");
  container = createContainer();
  const notebook = getNotebookStore();
  assert.ok(notebook.reloadConfirmed().ok);
  expect(notebook.getSnapshot().document.entries).toHaveLength(0);
});

async function unmount() {
  await act(async () => root?.unmount());
  root = null;
}

afterEach(async () => {
  await unmount();
  removeContainer(container);
  await uninstallDom();
});

async function mount(instance: string, restoreFromLocation = false) {
  const session = createLq08Session(instance);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <StrictMode>
        <PhotoelectricLab
          session={session}
          linked
          predict={false}
          showComparison={false}
          restoreFromLocation={restoreFromLocation}
        />
      </StrictMode>,
    );
  });
  return session;
}

function button(label: string) {
  return Array.from(container.querySelectorAll("button")).find(
    (item) => item.textContent?.trim() === label,
  );
}

async function click(label: string) {
  await waitForDom(
    () => button(label)?.disabled === false,
    `Expected an enabled "${label}" button.`,
  );
  await act(async () => button(label)?.click());
}

async function select(suffix: string, value: string) {
  const field = container.querySelector<HTMLSelectElement>(`select[id$="-${suffix}"]`);
  assert.ok(field);
  await act(async () => {
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function type(selector: string, value: string) {
  const field = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
  assert.ok(field);
  const key = Object.keys(field).find((name) => name.startsWith("__reactProps$"));
  assert.ok(key, "The mounted field has React input handlers.");
  const handlers = Reflect.get(field, key) as { onChange: (event: unknown) => void };
  await act(async () => {
    field.value = value;
    handlers.onChange({ currentTarget: field, target: field });
  });
}

function accepted(session: Session) {
  const snapshot = session.getSnapshot().accepted;
  assert.ok(snapshot);
  return snapshot;
}

function savedEntry() {
  const entries = getNotebookStore().getSnapshot().document.entries;
  assert.equal(entries.length, 1);
  const entry = entries[0];
  assert.ok(entry?.kind === "recording");
  return entry;
}

function notebookExport() {
  return exportNotebookJson(getNotebookStore().getSnapshot().document);
}

async function save() {
  await click("Save recording in notebook");
  await waitForDom(
    () => getNotebookStore().getSnapshot().document.entries.length === 1,
    "The recorder must persist the notebook copy.",
  );
  return savedEntry();
}

async function openSaved(session: Session) {
  const before = accepted(session);
  await click("Show notebook recordings");
  await click("Open saved recording");
  await click("Open notebook recording");
  expect(accepted(session)).toBe(before);
}

async function outcome(kind: "replayed" | "refused" | "new-run") {
  const selector = `[data-experiment-recorder="lq-08"] [data-recording-outcome="${kind}"]`;
  await waitForDom(
    () => container.querySelector(selector) !== null,
    `The recorder must report ${kind}: ${container.querySelector("[data-recording-outcome]")?.textContent ?? ""}`,
  );
  return container.querySelector(selector)?.textContent;
}

test("photoelectric notebook stops reproduce the original nonnumeric results on a fresh session", async () => {
  const source = await mount("lq08-record-source");
  const note = "<script>My red-light prediction</script>";
  await click(redLight);
  const belowThreshold = accepted(source);
  expect(
    belowThreshold.outputs.find((result) => result.quantityId === "maxKineticEnergy")?.status,
  ).toBe("not-applicable");
  await type('textarea[id$="-note"]', note);
  await click("Save starting point");

  await click(greenLight);
  await select("transferModel", "partial");
  const incompleteTransfer = accepted(source);
  expect(
    incompleteTransfer.outputs.find((result) => result.quantityId === "maxKineticEnergy")?.status,
  ).toBe("underdetermined");
  await type('input[type="text"][id$="-frequency"]', "unfinished");
  expect(accepted(source)).toBe(incompleteTransfer);
  await click("Save current scientific checkpoint");
  const entry = await save();
  const original = notebookExport();
  const recording = openNotebookRecording(entry.recording);
  const stops = recording.stops;
  const snapshots = [belowThreshold, incompleteTransfer];
  expect(stops).toHaveLength(2);
  expect(stops[0]?.note).toBe(note);
  expect(new Set(stops.map((stop) => stop.tape.acceptedCheckpoint.digest)).size).toBe(2);
  for (const [index, stop] of stops.entries()) {
    expect(stop.tape.acceptedCheckpoint.digest).toMatch(/^host:sha256:[a-f0-9]{64}$/);
    expect(stop.tape.initialConditions).toEqual(snapshots[index]?.parameters);
    expect(stop.tape.events).toHaveLength(0);
    expect(stop.tape.acceptedCheckpoint.scientificState).toBeUndefined();
  }

  await unmount();
  expect(getNotebookStore().reloadConfirmed().ok).toBe(true);
  expect(parseNotebookDocument(JSON.parse(original))).toEqual(
    getNotebookStore().getSnapshot().document,
  );
  const preview = document.createElement("div");
  appendRecordingView(preview, savedEntry(), () => {});
  expect(preview.textContent).toContain("Saved scientific checkpoint");
  expect(preview.textContent).toContain(note);
  expect(preview.querySelector("script")).toBeNull();
  expect(preview.querySelector("a")?.getAttribute("href")).toBe("/lab/lq-08/");

  const fresh = await mount("lq08-record-replay");
  await openSaved(fresh);
  for (const [index, snapshot] of snapshots.entries()) {
    const previous = accepted(fresh);
    await select("stop", String(index));
    expect(accepted(fresh)).toBe(previous);
    await click("Restore saved stop");
    expect(await outcome("replayed")).toContain(
      "reproduced and verified the recorded scientific checkpoint",
    );
    expect(accepted(fresh).outputs).toEqual(snapshot.outputs);
    expect(accepted(fresh).parameters).toEqual(snapshot.parameters);
  }
  expect(notebookExport()).toBe(original);
});

test("a scientific share link restores the same photoelectric outputs in a new laboratory", async () => {
  const source = await mount("lq08-share-source");
  await click(redLight);
  const expected = accepted(source);
  const share = () =>
    container.querySelector<HTMLInputElement>('[data-testid="selectable-url"]')?.value ?? "";
  await waitForDom(() => {
    if (!share()) return false;
    const decoded = decodeTapePermalink(new URL(share()));
    return (
      decoded.kind === "success" &&
      decoded.tape.initialConditions.frequency === expected.parameters.frequency
    );
  }, "The share link must describe the newly accepted experiment.");
  const url = new URL(share());
  const decoded = decodeTapePermalink(url);
  assert.equal(decoded.kind, "success");
  expect(decoded.tape.acceptedCheckpoint.digest).toMatch(/^host:sha256:[a-f0-9]{64}$/);
  await unmount();
  history.replaceState({}, "", url.pathname + url.search);
  const receiver = await mount("lq08-share-receiver", true);
  await waitForDom(
    () => accepted(receiver).parameters.frequency === expected.parameters.frequency,
    "The shared experiment must restore its original frequency.",
  );
  expect(accepted(receiver).outputs).toEqual(expected.outputs);
  expect(accepted(receiver).parameters).toEqual(expected.parameters);
  expect(container.querySelector("[data-tape-notice]")).toBeNull();
  expect(getNotebookStore().getSnapshot().document.entries).toHaveLength(0);
});

test("a mismatched saved digest preserves the live photoelectric result until the reader chooses a new run", async () => {
  await mount("lq08-altered-source");
  await click(redLight);
  await click("Save starting point");
  const entry = await save();
  const recorded = openNotebookRecording(entry.recording);
  const stop = recorded.stops[0];
  assert.ok(stop);
  await unmount();
  const altered = makeRecordingEntry({
    ...recorded,
    stops: [
      {
        ...stop,
        tape: {
          ...stop.tape,
          initialConditions: { ...stop.tape.initialConditions, frequency: 8e14 },
        },
      },
    ],
  });
  const store = getNotebookStore();
  assert.ok(store.clearConfirmed().ok);
  assert.ok(store.add(altered).ok);
  const original = notebookExport();
  const fresh = await mount("lq08-altered-replay");
  const before = accepted(fresh);
  await openSaved(fresh);
  await click("Restore saved stop");
  await outcome("refused");
  expect(accepted(fresh)).toBe(before);
  expect(notebookExport()).toBe(original);
  await click("Calculate saved settings as a new run");
  await outcome("new-run");
  expect(accepted(fresh).parameters.frequency).toBe(8e14);
  expect(accepted(fresh).runId).not.toBe(before.runId);
  expect(notebookExport()).toBe(original);
});
