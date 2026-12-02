import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import assert from "node:assert/strict";
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ME01_TAPE } from "../../experiments/me01/tape.ts";
import { ExperimentRecorder } from "../../experiments/permalink/ExperimentRecorder.tsx";
import { captureRecordedStop } from "../../experiments/permalink/recordedExperiments.ts";
import { validateTapeV2 } from "../../experiments/permalink/schema.ts";
import { restoreTape, tapeForSettings } from "../../experiments/permalink/sessionTape.ts";
import type { WalkthroughTarget } from "../../experiments/permalink/walkthroughActions.ts";
import {
  NOTEBOOK_RECORDING_LAUNCH_KEY,
  sessionStorageKeyRegistry,
  storageKeyRegistry,
} from "../../platform/storage/keys.ts";
import { InMemoryStorage, quotaExceededError } from "../../platform/storage/testSupport.ts";
import { installDom, uninstallDom } from "../../testing/reactDom.ts";
import { getNotebookStore } from "./browserStore.ts";
import { mountNotebookPanel } from "./panel.ts";
import { RecordingNotebookControls } from "./RecordingNotebookControls.tsx";
import {
  clearRecordingPreviewMarker,
  NOTEBOOK_PREVIEW_HASH,
  prepareRecordingLaunch,
  RECORDING_LAUNCH_MAX_AGE_MS,
  readRecordingLaunch,
  recordingLaunchStorage,
  resolveRecordingLaunch,
} from "./recordingLaunch.ts";
import { appendRecordingView } from "./recordingView.ts";
import { makeRecordingEntry } from "./saveRecording.ts";
import { emptyNotebook } from "./schema.ts";

const NOW = 1_800_000_000_000;

function savedEntry(id = "private-recording-one") {
  const tape = tapeForSettings(ME01_TAPE, { ...ME01_TAPE.defaults, frameSpeed: 0.6 });
  assert(tape);
  const captured = captureRecordedStop(
    null,
    tape,
    "My private explanation",
    "Private stop",
    "Private prediction",
    validateTapeV2,
  );
  assert(captured.kind === "accepted");
  return makeRecordingEntry(captured.value, id, "2026-09-17T14:00:00.000Z");
}

function pending(context: ReturnType<typeof recordingLaunchStorage>, now = NOW) {
  const result = readRecordingLaunch("me-01", "/lab/me-01/", NOTEBOOK_PREVIEW_HASH, context, now);
  assert(result.kind === "pending");
  return result.launch;
}

