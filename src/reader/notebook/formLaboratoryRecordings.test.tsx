import { afterEach, beforeEach, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { BM02_DRAFT_TAPE } from "../../experiments/bm02/draftTape.ts";
import { BM02_TAPE } from "../../experiments/bm02/tape.ts";
import { BM04_DRAFT_TAPE } from "../../experiments/bm04/draftTape.ts";
import {
  type DraftTapeBinding,
  draftTapeForSettings,
  loadDraftTape,
} from "../../experiments/permalink/draftTape.ts";
import { ExperimentRecorder } from "../../experiments/permalink/ExperimentRecorder.tsx";
import { useDraftTapeLink } from "../../experiments/permalink/LabTapeLink.tsx";
import { captureRecordedStop } from "../../experiments/permalink/recordedExperiments.ts";
import { validateTapeV2 } from "../../experiments/permalink/schema.ts";
import {
  restoreTape,
  tapeForSettings,
  tapeStateDigestV2,
} from "../../experiments/permalink/sessionTape.ts";
import type { TapeV2 } from "../../experiments/permalink/types.ts";
import {
  createContainer,
  installDom,
  removeContainer,
  uninstallDom,
} from "../../testing/reactDom.ts";
import { getNotebookStore } from "./browserStore.ts";
import { exportNotebookJson } from "./export.ts";
import { readNotebookDocument } from "./migrations/teachBack.ts";
import { openNotebookRecording, parseNotebookRecording } from "./recordingEntry.ts";
import { makeRecordingEntry } from "./saveRecording.ts";

const forms = [
  {
    binding: BM02_DRAFT_TAPE,
    changes: { Np: 1500, constantSetId: "einstein-1905-brownian-printed" },
  },
  { binding: BM04_DRAFT_TAPE, changes: { F: 2e-15, profile: "step", steps: 100 } },
] as const;

function recording(tape: TapeV2) {
  const result = captureRecordedStop(
    null,
    tape,
    "My form experiment",
    "Settings to revisit",
    "Apply these settings after returning.",
    validateTapeV2,
  );
  assert.ok(result.kind === "accepted", JSON.stringify(result));
  return result.value;
}

for (const { binding, changes } of forms) {
  const id = binding.environment.experimentId;
  test(
    id + " keeps its original settings checkpoint and loads through the real form binding",
    () => {
      const settings = { ...binding.defaults, ...changes };
      const tape = draftTapeForSettings(binding, settings);
      assert.ok(tape);
      const original = recording(tape);
      const entry = makeRecordingEntry(original);
      const opened = openNotebookRecording(entry.recording);
      expect(opened).toEqual(original);
      expect(entry.frame.paper).toBe("brownian-motion");
      const saved = opened.stops[0]?.tape;
      assert.ok(saved);
      expect(saved.acceptedCheckpoint).not.toHaveProperty("scientificState");
      expect(loadDraftTape(binding, saved)).toEqual({ kind: "loaded", settings });
      expect(openNotebookRecording(entry.recording)).toEqual(original);
      if (id === "bm-02") expect(saved.constantSetId).toBe("einstein-1905-brownian-printed");
    },
  );

  test(
    id +
      " refuses foreign records and its real binding refuses incompatible or invalid saved settings",
    () => {
      const tape = draftTapeForSettings(binding, { ...binding.defaults, ...changes });
      assert.ok(tape);
      const original = recording(tape);
      assert.throws(() => parseNotebookRecording(original, "special-relativity"), {
        code: "notebook-recording-paper",
      });
      const stop = original.stops[0];
      assert.ok(stop);
      const foreign = { ...tape, experimentId: "bm-03" };
      expect(() =>
        parseNotebookRecording({ ...original, stops: [{ ...stop, tape: foreign }] }),
      ).toThrow(TypeError);
      expect(loadDraftTape(binding, foreign).kind).toBe("not-restored");
      expect(draftTapeForSettings(binding, { ...binding.defaults, T: 0 })).toBeNull();
      const invalidSettings = { ...tape.initialConditions, T: 0 };
      const candidates: TapeV2[] = [
        { ...tape, mode: `${id}:another-mode` },
        {
          ...tape,
          modelIdentity: {
            ...tape.modelIdentity,
            modelVersion: tape.modelIdentity.modelVersion + 1,
          },
        },
        {
          ...tape,
          modelIdentity: { ...tape.modelIdentity, artifactDigest: "host:sha256:" + "b".repeat(64) },
        },
        { ...tape, constantSetId: "another-constant-set" },
        {
          ...tape,
          acceptedCheckpoint: { ...tape.acceptedCheckpoint, digest: "host:0000000000000000" },
        },
        {
          ...tape,
          initialConditions: invalidSettings,
          acceptedCheckpoint: {
            ...tape.acceptedCheckpoint,
            digest: tapeStateDigestV2(invalidSettings, 0),
          },
        },
      ];
      for (const invalid of candidates) {
        const entry = makeRecordingEntry(recording(invalid));
        const saved = openNotebookRecording(entry.recording).stops[0]?.tape;
        assert.ok(saved);
        expect(saved).toEqual(invalid);
        expect(loadDraftTape(binding, saved).kind).toBe("not-restored");
        expect(openNotebookRecording(entry.recording).stops[0]?.tape).toEqual(invalid);
      }
    },
  );
}

test("BM-02 host recordings restore through the real owner with their selected constant set", () => {
  for (const constantSetId of ["modern-si-2019", "einstein-1905-brownian-printed"]) {
    const settings = { ...BM02_TAPE.defaults, Np: 1500, constantSetId };
    const tape = tapeForSettings(BM02_TAPE, settings);
    assert.ok(tape);
    const entry = makeRecordingEntry(recording(tape));
    const saved = openNotebookRecording(entry.recording).stops[0]?.tape;
    assert.ok(saved);
    const session = BM02_TAPE.createSession("notebook-bm02-" + constantSetId);
    expect(saved.constantSetId).toBe(constantSetId);
    expect(restoreTape(BM02_TAPE, session, saved).kind).toBe("restored");
    expect(session.acceptedParameters()).toEqual(settings);
    const before = session.getSnapshot();
    const wrongConstants = {
      ...saved,
      constantSetId:
        constantSetId === "modern-si-2019" ? "einstein-1905-brownian-printed" : "modern-si-2019",
    };
    expect(restoreTape(BM02_TAPE, session, wrongConstants).kind).toBe("not-restored");
    expect(session.getSnapshot()).toBe(before);
  }
});

beforeEach(async () => {
  await installDom();
  getNotebookStore().reloadConfirmed();
  getNotebookStore().clearConfirmed();
});
afterEach(async () => {
  getNotebookStore().clearConfirmed();
  await uninstallDom();
});

function DraftRecorder({
  binding,
  parameters,
  onLoaded,
}: Readonly<{
  binding: DraftTapeBinding;
  parameters: object;
  onLoaded(settings: Readonly<Record<string, unknown>>): void;
}>) {
  // This is the actual hook used by the BM-02 and BM-04 pages, including its real validator and
  // form target. It intentionally has no owner/worker that could compute on open or on load.
  const link = useDraftTapeLink(binding, parameters, true, onLoaded);
  return link.walkthrough ? (
    <ExperimentRecorder target={link.walkthrough} tape={link.recordingTape ?? null} />
  ) : null;
}

function button(host: HTMLElement, label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll("button")].find((item) => item.textContent === label);
  assert.ok(found, "Missing button: " + label);
  return found;
}
async function click(host: HTMLElement, label: string) {
  await act(async () => button(host, label).click());
}
async function until(ready: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!ready() && Date.now() < deadline)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  expect(ready()).toBe(true);
}

