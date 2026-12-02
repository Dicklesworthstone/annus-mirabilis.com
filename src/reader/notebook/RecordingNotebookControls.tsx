"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { RecordedExperiment } from "../../experiments/permalink/recordedExperiments.ts";
import type { NotebookStore } from "./notebookStore.ts";
import type { NotebookRecording } from "./recordingEntry.ts";
import { recordingLaboratory } from "./recordingLaboratories.ts";
import {
  clearRecordingPreviewMarker,
  forgetRecordingLaunch,
  NOTEBOOK_PREVIEW_HASH,
  NOTEBOOK_RECORDING_LAUNCH_EVENT,
  readRecordingLaunch,
  recordingLaunchStorage,
  resolveRecordingLaunch,
} from "./recordingLaunch.ts";
import type { NotebookRecordingEntry } from "./schema.ts";

async function browserNotebook(): Promise<NotebookStore> {
  return (await import("./browserStore.ts")).getNotebookStore();
}

/**
 * Load notebook data after an explicit save/list action or a verified same-tab notebook link.
 * Opening an entry returns a preview to the recorder, never a replay command.
 */
export function RecordingNotebookControls({
  experimentId,
  recording,
  title,
  disabled = false,
  automaticPreviewAllowed = true,
  onRevealPreview,
  onOpen,
  loadStore = browserNotebook,
}: Readonly<{
  experimentId: string;
  recording: RecordedExperiment | null;
  title: string;
  disabled?: boolean;
  /** A delayed arrival must yield to work or a file preview started in this laboratory. */
  automaticPreviewAllowed?: boolean;
  onRevealPreview?: () => void;
  onOpen: (recording: NotebookRecording) => void;
  loadStore?: () => Promise<NotebookStore>;
}>) {
  const id = useId();
  const supported = recordingLaboratory(experimentId) !== null;
  const [entries, setEntries] = useState<readonly NotebookRecordingEntry[]>([]);
  const [showSaved, setShowSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const alive = useRef(false);
  const inFlight = useRef(false);
  const storeRef = useRef<NotebookStore | null>(null);
  const unsubscribe = useRef<(() => void) | null>(null);
  const latest = useRef({ disabled, automaticPreviewAllowed, onRevealPreview, onOpen });
  latest.current = { disabled, automaticPreviewAllowed, onRevealPreview, onOpen };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      unsubscribe.current?.();
      unsubscribe.current = null;
      storeRef.current = null;
    };
  }, []);

  const refresh = useCallback(
    (store: NotebookStore) => {
      if (!alive.current) return;
      setEntries(
        store
          .getSnapshot()
          .document.entries.filter(
            (entry): entry is NotebookRecordingEntry =>
              entry.kind === "recording" && entry.recording.experimentId === experimentId,
          ),
      );
    },
    [experimentId],
  );

  const watchStore = useCallback(
    (store: NotebookStore): NotebookStore => {
      store.open();
      if (storeRef.current !== store) {
        unsubscribe.current?.();
        unsubscribe.current = null;
        storeRef.current = store;
      }
      unsubscribe.current ??= store.subscribe(() => refresh(store));
      refresh(store);
      return store;
    },
    [refresh],
  );

  async function getStore(): Promise<NotebookStore | null> {
    if (storeRef.current) return storeRef.current;
    const store = await loadStore();
    if (!alive.current) return null;
    return watchStore(store);
  }

  useEffect(() => {
    let cancelPending: (() => void) | undefined;
    function openRequested() {
      // A second same-page notebook selection supersedes an unresolved earlier selection.
      if (cancelPending) {
        cancelPending();
        cancelPending = undefined;
        setBusy(false);
      }
      const context = recordingLaunchStorage();
      const requested = readRecordingLaunch(
        experimentId,
        window.location.pathname,
        window.location.hash,
        context,
      );
      if (requested.kind === "none") return;
      latest.current.onRevealPreview?.();
      if (requested.kind === "refused") {
        setError(requested.notice);
        clearRecordingPreviewMarker();
        return;
      }
      const launch = requested.launch;
      let live = true;
      cancelPending = () => {
        live = false;
        inFlight.current = false;
      };
      inFlight.current = true;
      setBusy(true);
      setError("");
      void loadStore()
        .then((store) => {
          if (!live) return;
          if (
            window.location.pathname !== recordingLaboratory(experimentId)?.href ||
            window.location.hash !== NOTEBOOK_PREVIEW_HASH
          ) {
            // A newer navigation wins even when the recorder itself has not unmounted.
            forgetRecordingLaunch(launch, context);
            return;
          }
          // A file import or a new in-page recording has priority over this delayed arrival.
          if (latest.current.disabled || !latest.current.automaticPreviewAllowed) {
            if (forgetRecordingLaunch(launch, context)) clearRecordingPreviewMarker();
            setMessage(
              "Your current recording or file preview is unchanged. Open a notebook recording from the list when you are ready.",
            );
            return;
          }
          const notebook = watchStore(store);
          const result = resolveRecordingLaunch(
            launch,
            notebook.getSnapshot().document,
            experimentId,
            context,
          );
          if (result.consumed) clearRecordingPreviewMarker();
          if (result.kind === "refused") {
            setError(result.notice);
            return;
          }
          setShowSaved(true);
          latest.current.onOpen(result.recording);
          setMessage(
            "The recording you chose in your notebook is selected for preview. No checkpoint has run.",
          );
        })
        .catch(() => {
          if (!live) return;
          if (forgetRecordingLaunch(launch, context)) clearRecordingPreviewMarker();
          setError(
            "The notebook could not open this saved experiment. Choose Show notebook recordings to try again. Nothing has run.",
          );
        })
        .finally(() => {
          if (!live) return;
          cancelPending = undefined;
          inFlight.current = false;
          setBusy(false);
        });
    }
    window.addEventListener(NOTEBOOK_RECORDING_LAUNCH_EVENT, openRequested);
    openRequested();
    return () => {
      // Keep the unconsumed receipt for an effect replay; no delayed callback may open it.
      window.removeEventListener(NOTEBOOK_RECORDING_LAUNCH_EVENT, openRequested);
      cancelPending?.();
    };
  }, [experimentId, loadStore, watchStore]);

  async function save() {
    if (!supported || !recording || disabled || inFlight.current) return;
    const captured = { ...recording, title };
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const [{ saveNotebookRecording }, store] = await Promise.all([
        import("./saveRecording.ts"),
        getStore(),
      ]);
      if (!alive.current || !store) return;
      const result = saveNotebookRecording(store, captured);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setShowSaved(true);
      setMessage("Kept a copy in your notebook. " + store.getSnapshot().message);
    } catch (reason) {
      if (alive.current)
        setError(
          reason instanceof Error
            ? reason.message
            : "This recording could not be saved. It is still here.",
        );
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function show() {
    if (!supported || disabled || inFlight.current) return;
    if (showSaved) {
      setShowSaved(false);
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const store = await getStore();
      if (!alive.current || !store) return;
      refresh(store);
      setShowSaved(true);
      setMessage(store.getSnapshot().message);
    } catch (reason) {
      if (alive.current)
        setError(reason instanceof Error ? reason.message : "The notebook could not be opened.");
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(false);
    }
  }

  function open(entry: NotebookRecordingEntry) {
    if (disabled || inFlight.current) return;
    // Notify synchronously so the recorder can invalidate an older file-import generation
    // before it starts any asynchronous notebook decoding.
    onOpen(entry.recording);
    setMessage("The saved recording is selected for preview. No checkpoint has run.");
  }

  if (!supported) return null;
  return (
    <section aria-labelledby={id + "-heading"} data-recording-notebook={experimentId}>
      <h4 id={id + "-heading"}>Keep this experiment in your notebook</h4>
      <p>
        Save a copy of the recording and your notes on this device. Opening a saved recording
        previews its stops; Restore remains a separate action.
      </p>
      <div className="actions">
        <button
          type="button"
          disabled={!recording || disabled || busy}
          onClick={() => {
            void save();
          }}
        >
          Save recording in notebook
        </button>
        <button
          type="button"
          disabled={disabled || busy}
          aria-expanded={showSaved}
          aria-controls={id + "-saved"}
          onClick={() => {
            void show();
          }}
        >
          {showSaved ? "Hide notebook recordings" : "Show notebook recordings"}
        </button>
        <a href="/notebook/">Open your notebook</a>
      </div>
      <div id={id + "-saved"} hidden={!showSaved}>
        {entries.length === 0 ? (
          <p>No recordings for this laboratory are saved in your notebook yet.</p>
        ) : (
          <ul>
            {entries.map((entry) => (
              <li key={entry.id}>
                <strong>{entry.title}</strong>
                {" — " +
                  entry.recording.stops.length +
                  " saved " +
                  (entry.recording.stops.length === 1 ? "stop" : "stops") +
                  ". "}
                <button
                  type="button"
                  disabled={disabled || busy}
                  onClick={() => {
                    void open(entry);
                  }}
                >
                  Open saved recording
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p role="status" aria-live="polite" aria-atomic="true">
        {busy ? "Opening notebook…" : message}
      </p>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
