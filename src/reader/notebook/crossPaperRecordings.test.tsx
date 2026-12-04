import { afterEach, beforeEach, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { strictParse } from "../../content/schemas/strictParse.ts";
import { AVOGADRO_TAPE } from "../../experiments/avogadro/tape.ts";
import { BM03_TAPE } from "../../experiments/bm03/tape.ts";
import { LIGHT_THREAD_TAPE } from "../../experiments/lightThread/tape.ts";
import { LQ08_TAPE } from "../../experiments/lq08/tape.ts";
import { ME01_TAPE } from "../../experiments/me01/tape.ts";
import { ExperimentRecorder } from "../../experiments/permalink/ExperimentRecorder.tsx";
import {
  captureRecordedStop,
  type RecordedExperiment,
} from "../../experiments/permalink/recordedExperiments.ts";
import { validateTapeV2 } from "../../experiments/permalink/schema.ts";
import {
  type LabTapeBinding,
  restoreTape,
  tapeForSettings,
} from "../../experiments/permalink/sessionTape.ts";
import type { TapeV2 } from "../../experiments/permalink/types.ts";
import type { WalkthroughTarget } from "../../experiments/permalink/walkthroughActions.ts";
import { SHELF_IDS } from "../../experiments/shelfOptics/definition.ts";
import {
  FIZEAU_TAPE,
  MAXWELL_GALILEAN_TAPE,
  MICHELSON_MORLEY_TAPE,
} from "../../experiments/shelfOptics/tape.ts";
import { SR01_TAPE } from "../../experiments/sr01/tape.ts";
import {
  createContainer,
  installDom,
  removeContainer,
  uninstallDom,
} from "../../testing/reactDom.ts";
import { getNotebookStore } from "./browserStore.ts";
import { exportNotebookHtml, exportNotebookJson } from "./export.ts";
import { readNotebookDocument } from "./migrations/teachBack.ts";
import { openNotebookRecording, parseNotebookRecording } from "./recordingEntry.ts";
import { recordingLaboratory } from "./recordingLaboratories.ts";
import { appendRecordingView } from "./recordingView.ts";
import { makeRecordingEntry } from "./saveRecording.ts";

const families = [
  {
    binding: AVOGADRO_TAPE,
    changes: { constantBasis: 1, radiusInterval: 1, radiusLowerUm: 0.4, radiusUpperUm: 0.6 },
  },
  {
    binding: LIGHT_THREAD_TAPE,
    changes: {
      constantSetId: "einstein-1905-light-quanta-printed",
      pulseEnergyJ: 3,
      beta: -0.4,
    },
  },
  { binding: BM03_TAPE, changes: { Np: 5, volumeRatio: 3, step: "derivative" } },
  { binding: LQ08_TAPE, changes: { frequency: 8e14, incidentPower: 0.002 } },
  { binding: SR01_TAPE, changes: { stationSeparationLs: 12, frameBeta: 0.3 } },
  { binding: ME01_TAPE, changes: { frameSpeed: 0.25, emissionAngle: 30 } },
  { binding: MICHELSON_MORLEY_TAPE, changes: { armLength: 15, beta: 0.0002 } },
  { binding: FIZEAU_TAPE, changes: { waterSpeed: 8, reversal: true, showLater: true } },
  { binding: MAXWELL_GALILEAN_TAPE, changes: { beta: 0.2, wavenumber: 2 } },
] as const;

function tapeFor(binding: LabTapeBinding, changes: object = {}): TapeV2 {
  const tape = tapeForSettings(binding, { ...binding.defaults, ...changes });
  assert.ok(tape, binding.environment.experimentId + " must accept the test settings");
  return tape;
}
function recording(tape: TapeV2): RecordedExperiment {
  const result = captureRecordedStop(
    null,
    tape,
    "A private experiment",
    "The state I want to revisit",
    "My observation <script>never execute this</script>",
    validateTapeV2,
  );
  assert.ok(result.kind === "accepted", JSON.stringify(result));
  return result.value;
}
function laboratory(binding: LabTapeBinding) {
  const session = binding.createSession("notebook-" + binding.environment.experimentId);
  let restores = 0;
  const target: WalkthroughTarget = {
    kind: "session",
    experimentId: binding.environment.experimentId,
    restore(tape) {
      restores++;
      const result = restoreTape(binding, session, tape);
      return result.kind === "restored"
        ? result
        : {
            kind: "not-restored",
            notice: result.kind === "not-restored" ? result.notice : "No tape.",
          };
    },
  };
  return { session, target, restores: () => restores };
}

test("every core recorder has a source-backed notebook destination", () => {
  const files = readdirSync("content/experiments")
    .filter((file) => /^(bm|lq|sr|me)-\d{2}\.yaml$/.test(file))
    .sort();
  expect(files.length).toBeGreaterThan(0);
  const papers = new Set<string>();
  for (const file of files) {
    const manifest = strictParse(
      readFileSync("content/experiments/" + file, "utf8"),
      "yaml",
      file,
    ) as {
      id: string;
      argumentIds: string[];
      sourceRefs: { paper: string }[];
    };
    const destination = recordingLaboratory(manifest.id);
    assert.ok(destination, "The reader cannot keep recordings from " + manifest.id);
    expect(destination.experimentId).toBe(manifest.id);
    expect(destination.href).toBe(`/lab/${manifest.id}/`);
    expect(manifest.argumentIds).toContain(destination.anchor);
    expect(manifest.sourceRefs.some((source) => source.paper === destination.paper)).toBe(true);
    const argument = JSON.parse(
      readFileSync(`content/arguments/${destination.paper}/${destination.anchor}.json`, "utf8"),
    );
    expect(argument.id).toBe(destination.anchor);
    expect(argument.paper).toBe(destination.paper);
    expect(existsSync(`src/app/lab/${manifest.id}/page.tsx`)).toBe(true);
    papers.add(destination.paper);
  }
  expect([...papers].sort()).toEqual([
    "brownian-motion",
    "light-quanta",
    "mass-energy",
    "special-relativity",
  ]);
  console.info(
    `[notebook destinations] ${files.length} laboratories; ${papers.size} papers; every source anchor resolves`,
  );
  for (const unknown of ["bm-99", "sr-99", "lq-99", "me-99", "constructor", "__proto__"])
    expect(recordingLaboratory(unknown)).toBeNull();
});

test("every shelf recorder has a real laboratory and a related source-backed argument", () => {
  for (const id of SHELF_IDS) {
    const destination = recordingLaboratory(id);
    assert.ok(destination);
    expect(destination.paper).toBe("special-relativity");
    expect(destination.href).toBe(`/lab/${id}/`);
    const argument = JSON.parse(
      readFileSync(`content/arguments/${destination.paper}/${destination.anchor}.json`, "utf8"),
    );
    expect(argument.id).toBe(destination.anchor);
    expect(argument.paper).toBe(destination.paper);
    expect(existsSync(`src/app/lab/${id}/page.tsx`)).toBe(true);
  }
});

test("the molecular-number recorder returns to its laboratory and a source-backed inference", () => {
  const id = "avogadro-lab";
  const manifest = strictParse(
    readFileSync(`content/experiments/${id}.yaml`, "utf8"),
    "yaml",
    id,
  ) as { argumentIds: string[]; sourceRefs: { paper: string }[] };
  const destination = recordingLaboratory(id);
  assert.ok(destination);
  expect(destination.href).toBe(`/lab/${id}/`);
  expect(manifest.argumentIds).toContain(destination.anchor);
  expect(manifest.sourceRefs.some((source) => source.paper === destination.paper)).toBe(true);
  const argument = JSON.parse(
    readFileSync(`content/arguments/${destination.paper}/${destination.anchor}.json`, "utf8"),
  );
  expect(argument.id).toBe(destination.anchor);
  expect(argument.paper).toBe(destination.paper);
  expect(existsSync(`src/app/lab/${id}/page.tsx`)).toBe(true);
});

test("the light-thread recorder returns to its laboratory and the quantum-energy argument", () => {
  const destination = recordingLaboratory("light-thread");
  assert.ok(destination);
  expect(destination.href).toBe("/lab/light-thread/");
  const argument = JSON.parse(
    readFileSync(`content/arguments/${destination.paper}/${destination.anchor}.json`, "utf8"),
  );
  expect(argument.id).toBe("arg-lq-entropy-correspondence");
  expect(argument.paper).toBe("light-quanta");
  expect(readFileSync("src/components/lab/lightThread/LightThreadLab.tsx", "utf8")).toContain(
    `href="/papers/${argument.paper}/#${argument.section}"`,
  );
  expect(existsSync("src/app/lab/light-thread/page.tsx")).toBe(true);
});

for (const { binding, changes } of families) {
  const id = binding.environment.experimentId;
  test(
    id +
      " preserves the complete recording through notebook admission and restores with its real owner",
    () => {
      const original = recording(tapeFor(binding, changes));
      const entry = makeRecordingEntry(original, "cross-paper-" + id, "2026-11-28T12:00:00.000Z");
      const opened = openNotebookRecording(entry.recording);
      expect(opened).toEqual(original);
      const destination = recordingLaboratory(id);
      assert.ok(destination);
      expect(entry.frame.paper).toBe(destination.paper);
      expect(entry.frame.anchor).toBe(destination.anchor);
      const lab = laboratory(binding);
      const before = lab.session.getSnapshot();
      // Saving, decoding and creating a preview are not permission to evaluate anything.
      expect(lab.restores()).toBe(0);
      expect(lab.session.getSnapshot()).toBe(before);
      const tape = opened.stops[0]?.tape;
      assert.ok(tape);
      expect(lab.target.restore(tape).kind).toBe("restored");
      expect(lab.restores()).toBe(1);
      expect(lab.session.acceptedParameters()).toEqual({ ...binding.defaults, ...changes });
      expect(openNotebookRecording(entry.recording)).toEqual(original);
    },
  );

  test(
    id +
      " refuses foreign papers, foreign stops and malformed identities without importing a prefix",
    () => {
      const original = recording(tapeFor(binding, changes));
      const destination = recordingLaboratory(id);
      assert.ok(destination);
      const foreignPaper =
        destination.paper === "brownian-motion" ? "special-relativity" : "brownian-motion";
      assert.throws(() => parseNotebookRecording(original, foreignPaper), {
        code: "notebook-recording-paper",
      });
      const stop = original.stops[0];
      assert.ok(stop);
      for (const invalid of [
        { ...stop.tape, experimentId: "bm-01" },
        { ...stop.tape, seed: "-1" },
        { ...stop.tape, modelIdentity: { ...stop.tape.modelIdentity, modelVersion: Infinity } },
      ]) {
        const imported = { ...original, stops: [stop, { ...stop, id: "bad-stop", tape: invalid }] };
        expect(() => parseNotebookRecording(imported)).toThrow(TypeError);
        expect(original.stops).toEqual([stop]);
      }
    },
  );

  test(
    id +
      " keeps older identities but the real binding rejects incompatible or corrupted restoration",
    () => {
      const tape = tapeFor(binding, changes);
      const candidates: TapeV2[] = [
        { ...tape, mode: `${id}:1904` },
        { ...tape, modelIdentity: { ...tape.modelIdentity, modelId: "another-model" } },
        {
          ...tape,
          modelIdentity: {
            ...tape.modelIdentity,
            modelVersion: tape.modelIdentity.modelVersion + 1,
          },
        },
        {
          ...tape,
          modelIdentity: { ...tape.modelIdentity, artifactDigest: "host:sha256:" + "a".repeat(64) },
        },
        { ...tape, constantSetId: "historical-not-current" },
        { ...tape, streamVersion: "another-stream-version" },
        {
          ...tape,
          acceptedCheckpoint: { ...tape.acceptedCheckpoint, digest: "host:0000000000000000" },
        },
      ];
      for (const incompatible of candidates) {
        const entry = makeRecordingEntry(recording(incompatible));
        const reopened = openNotebookRecording(entry.recording);
        const saved = reopened.stops[0]?.tape;
        assert.ok(saved);
        expect(saved).toEqual(incompatible);
        const lab = laboratory(binding);
        const before = lab.session.getSnapshot();
        expect(lab.target.restore(saved).kind).toBe("not-restored");
        expect(lab.session.getSnapshot()).toBe(before);
        expect(openNotebookRecording(entry.recording)).toEqual(reopened);
      }
    },
  );
}

beforeEach(async () => {
  await installDom();
  getNotebookStore().reloadConfirmed();
  getNotebookStore().clearConfirmed();
});
afterEach(async () => {
  getNotebookStore().clearConfirmed();
  await uninstallDom();
});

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

for (const { binding, changes } of families) {
  const id = binding.environment.experimentId;
  test(
    id + " recorder saves, survives leaving, reopens privately and runs only after Restore",
    async () => {
      const source = laboratory(binding);
      const sourceBefore = source.session.getSnapshot();
      const host = createContainer();
      const root = createRoot(host);
      try {
        await act(async () =>
          root.render(
            <ExperimentRecorder target={source.target} tape={tapeFor(binding, changes)} />,
          ),
        );
        await click(host, "Save starting point");
        await click(host, "Save recording in notebook");
        await until(() => host.textContent?.includes("Kept a copy in your notebook.") === true);
        expect(source.restores()).toBe(0);
        expect(source.session.getSnapshot()).toBe(sourceBefore);
      } finally {
        await act(async () => root.unmount());
        removeContainer(host);
      }

      const store = getNotebookStore();
      expect(store.getSnapshot().persistence).toBe("saved");
      store.reloadConfirmed();
      const exported = readNotebookDocument(
        JSON.parse(exportNotebookJson(store.getSnapshot().document)),
      );
      const saved = exported.entries[0];
      assert.ok(saved?.kind === "recording");
      expect(saved.recording.experimentId).toBe(id);
      expect(exportNotebookHtml(exported)).toContain(id);
      const preview = createContainer();
      try {
        appendRecordingView(preview, saved, () => {});
        expect(preview.querySelector("a")?.getAttribute("href")).toBe(`/lab/${id}/`);
        expect(preview.textContent).toContain("Saved settings only");
        // No private note, entry id or tape enters the public laboratory link.
        expect(preview.querySelector("a")?.search).toBe("");
      } finally {
        removeContainer(preview);
      }

      const receiver = laboratory(binding);
      const before = receiver.session.getSnapshot();
      const receiverHost = createContainer();
      const receiverRoot = createRoot(receiverHost);
      try {
        await act(async () =>
          receiverRoot.render(<ExperimentRecorder target={receiver.target} tape={null} />),
        );
        await click(receiverHost, "Show notebook recordings");
        await until(() => receiverHost.textContent?.includes("My experiment") === true);
        await click(receiverHost, "Open saved recording");
        await until(() =>
          [...receiverHost.querySelectorAll("button")].some(
            (item) => item.textContent === "Open notebook recording",
          ),
        );
        await click(receiverHost, "Open notebook recording");
        expect(receiver.restores()).toBe(0);
        expect(receiver.session.getSnapshot()).toBe(before);
        await click(receiverHost, "Restore saved stop");
        await until(
          () => receiverHost.querySelector('[data-recording-outcome="replayed"]') !== null,
        );
        expect(receiver.restores()).toBe(1);
        expect(receiver.session.acceptedParameters()).toEqual({ ...binding.defaults, ...changes });
        expect(store.getSnapshot().document.entries).toEqual([saved]);
      } finally {
        await act(async () => receiverRoot.unmount());
        removeContainer(receiverHost);
      }
    },
  );
}
