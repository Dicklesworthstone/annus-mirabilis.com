import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import assert from "node:assert/strict";
import { act, type ComponentType, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AvogadroLab } from "../../components/lab/avogadro/AvogadroLab.tsx";
import { LightThreadLab } from "../../components/lab/lightThread/LightThreadLab.tsx";
import { AVOGADRO_DEFAULTS } from "../../experiments/avogadro/definition.ts";
import { createAvogadroSession } from "../../experiments/avogadro/session.ts";
import { AVOGADRO_TAPE } from "../../experiments/avogadro/tape.ts";
import { LIGHT_THREAD_DEFAULTS } from "../../experiments/lightThread/definition.ts";
import { createLightThreadSession } from "../../experiments/lightThread/session.ts";
import { LIGHT_THREAD_TAPE } from "../../experiments/lightThread/tape.ts";
import { captureRecordedStop } from "../../experiments/permalink/recordedExperiments.ts";
import { validateTapeV2 } from "../../experiments/permalink/schema.ts";
import { type LabTapeBinding, tapeForSettings } from "../../experiments/permalink/sessionTape.ts";
import type { ExperimentView } from "../../experiments/store/instanceStore.ts";
import { RetainedSessionProvider } from "../../experiments/store/retainedSession.tsx";
import { createSessionRetention } from "../../experiments/store/sessionRetention.ts";
import sourceDigests from "../../generated/lab-source-digests.json";
import { NOTEBOOK_RECORDING_LAUNCH_KEY } from "../../platform/storage/keys.ts";
import { installDom, uninstallDom } from "../../testing/reactDom.ts";
import { getNotebookStore } from "./browserStore.ts";
import { mountNotebookPanel } from "./panel.ts";
import { NOTEBOOK_PREVIEW_HASH } from "./recordingLaunch.ts";
import { appendRecordingView } from "./recordingView.ts";
import { makeRecordingEntry } from "./saveRecording.ts";

type Owner = Readonly<{
  getSnapshot(): ExperimentView;
  subscribe(listener: () => void): () => void;
  apply(input: unknown): Readonly<{ kind: string }>;
  acceptedParameters(): object;
}>;
type Laboratory = Readonly<{
  id: "avogadro-lab" | "light-thread";
  Component: ComponentType<{ sourceDigest?: string; instanceId?: string }>;
  createOwner(instanceId: string): Owner;
  binding: LabTapeBinding;
  current: object;
  saved: object;
  field: string;
}>;

const laboratories: readonly Laboratory[] = [
  {
    id: "avogadro-lab",
    Component: AvogadroLab,
    createOwner: createAvogadroSession,
    binding: AVOGADRO_TAPE,
    current: { ...AVOGADRO_DEFAULTS, meanSquareUm2: 1.2, radiusKnown: 0 },
    saved: {
      ...AVOGADRO_DEFAULTS,
      meanSquareUm2: 0.6,
      constantBasis: 1,
      radiusInterval: 1,
      radiusLowerUm: 0.4,
      radiusUpperUm: 0.6,
    },
    field: "meanSquareUm2",
  },
  {
    id: "light-thread",
    Component: LightThreadLab,
    createOwner: createLightThreadSession,
    binding: LIGHT_THREAD_TAPE,
    current: { ...LIGHT_THREAD_DEFAULTS, beta: -0.2, angleDeg: 15 },
    saved: {
      ...LIGHT_THREAD_DEFAULTS,
      beta: 0.25,
      angleDeg: 60,
      pulseEnergyJ: 2,
      constantSetId: "einstein-1905-light-quanta-printed",
    },
    field: "beta",
  },
];

beforeEach(async () => {
  await installDom();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/notebook/");
  expect(getNotebookStore().reloadConfirmed().ok).toBe(true);
});
afterEach(async () => {
  getNotebookStore().clearConfirmed();
  await uninstallDom();
});

function savedEntry(laboratory: Laboratory) {
  const tape = tapeForSettings(laboratory.binding, laboratory.saved);
  assert(tape, `${laboratory.id} must accept its real recorded settings`);
  const recorded = captureRecordedStop(
    null,
    tape,
    "My private cross-paper comparison",
    "The comparison to revisit",
    "My private explanation of the change",
    validateTapeV2,
  );
  assert(recorded.kind === "accepted");
  return makeRecordingEntry(recorded.value, `private-${laboratory.id}`, "2026-09-17T14:00:00.000Z");
}

function button(host: HTMLElement, label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll("button")].find((item) => item.textContent === label);
  assert(found, `Missing control: ${label}`);
  return found;
}
async function until(predicate: () => boolean) {
  const deadline = Date.now() + 3000;
  while (!predicate() && Date.now() < deadline) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
  expect(predicate()).toBe(true);
}

/** Keep a real, already changed owner across a mounted reader laboratory. No numerical mocks. */
function retainedLaboratory(laboratory: Laboratory) {
  const cache = createSessionRetention();
  const placement = `notebook-preview/${laboratory.id}`;
  const identity = {
    experimentId: laboratory.id,
    instanceId: `notebook-preview-${laboratory.id}`,
    sourceDigest: sourceDigests[laboratory.id],
  };
  const prepared = cache.prepare(placement, identity, laboratory.createOwner);
  const release = cache.retain(prepared);
  expect(prepared.session.apply(laboratory.current).kind).toBe("accepted");
  const before = prepared.session.getSnapshot();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const Component = laboratory.Component;
  const onReference = () => {};
  return {
    host,
    owner: prepared.session,
    before,
    async mount() {
      await act(async () => {
        root.render(
          <StrictMode>
            <RetainedSessionProvider
              cache={cache}
              placementKey={placement}
              instanceId={identity.instanceId}
              previous={null}
              onReference={onReference}
            >
              <Component instanceId={identity.instanceId} sourceDigest={identity.sourceDigest} />
            </RetainedSessionProvider>
          </StrictMode>,
        );
      });
    },
    async dispose() {
      await act(async () => root.unmount());
      release();
      cache.dispose();
      host.remove();
    },
  };
}