describe("private one-use notebook recording launches", () => {
  test("the bounded ephemeral registration does not become a persistent data-panel row", () => {
    expect(storageKeyRegistry.has(NOTEBOOK_RECORDING_LAUNCH_KEY)).toBe(false);
    expect(sessionStorageKeyRegistry.get(NOTEBOOK_RECORDING_LAUNCH_KEY)).toMatchObject({
      ownerBeadId: "am-read-notebook-tde",
      maxBytes: 1024,
      schemaVersion: 1,
      exportable: false,
    });
  });

  test("the transfer stores only a pointer, resolves current admitted work and consumes exactly once", () => {
    const backend = new InMemoryStorage();
    const context = recordingLaunchStorage(() => backend);
    const entry = savedEntry();
    const document = { ...emptyNotebook(), entries: [entry] };
    const before = JSON.stringify(document);
    expect(prepareRecordingLaunch(entry, context, NOW)).toBe(true);
    const raw = backend.rawGet(NOTEBOOK_RECORDING_LAUNCH_KEY);
    assert(raw);
    expect(JSON.parse(raw)).toEqual({
      schemaVersion: 1,
      entryId: entry.id,
      experimentId: "me-01",
      createdAt: NOW,
    });
    expect(raw).not.toContain(entry.title);
    expect(raw).not.toContain("Private prediction");
    expect(raw).not.toContain("initialConditions");
    const launch = pending(context);
    expect(backend.rawGet(NOTEBOOK_RECORDING_LAUNCH_KEY)).toBe(raw);
    const result = resolveRecordingLaunch(launch, document, "me-01", context, NOW + 1);
    assert(result.kind === "ready");
    expect(result.recording).toBe(entry.recording);
    expect(backend.rawGet(NOTEBOOK_RECORDING_LAUNCH_KEY)).toBeUndefined();
    expect(resolveRecordingLaunch(launch, document, "me-01", context, NOW + 2).kind).toBe(
      "refused",
    );
    expect(JSON.stringify(document)).toBe(before);
  });

  test("ordinary visits and embedded laboratories cannot inspect or consume a pending preview", () => {
    const backend = new InMemoryStorage();
    let reads = 0;
    const context = recordingLaunchStorage(() => {
      reads++;
      return backend;
    });
    expect(prepareRecordingLaunch(savedEntry(), context, NOW)).toBe(true);
    reads = 0;
    expect(readRecordingLaunch("me-01", "/lab/me-01/", "", context, NOW)).toEqual({ kind: "none" });
    expect(
      readRecordingLaunch("me-01", "/papers/mass-energy/", NOTEBOOK_PREVIEW_HASH, context, NOW),
    ).toEqual({ kind: "none" });
    expect(reads).toBe(0);
    expect(backend.rawGet(NOTEBOOK_RECORDING_LAUNCH_KEY)).toBeDefined();
  });

  test("corrupt, future, oversized, expired and wrong-laboratory receipts cannot open a recording", () => {
    for (const changed of [
      "{broken",
      JSON.stringify({ schemaVersion: 2, entryId: "one", experimentId: "me-01", createdAt: NOW }),
      JSON.stringify({
        schemaVersion: 1,
        entryId: "x".repeat(2000),
        experimentId: "me-01",
        createdAt: NOW,
      }),
      JSON.stringify({
        schemaVersion: 1,
        entryId: "one",
        experimentId: "me-01",
        createdAt: NOW - RECORDING_LAUNCH_MAX_AGE_MS - 1,
      }),
      JSON.stringify({
        schemaVersion: 1,
        entryId: "one",
        experimentId: "me-01",
        createdAt: NOW + 1,
      }),
      JSON.stringify({ schemaVersion: 1, entryId: "one", experimentId: "bm-01", createdAt: NOW }),
    ]) {
      const backend = new InMemoryStorage();
      const context = recordingLaunchStorage(() => backend);
      backend.rawSet(NOTEBOOK_RECORDING_LAUNCH_KEY, changed);
      expect(
        readRecordingLaunch("me-01", "/lab/me-01/", NOTEBOOK_PREVIEW_HASH, context, NOW).kind,
      ).toBe("refused");
      expect(backend.rawGet(NOTEBOOK_RECORDING_LAUNCH_KEY)).toBeUndefined();
    }
  });

  test("missing or replaced notebook entries are refused without changing the notebook", () => {
    const entry = savedEntry();
    for (const document of [
      emptyNotebook(),
      {
        ...emptyNotebook(),
        entries: [
          {
            id: entry.id,
            kind: "note" as const,
            frame: entry.frame,
            title: "A different note",
            text: "Keep this private work",
            createdAt: entry.createdAt,
          },
        ],
      },
    ]) {
      const backend = new InMemoryStorage();
      const context = recordingLaunchStorage(() => backend);
      const before = JSON.stringify(document);
      expect(prepareRecordingLaunch(entry, context, NOW)).toBe(true);
      expect(resolveRecordingLaunch(pending(context), document, "me-01", context, NOW).kind).toBe(
        "refused",
      );
      expect(JSON.stringify(document)).toBe(before);
      expect(backend.rawGet(NOTEBOOK_RECORDING_LAUNCH_KEY)).toBeUndefined();
    }
  });

  test("an expired delayed read is refused, while a newer selected recording is never consumed by the old read", () => {
    const backend = new InMemoryStorage();
    const context = recordingLaunchStorage(() => backend);
    const first = savedEntry();
    const second = savedEntry("private-recording-two");
    const document = { ...emptyNotebook(), entries: [first, second] };
    expect(prepareRecordingLaunch(first, context, NOW)).toBe(true);
    const old = pending(context);
    expect(prepareRecordingLaunch(second, context, NOW + 1)).toBe(true);
    const newer = backend.rawGet(NOTEBOOK_RECORDING_LAUNCH_KEY);
    expect(resolveRecordingLaunch(old, document, "me-01", context, NOW + 2).kind).toBe("refused");
    expect(backend.rawGet(NOTEBOOK_RECORDING_LAUNCH_KEY)).toBe(newer);
    const current = pending(context, NOW + 2);
    expect(
      resolveRecordingLaunch(
        current,
        document,
        "me-01",
        context,
        NOW + RECORDING_LAUNCH_MAX_AGE_MS + 2,
      ).kind,
    ).toBe("refused");
    expect(backend.rawGet(NOTEBOOK_RECORDING_LAUNCH_KEY)).toBeUndefined();
  });

  test("blocked, full and silently lost storage writes leave no usable in-memory transfer", () => {
    const entry = savedEntry();
    const blocked = recordingLaunchStorage(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    const quotaBackend = new InMemoryStorage({ throwOnSet: quotaExceededError() });
    const quota = recordingLaunchStorage(() => quotaBackend);
    class LostWriteStorage extends InMemoryStorage {
      override setItem(_key: string, _value: string): void {}
    }
    const lostBackend = new LostWriteStorage();
    const lost = recordingLaunchStorage(() => lostBackend);
    for (const context of [blocked, quota, lost]) {
      expect(prepareRecordingLaunch(entry, context, NOW)).toBe(false);
      expect(context.fallback.size).toBe(0);
    }
  });

  test("a receipt that cannot be removed never grants a preview", () => {
    class RemovalBlockedStorage extends InMemoryStorage {
      override removeItem(_key: string): void {
        throw new DOMException("Blocked", "SecurityError");
      }
    }
    const backend = new RemovalBlockedStorage();
    const context = recordingLaunchStorage(() => backend);
    const entry = savedEntry();
    backend.rawSet(
      NOTEBOOK_RECORDING_LAUNCH_KEY,
      JSON.stringify({
        schemaVersion: 1,
        entryId: entry.id,
        experimentId: "me-01",
        createdAt: NOW,
      }),
    );
    expect(
      resolveRecordingLaunch(
        pending(context),
        { ...emptyNotebook(), entries: [entry] },
        "me-01",
        context,
        NOW,
      ).kind,
    ).toBe("refused");
    expect(backend.rawGet(NOTEBOOK_RECORDING_LAUNCH_KEY)).toBeDefined();
  });
});

describe("a notebook link opens the saved experiment's inert preview", () => {
  beforeEach(async () => {
    await installDom();
    localStorage.clear();
    sessionStorage.clear();
    window.history.replaceState(null, "", "/notebook/");
    getNotebookStore().reloadConfirmed();
    getNotebookStore().clearConfirmed();
  });
  afterEach(async () => {
    getNotebookStore().clearConfirmed();
    await uninstallDom();
  });

  function button(host: HTMLElement, label: string): HTMLButtonElement {
    const result = [...host.querySelectorAll("button")].find((item) => item.textContent === label);
    assert(result, "Missing button: " + label);
    return result;
  }
  async function until(ready: () => boolean) {
    const deadline = Date.now() + 3000;
    while (!ready() && Date.now() < deadline) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
    }
    expect(ready()).toBe(true);
  }

  test("one ordinary click previews the exact saved recording; only explicit Restore runs its owner", async () => {
    const entry = savedEntry();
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
    const receiver = document.createElement("div");
    document.body.append(receiver);
    const root = createRoot(receiver);
    const session = ME01_TAPE.createSession("notebook-direct-preview");
    const initial = session.getSnapshot();
    let restores = 0;
    const target: WalkthroughTarget = {
      kind: "session",
      experimentId: "me-01",
      restore(tape) {
        restores++;
        const result = restoreTape(ME01_TAPE, session, tape);
        assert(result.kind !== "absent");
        return result;
      },
    };
    try {
      expect(link.getAttribute("href")).toBe("/lab/me-01/");
      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      expect(destination).toBe("/lab/me-01/" + NOTEBOOK_PREVIEW_HASH);
      expect(link.getAttribute("href")).toBe("/lab/me-01/");
      expect(destination).not.toContain(entry.id);
      expect(destination).not.toContain(entry.title);
      expect(destination).not.toContain("Private prediction");
      window.history.replaceState({ retained: "history" }, "", destination);
      await act(async () => {
        root.render(
          <StrictMode>
            <ExperimentRecorder target={target} tape={null} />
          </StrictMode>,
        );
      });
      await until(() =>
        [...receiver.querySelectorAll("button")].some(
          (item) => item.textContent === "Open notebook recording",
        ),
      );
      expect(receiver.querySelector<HTMLDetailsElement>(".experiment-recorder")?.open).toBe(true);
      expect(receiver.textContent).toContain(entry.title);
      expect(receiver.textContent).toContain("No checkpoint has run");
      expect(session.getSnapshot()).toBe(initial);
      expect(restores).toBe(0);
      expect(window.location.hash).toBe("");
      expect(window.history.state).toEqual({ retained: "history" });
      expect(sessionStorage.getItem(NOTEBOOK_RECORDING_LAUNCH_KEY)).toBeNull();
      await act(async () => {
        button(receiver, "Open notebook recording").click();
      });
      expect(restores).toBe(0);
      await act(async () => {
        button(receiver, "Restore saved stop").click();
      });
      expect(restores).toBe(1);
      expect(session.acceptedParameters()).toMatchObject({ frameSpeed: 0.6 });
    } finally {
      navigation.mockRestore();
      await act(async () => root.unmount());
      source.remove();
      receiver.remove();
    }
  });

  test("modified clicks and blocked transfers keep the ordinary public link", () => {
    const source = document.createElement("div");
    document.body.append(source);
    const entry = savedEntry();
    appendRecordingView(source, entry, () => {});
    const link = source.querySelector<HTMLAnchorElement>("a");
    assert(link);
    let navigations = 0;
    const navigation = spyOn(window.location, "assign").mockImplementation(() => {
      navigations++;
    });
    try {
      // Prevent the environment's default navigation only after the product's link listener ran.
      link.addEventListener("click", (event) => event.preventDefault());
      for (const modifiers of [
        { ctrlKey: true },
        { metaKey: true },
        { shiftKey: true },
        { altKey: true },
        { button: 1 },
      ]) {
        link.dispatchEvent(
          new MouseEvent("click", { bubbles: true, cancelable: true, ...modifiers }),
        );
        expect(sessionStorage.getItem(NOTEBOOK_RECORDING_LAUNCH_KEY)).toBeNull();
      }
      const descriptor = Object.getOwnPropertyDescriptor(window, "sessionStorage");
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        get() {
          throw new DOMException("Blocked by the browser", "SecurityError");
        },
      });
      try {
        link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        expect(navigations).toBe(0);
        expect(link.getAttribute("href")).toBe("/lab/me-01/");
      } finally {
        if (descriptor) Object.defineProperty(window, "sessionStorage", descriptor);
        else Reflect.deleteProperty(window, "sessionStorage");
      }
    } finally {
      navigation.mockRestore();
      source.remove();
    }
  });

  test("the notebook modal previews in an already mounted laboratory without navigation or a run", async () => {
    const entry = savedEntry();
    const notebook = getNotebookStore();
    expect(notebook.add(entry).ok).toBe(true);
    window.history.replaceState({ retained: "live lab" }, "", "/lab/me-01/?detail=2");
    const receiver = document.createElement("div");
    const notebookHost = document.createElement("div");
    document.body.append(receiver, notebookHost);
    const root = createRoot(receiver);
    const panel = mountNotebookPanel(notebookHost, notebook);
    const session = ME01_TAPE.createSession("notebook-same-page-preview");
    const initial = session.getSnapshot();
    let restores = 0;
    let navigations = 0;
    const navigation = spyOn(window.location, "assign").mockImplementation(() => {
      navigations++;
    });
    const target: WalkthroughTarget = {
      kind: "session",
      experimentId: "me-01",
      restore(tape) {
        restores++;
        const result = restoreTape(ME01_TAPE, session, tape);
        assert(result.kind !== "absent");
        return result;
      },
    };
    try {
      await act(async () => {
        root.render(
          <StrictMode>
            <ExperimentRecorder target={target} tape={null} />
          </StrictMode>,
        );
      });
      panel.open();
      const link = notebookHost.querySelector<HTMLAnchorElement>(
        '[data-notebook-recording="me-01"] a',
      );
      assert(link);
      await act(async () => {
        link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        // Resolving the saved pointer is not enough to dismiss a modal: the preview must arrive.
        expect(panel.isOpen()).toBe(true);
      });
      await until(() =>
        [...receiver.querySelectorAll("button")].some(
          (item) => item.textContent === "Open notebook recording",
        ),
      );
      expect(panel.isOpen()).toBe(false);
      expect(document.activeElement).toBe(receiver.querySelector('.notice[tabindex="-1"]'));
      expect(navigations).toBe(0);
      expect(session.getSnapshot()).toBe(initial);
      expect(restores).toBe(0);
      expect(window.location.pathname + window.location.search + window.location.hash).toBe(
        "/lab/me-01/?detail=2",
      );
      expect(window.history.state).toEqual({ retained: "live lab" });
      expect(sessionStorage.getItem(NOTEBOOK_RECORDING_LAUNCH_KEY)).toBeNull();

      // Choosing again while an in-page recording exists cannot replace it or dismiss the sheet.
      await act(async () => button(receiver, "Open notebook recording").click());
      panel.open();
      const another = notebookHost.querySelector<HTMLAnchorElement>(
        '[data-notebook-recording="me-01"] a',
      );
      assert(another);
      await act(async () => {
        another.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      });
      await until(
        () =>
          receiver.textContent?.includes("Your current recording or file preview is unchanged") ===
          true,
      );
      expect(panel.isOpen()).toBe(true);
      expect(receiver.querySelector("fieldset")).not.toBeNull();
      expect(session.getSnapshot()).toBe(initial);
      expect(restores).toBe(0);
      expect(navigations).toBe(0);
    } finally {
      navigation.mockRestore();
      panel.dispose();
      await act(async () => root.unmount());
      receiver.remove();
      notebookHost.remove();
    }
  });

  test("a second same-page click supersedes a pending preview even when the marker does not change", async () => {
    const first = savedEntry();
    const second = savedEntry("private-recording-two");
    const notebook = getNotebookStore();
    expect(notebook.add(first).ok).toBe(true);
    expect(notebook.add(second).ok).toBe(true);
    window.history.replaceState(null, "", "/lab/me-01/");
    const host = document.createElement("div");
    const source = document.createElement("div");
    document.body.append(host, source);
    const root = createRoot(host);
    appendRecordingView(source, first, () => {});
    appendRecordingView(source, second, () => {});
    const links = source.querySelectorAll<HTMLAnchorElement>("a");
    const pendingLoads: Array<(value: typeof notebook) => void> = [];
    const loadStore = () =>
      new Promise<typeof notebook>((resolve) => {
        pendingLoads.push(resolve);
      });
    const opened: Array<typeof first.recording> = [];
    try {
      await act(async () => {
        root.render(
          <RecordingNotebookControls
            experimentId="me-01"
            recording={null}
            title="My experiment"
            onOpen={(recording) => opened.push(recording)}
            loadStore={loadStore}
          />,
        );
      });
      expect(pendingLoads).toHaveLength(0);
      await act(async () => {
        links[0]?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        links[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      });
      expect(pendingLoads).toHaveLength(2);
      expect(window.location.hash).toBe(NOTEBOOK_PREVIEW_HASH);
      const selected = sessionStorage.getItem(NOTEBOOK_RECORDING_LAUNCH_KEY);
      expect(selected).toContain(second.id);
      await act(async () => pendingLoads[0]?.(notebook));
      expect(opened).toHaveLength(0);
      expect(sessionStorage.getItem(NOTEBOOK_RECORDING_LAUNCH_KEY)).toBe(selected);
      await act(async () => pendingLoads[1]?.(notebook));
      expect(opened).toEqual([second.recording]);
      expect(window.location.hash).toBe("");
      expect(sessionStorage.getItem(NOTEBOOK_RECORDING_LAUNCH_KEY)).toBeNull();
      expect(window.location.href).not.toContain(second.id);
    } finally {
      await act(async () => root.unmount());
      host.remove();
      source.remove();
    }
  });

  test("a late notebook load cannot displace a newer file preview or recording, and unmount cannot consume it", async () => {
    const entry = savedEntry();
    const notebook = getNotebookStore();
    expect(notebook.add(entry).ok).toBe(true);
    const context = recordingLaunchStorage();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    let complete: ((value: typeof notebook) => void) | undefined;
    const loadStore = () =>
      new Promise<typeof notebook>((resolve) => {
        complete = resolve;
      });
    let opened = 0;
    const onOpen = () => {
      opened++;
    };
    try {
      expect(prepareRecordingLaunch(entry, context)).toBe(true);
      window.history.replaceState(null, "", "/lab/me-01/" + NOTEBOOK_PREVIEW_HASH);
      await act(async () => {
        root.render(
          <RecordingNotebookControls
            experimentId="me-01"
            recording={null}
            title="My experiment"
            onOpen={onOpen}
            loadStore={loadStore}
          />,
        );
      });
      assert(complete);
      await act(async () => {
        root.render(
          <RecordingNotebookControls
            experimentId="me-01"
            recording={null}
            title="My experiment"
            automaticPreviewAllowed={false}
            onOpen={onOpen}
            loadStore={loadStore}
          />,
        );
      });
      await act(async () => {
        complete?.(notebook);
      });
      expect(opened).toBe(0);
      expect(host.textContent).toContain("Your current recording or file preview is unchanged");
      expect(sessionStorage.getItem(NOTEBOOK_RECORDING_LAUNCH_KEY)).toBeNull();
      await act(async () => root.unmount());

      const secondRoot = createRoot(host);
      expect(prepareRecordingLaunch(entry, context)).toBe(true);
      window.history.replaceState(null, "", "/lab/me-01/" + NOTEBOOK_PREVIEW_HASH);
      await act(async () => {
        secondRoot.render(
          <RecordingNotebookControls
            experimentId="me-01"
            recording={null}
            title="My experiment"
            onOpen={onOpen}
            loadStore={loadStore}
          />,
        );
      });
      const resolveAfterUnmount = complete;
      assert(resolveAfterUnmount);
      await act(async () => secondRoot.unmount());
      await act(async () => {
        resolveAfterUnmount(notebook);
      });
      expect(opened).toBe(0);
      expect(sessionStorage.getItem(NOTEBOOK_RECORDING_LAUNCH_KEY)).not.toBeNull();
    } finally {
      host.remove();
    }
  });

  test("only the public preview marker is cleared from history", () => {
    window.history.replaceState(
      { retained: true },
      "",
      "/lab/me-01/?detail=2" + NOTEBOOK_PREVIEW_HASH,
    );
    clearRecordingPreviewMarker();
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(
      "/lab/me-01/?detail=2",
    );
    expect(window.history.state).toEqual({ retained: true });
    window.history.replaceState(null, "", "/lab/me-01/#another-section");
    clearRecordingPreviewMarker();
    expect(window.location.hash).toBe("#another-section");
  });

  test("a delayed preview yields to a new navigation or a newly selected notebook entry", async () => {
    const first = savedEntry();
    const second = savedEntry("private-recording-two");
    const notebook = getNotebookStore();
    expect(notebook.add(first).ok).toBe(true);
    expect(notebook.add(second).ok).toBe(true);
    const context = recordingLaunchStorage();
    for (const newer of ["navigation", "selection"] as const) {
      const host = document.createElement("div");
      document.body.append(host);
      const root = createRoot(host);
      let complete: ((value: typeof notebook) => void) | undefined;
      const loadStore = () =>
        new Promise<typeof notebook>((resolve) => {
          complete = resolve;
        });
      let opened = 0;
      try {
        expect(prepareRecordingLaunch(first, context)).toBe(true);
        window.history.replaceState(null, "", "/lab/me-01/" + NOTEBOOK_PREVIEW_HASH);
        await act(async () => {
          root.render(
            <RecordingNotebookControls
              experimentId="me-01"
              recording={null}
              title="My experiment"
              onOpen={() => {
                opened++;
              }}
              loadStore={loadStore}
            />,
          );
        });
        assert(complete);
        if (newer === "navigation") {
          window.history.replaceState(null, "", "/lab/me-01/#another-section");
        } else {
          expect(prepareRecordingLaunch(second, context)).toBe(true);
        }
        const expected = sessionStorage.getItem(NOTEBOOK_RECORDING_LAUNCH_KEY);
        await act(async () => {
          complete?.(notebook);
        });
        expect(opened).toBe(0);
        if (newer === "navigation") {
          expect(window.location.hash).toBe("#another-section");
          expect(sessionStorage.getItem(NOTEBOOK_RECORDING_LAUNCH_KEY)).toBeNull();
        } else {
          expect(window.location.hash).toBe(NOTEBOOK_PREVIEW_HASH);
          expect(sessionStorage.getItem(NOTEBOOK_RECORDING_LAUNCH_KEY)).toBe(expected);
        }
      } finally {
        await act(async () => root.unmount());
        host.remove();
        sessionStorage.clear();
      }
    }
  });
});
