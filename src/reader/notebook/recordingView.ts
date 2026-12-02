import { isScientificCheckpoint } from "../../experiments/permalink/recordedExperiments.ts";
import { recordingLaboratory } from "./recordingEntry.ts";
import {
  NOTEBOOK_PREVIEW_HASH,
  NOTEBOOK_RECORDING_LAUNCH_EVENT,
  prepareRecordingLaunch,
  recordingLaunchStorage,
} from "./recordingLaunch.ts";
import type { NotebookRecordingEntry } from "./schema.ts";

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = "",
): HTMLElementTagNameMap[K] {
  const result = document.createElement(tag);
  result.textContent = text;
  return result;
}

/** Private words stay in text nodes. Opening this view does not decode ranges, run or restore. */
export function appendRecordingView(
  host: HTMLElement,
  entry: NotebookRecordingEntry,
  download: (source: string, filename: string, type: string) => void,
): void {
  const laboratory = recordingLaboratory(entry.recording.experimentId);
  if (!laboratory) return;
  const section = element("section");
  section.setAttribute("data-notebook-recording", laboratory.experimentId);
  section.append(
    element(
      "p",
      "This recording preserves the saved settings, scientific checkpoints and your own stop notes. " +
        "A compatible replay is checked in the laboratory before its result is accepted.",
    ),
  );
  const open = element("a", "Preview this recording in " + laboratory.title);
  // A normal public link remains useful without JavaScript, in another tab, or with storage blocked.
  open.href = laboratory.href;
  open.addEventListener("click", (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey
    )
      return;
    const win = host.ownerDocument.defaultView;
    if (!win) return;
    const context = recordingLaunchStorage(() => win.sessionStorage);
    if (!prepareRecordingLaunch(entry, context)) return;
    try {
      // Only a confirmed private transfer adds this fixed, public marker. No entry ID or notes
      // enter the URL, and a failed transfer cannot accidentally select an older recording.
      if (win.location.pathname === laboratory.href) {
        // The header notebook can already be inside this laboratory. Keep its live session and
        // query, and notify the mounted recorder even when the public marker is already present.
        win.history.replaceState(
          win.history.state,
          "",
          win.location.pathname + win.location.search + NOTEBOOK_PREVIEW_HASH,
        );
        win.dispatchEvent(new Event(NOTEBOOK_RECORDING_LAUNCH_EVENT));
      } else win.location.assign(laboratory.href + NOTEBOOK_PREVIEW_HASH);
      event.preventDefault();
    } catch {
      // Keep the anchor's ordinary navigation when programmatic navigation is unavailable.
    }
  });
  section.append(
    open,
    element(
      "p",
      "The preview opens in this tab without running a checkpoint. If it cannot open automatically, " +
        "choose “Show notebook recordings” in the laboratory and open this recording there. Restore remains a separate action.",
    ),
  );
  const stops = element("ol");
  for (const stop of entry.recording.stops) {
    const item = element("li");
    item.append(element("h4", stop.label));
    if (stop.note) item.append(element("p", stop.note));
    const checkpoint = stop.tape.acceptedCheckpoint as Readonly<Record<string, unknown>>;
    item.append(
      element(
        "p",
        isScientificCheckpoint(checkpoint)
          ? "Saved scientific checkpoint. Restore verifies its accepted output digest."
          : "Saved settings only. Calculate these settings as a new run in the laboratory.",
      ),
    );
    if (stop.tape.streamVersion === "deterministic") {
      item.append(element("p", "Deterministic calculation; no random stream is used."));
    } else {
      const seed = element(
        "p",
        typeof stop.tape.seed === "string" ? "Exact seed: " : "No seeded stream declared.",
      );
      if (typeof stop.tape.seed === "string") seed.append(element("code", stop.tape.seed));
      item.append(seed);
    }
    const details = element("details");
    details.append(element("summary", "Saved settings"));
    details.append(element("pre", JSON.stringify(stop.tape.initialConditions, null, 2)));
    item.append(details);
    stops.append(item);
  }
  section.append(stops);
  const exportButton = element("button", "Download this recording");
  exportButton.type = "button";
  exportButton.className = "secondary";
  exportButton.addEventListener("click", () => {
    // The compact envelope is the recording owner's accepted JSON format, including all notes.
    download(
      JSON.stringify(entry.recording),
      laboratory.experimentId + "-experiment.json",
      "application/json;charset=utf-8",
    );
  });
  section.append(exportButton);
  host.append(section);
}