for (const laboratory of laboratories) {
  test(`${laboratory.id}: canonical notebook arrival previews without resetting its retained comparison`, async () => {
    const entry = savedEntry(laboratory);
    expect(getNotebookStore().add(entry).ok).toBe(true);
    const source = document.createElement("div");
    document.body.append(source);
    appendRecordingView(source, entry, () => {});
    const link = source.querySelector<HTMLAnchorElement>("a");
    assert(link);
    let destination = "";
    const navigation = spyOn(window.location, "assign").mockImplementation((url) => {
      destination = String(url);
    });
    const receiver = retainedLaboratory(laboratory);
    try {
      expect(link.getAttribute("href")).toBe(`/lab/${laboratory.id}/`);
      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      expect(destination).toBe(`/lab/${laboratory.id}/${NOTEBOOK_PREVIEW_HASH}`);
      expect(destination).not.toContain(entry.id);
      expect(destination).not.toContain(entry.title);
      window.history.replaceState({ fromNotebook: true }, "", destination);
      await receiver.mount();
      await until(() => receiver.host.textContent?.includes("Open notebook recording") === true);
      expect(receiver.host.textContent).toContain("No checkpoint has run");
      expect(receiver.owner.getSnapshot()).toBe(receiver.before);
      expect(receiver.owner.acceptedParameters()).toEqual(laboratory.current);
      expect(window.location.hash).toBe("");
      expect(window.history.state).toEqual({ fromNotebook: true });
      expect(sessionStorage.getItem(NOTEBOOK_RECORDING_LAUNCH_KEY)).toBeNull();

      await act(async () => button(receiver.host, "Open notebook recording").click());
      expect(receiver.owner.getSnapshot()).toBe(receiver.before);
      await act(async () => button(receiver.host, "Restore saved stop").click());
      await until(() => receiver.owner.getSnapshot() !== receiver.before);
      expect(receiver.owner.acceptedParameters()).toEqual(laboratory.saved);
      const control = receiver.host.querySelector<HTMLInputElement>(`[name="${laboratory.field}"]`);
      assert(control, "Restoring the saved stop must synchronize the visible form");
      expect(control.value).toBe(
        String((laboratory.saved as Record<string, unknown>)[laboratory.field]),
      );
    } finally {
      navigation.mockRestore();
      await receiver.dispose();
      source.remove();
    }
  });

  test(`${laboratory.id}: same-page notebook focus preserves query, history and the accepted calculation`, async () => {
    const entry = savedEntry(laboratory);
    const notebook = getNotebookStore();
    expect(notebook.add(entry).ok).toBe(true);
    const route = `/lab/${laboratory.id}/?detail=2`;
    window.history.replaceState({ acceptedPlace: "keep" }, "", route);
    const receiver = retainedLaboratory(laboratory);
    const notebookHost = document.createElement("div");
    document.body.append(notebookHost);
    const panel = mountNotebookPanel(notebookHost, notebook);
    let navigations = 0;
    const navigation = spyOn(window.location, "assign").mockImplementation(() => {
      navigations++;
    });
    try {
      await receiver.mount();
      expect(receiver.owner.getSnapshot()).toBe(receiver.before);
      panel.open();
      const link = notebookHost.querySelector<HTMLAnchorElement>(
        `[data-notebook-recording="${laboratory.id}"] a`,
      );
      assert(link);
      await act(async () => {
        link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      });
      await until(() => receiver.host.textContent?.includes("Open notebook recording") === true);
      expect(panel.isOpen()).toBe(false);
      expect(document.activeElement).toBe(receiver.host.querySelector('.notice[tabindex="-1"]'));
      expect(navigations).toBe(0);
      expect(receiver.owner.getSnapshot()).toBe(receiver.before);
      expect(window.location.pathname + window.location.search + window.location.hash).toBe(route);
      expect(window.history.state).toEqual({ acceptedPlace: "keep" });
      expect(sessionStorage.getItem(NOTEBOOK_RECORDING_LAUNCH_KEY)).toBeNull();
    } finally {
      navigation.mockRestore();
      panel.dispose();
      await receiver.dispose();
      notebookHost.remove();
    }
  });

  test(`${laboratory.id}: an invalid notebook handoff cannot run or reset the retained owner`, async () => {
    const receiver = retainedLaboratory(laboratory);
    window.history.replaceState(null, "", `/lab/${laboratory.id}/${NOTEBOOK_PREVIEW_HASH}`);
    sessionStorage.setItem(NOTEBOOK_RECORDING_LAUNCH_KEY, "{not a receipt");
    try {
      await receiver.mount();
      expect(receiver.host.textContent).toContain("expired or does not belong to this laboratory");
      expect(receiver.host.textContent).not.toContain("Open notebook recording");
      expect(receiver.owner.getSnapshot()).toBe(receiver.before);
      expect(receiver.owner.acceptedParameters()).toEqual(laboratory.current);
      expect(sessionStorage.getItem(NOTEBOOK_RECORDING_LAUNCH_KEY)).toBeNull();
    } finally {
      await receiver.dispose();
    }
  });
}
