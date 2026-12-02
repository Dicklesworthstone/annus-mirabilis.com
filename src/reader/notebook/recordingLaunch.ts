import {
  NOTEBOOK_RECORDING_LAUNCH_KEY,
  sessionStorageKeyRegistry,
} from "../../platform/storage/keys.ts";
import {
  createStorageContext,
  readRaw,
  removeRaw,
  type StorageContext,
  writeRaw,
} from "../../platform/storage/store.ts";
import type { NotebookRecording } from "./recordingEntry.ts";
import { recordingLaboratory } from "./recordingLaboratories.ts";
import type { NotebookDocument, NotebookRecordingEntry } from "./schema.ts";

/** A public action marker, never an entry identifier or a serialized experiment. */
export const NOTEBOOK_PREVIEW_HASH = "#notebook-preview";
/** Public signals carry no saved-entry identifier, experiment payload or private text. */
export const NOTEBOOK_RECORDING_LAUNCH_EVENT = "am:notebook-recording-launch";
export const NOTEBOOK_RECORDING_PREVIEW_EVENT = "am:notebook-recording-preview";
export const RECORDING_LAUNCH_MAX_AGE_MS = 5 * 60 * 1000;

type LaunchIntent = Readonly<{
  schemaVersion: 1;
  entryId: string;
  experimentId: string;
  createdAt: number;
}>;
export type RecordingLaunch = Readonly<{ raw: string; intent: LaunchIntent }>;
type Refused = Readonly<{ kind: "refused"; notice: string }>;
export type RecordingLaunchRead =
  | Readonly<{ kind: "none" }>
  | Refused
  | Readonly<{ kind: "pending"; launch: RecordingLaunch }>;
export type RecordingLaunchResolution =
  | (Refused & Readonly<{ consumed: boolean }>)
  | Readonly<{ kind: "ready"; recording: NotebookRecording; consumed: true }>;

const FALLBACK =
  "Choose Show notebook recordings to select a saved experiment. No checkpoint has run.";
const unavailable = (): Refused => ({
  kind: "refused",
  notice: "The saved experiment could not be opened automatically in this tab. " + FALLBACK,
});

/** Same failure-tolerant storage owner, with a separate registered, ephemeral tab namespace. */
export function recordingLaunchStorage(getStorage: () => Storage = () => window.sessionStorage) {
  return createStorageContext({ registry: sessionStorageKeyRegistry, getStorage });
}

function validId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,80}$/u.test(value);
}
function withinByteLimit(raw: string, context: StorageContext): boolean {
  const registration = context.registry.get(NOTEBOOK_RECORDING_LAUNCH_KEY);
  return (
    !!registration &&
    (NOTEBOOK_RECORDING_LAUNCH_KEY.length + raw.length) * 2 <= registration.maxBytes
  );
}
function parseIntent(raw: string, context: StorageContext, now: number): LaunchIntent | null {
  if (!withinByteLimit(raw, context)) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).length !== 4 ||
    record.schemaVersion !== 1 ||
    !validId(record.entryId) ||
    typeof record.experimentId !== "string" ||
    !recordingLaboratory(record.experimentId) ||
    typeof record.createdAt !== "number" ||
    !Number.isSafeInteger(record.createdAt) ||
    record.createdAt < 0 ||
    !Number.isSafeInteger(now) ||
    record.createdAt > now ||
    now - record.createdAt > RECORDING_LAUNCH_MAX_AGE_MS
  )
    return null;
  return {
    schemaVersion: 1,
    entryId: record.entryId,
    experimentId: record.experimentId,
    createdAt: record.createdAt,
  };
}

/** Remove only the receipt we actually read; a newer selection belongs to its own navigation. */
export function forgetRecordingLaunch(
  launch: RecordingLaunch,
  context: StorageContext = recordingLaunchStorage(),
): boolean {
  const current = readRaw(context, NOTEBOOK_RECORDING_LAUNCH_KEY);
  if (current.status !== "ok" || current.value !== launch.raw) return false;
  removeRaw(context, NOTEBOOK_RECORDING_LAUNCH_KEY);
  return readRaw(context, NOTEBOOK_RECORDING_LAUNCH_KEY).status === "missing";
}

/**
 * An explicit same-tab click carries only a short-lived pointer. The notebook remains the owner
 * of every tape and private word. Failed or unconfirmed writes must use the ordinary lab link.
 */