for (const { binding, changes } of forms) {
  test(
    binding.environment.experimentId +
      " saves and reopens through its live form target without claiming replay",
    async () => {
      const settings = { ...binding.defaults, ...changes };
      const loaded: Readonly<Record<string, unknown>>[] = [];
      const onLoaded = (value: Readonly<Record<string, unknown>>) => loaded.push(value);
      const host = createContainer();
      const root = createRoot(host);
      try {
        await act(async () =>
          root.render(
            <DraftRecorder binding={binding} parameters={settings} onLoaded={onLoaded} />,
          ),
        );
        await click(host, "Save starting point");
        await click(host, "Save recording in notebook");
        await until(() => host.textContent?.includes("Kept a copy in your notebook.") === true);
        expect(loaded).toEqual([]);
      } finally {
        await act(async () => root.unmount());
        removeContainer(host);
      }
      const store = getNotebookStore();
      const exported = readNotebookDocument(
        JSON.parse(exportNotebookJson(store.getSnapshot().document)),
      );
      store.reloadConfirmed();
      expect(store.getSnapshot().document).toEqual(exported);
      const saved = store.getSnapshot().document.entries[0];
      assert.ok(saved?.kind === "recording");
      const original = openNotebookRecording(saved.recording);
      const receiver = createContainer();
      const receiverRoot = createRoot(receiver);
      try {
        await act(async () =>
          receiverRoot.render(
            <DraftRecorder binding={binding} parameters={binding.defaults} onLoaded={onLoaded} />,
          ),
        );
        await click(receiver, "Show notebook recordings");
        await until(() =>
          [...receiver.querySelectorAll("button")].some(
            (item) => item.textContent === "Open saved recording",
          ),
        );
        await click(receiver, "Open saved recording");
        await until(() =>
          [...receiver.querySelectorAll("button")].some(
            (item) => item.textContent === "Open notebook recording",
          ),
        );
        await click(receiver, "Open notebook recording");
        expect(loaded).toEqual([]);
        expect(receiver.textContent).not.toContain("Restore saved stop");
        await click(receiver, "Load saved settings into form");
        await until(() => receiver.querySelector('[data-recording-outcome="loaded"]') !== null);
        expect(loaded).toEqual([settings]);
        expect(receiver.textContent).toContain("The recorded result has not been verified.");
        expect(store.getSnapshot().document.entries).toEqual([saved]);
        expect(openNotebookRecording(saved.recording)).toEqual(original);
      } finally {
        await act(async () => receiverRoot.unmount());
        removeContainer(receiver);
      }
    },
  );
}