export function prepareRecordingLaunch(
  entry: NotebookRecordingEntry,
  context: StorageContext = recordingLaunchStorage(),
  now = Date.now(),
): boolean {
  if (
    entry.kind !== "recording" ||
    !validId(entry.id) ||
    !recordingLaboratory(entry.recording.experimentId) ||
    !Number.isSafeInteger(now) ||
    now < 0
  )
    return false;
  const intent: LaunchIntent = {
    schemaVersion: 1,
    entryId: entry.id,
    experimentId: entry.recording.experimentId,
    createdAt: now,
  };
  const raw = JSON.stringify(intent);
  if (!withinByteLimit(raw, context)) return false;
  try {
    // An older pointer must not survive a failed attempt to replace it.
    removeRaw(context, NOTEBOOK_RECORDING_LAUNCH_KEY);
    if (readRaw(context, NOTEBOOK_RECORDING_LAUNCH_KEY).status !== "missing") return false;
    const saved = writeRaw(context, NOTEBOOK_RECORDING_LAUNCH_KEY, raw);
    if (saved.status !== "ok") {
      // An in-memory fallback cannot cross a document navigation.
      context.fallback.delete(NOTEBOOK_RECORDING_LAUNCH_KEY);
      return false;
    }
    const confirmed = readRaw(context, NOTEBOOK_RECORDING_LAUNCH_KEY);
    return confirmed.status === "ok" && confirmed.value === raw;
  } catch {
    context.fallback.delete(NOTEBOOK_RECORDING_LAUNCH_KEY);
    return false;
  }
}

/** Read without consuming: React may cancel an effect before the notebook chunk arrives. */
export function readRecordingLaunch(
  experimentId: string,
  pathname: string,
  hash: string,
  context: StorageContext = recordingLaunchStorage(),
  now = Date.now(),
): RecordingLaunchRead {
  const laboratory = recordingLaboratory(experimentId);
  if (!laboratory || pathname !== laboratory.href || hash !== NOTEBOOK_PREVIEW_HASH)
    return { kind: "none" };
  const stored = readRaw(context, NOTEBOOK_RECORDING_LAUNCH_KEY);
  if (stored.status !== "ok" || stored.value === undefined) return unavailable();
  const intent = parseIntent(stored.value, context, now);
  if (!intent || intent.experimentId !== experimentId) {
    removeRaw(context, NOTEBOOK_RECORDING_LAUNCH_KEY);
    return {
      kind: "refused",
      notice:
        "This experiment preview has expired or does not belong to this laboratory. " + FALLBACK,
    };
  }
  return { kind: "pending", launch: { raw: stored.value, intent } };
}

/**
 * Resolve against the current admitted notebook, then consume once. No decoding, replacement,
 * restoring or laboratory calculation is authorized by this handoff.
 */
export function resolveRecordingLaunch(
  launch: RecordingLaunch,
  document: NotebookDocument,
  experimentId: string,
  context: StorageContext = recordingLaunchStorage(),
  now = Date.now(),
): RecordingLaunchResolution {
  const current = readRaw(context, NOTEBOOK_RECORDING_LAUNCH_KEY);
  if (current.status !== "ok" || current.value !== launch.raw)
    return {
      kind: "refused",
      notice: "The selected experiment changed before its preview could open. " + FALLBACK,
      consumed: false,
    };
  const intent = parseIntent(current.value, context, now);
  const entry = intent ? document.entries.find((item) => item.id === intent.entryId) : undefined;
  const valid =
    intent?.experimentId === experimentId &&
    entry?.kind === "recording" &&
    entry.recording.experimentId === experimentId;
  if (!forgetRecordingLaunch(launch, context)) return { ...unavailable(), consumed: false };
  if (!valid || entry?.kind !== "recording")
    return {
      kind: "refused",
      notice:
        "This recording is missing, expired or no longer matches the saved experiment. " + FALLBACK,
      consumed: true,
    };
  return { kind: "ready", recording: entry.recording, consumed: true };
}

/** Remove only our public marker; preserve the route, query and other history state. */
export function clearRecordingPreviewMarker(win: Window = window): void {
  if (win.location.hash !== NOTEBOOK_PREVIEW_HASH) return;
  try {
    win.history.replaceState(win.history.state, "", win.location.pathname + win.location.search);
  } catch {
    // A blocked history write must not stop an inert preview or ordinary notebook controls.
  }
}
