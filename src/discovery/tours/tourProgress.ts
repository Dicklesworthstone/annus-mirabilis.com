import { listQuarantine, quarantine } from "../../platform/storage/quarantine.ts";
import {
  type ReadResult,
  readRaw,
  type StorageContext,
  type WriteStatus,
  writeDocument,
} from "../../platform/storage/store.ts";

export const TOUR_PROGRESS_KEY = "am:tours:v1";
export type SavedTourPlace = Readonly<{
  tourId: string;
  revision: string;
  currentStep: string;
  visitedSteps: readonly string[];
  updatedAt: string;
}>;
type ProgressDocument = Readonly<{ schemaVersion: 1; tours: readonly SavedTourPlace[] }>;
const empty: ProgressDocument = { schemaVersion: 1, tours: [] };

function isPlace(value: unknown): value is SavedTourPlace {
  if (!value || typeof value !== "object") return false;
  const place = value as Partial<SavedTourPlace>;
  return (
    typeof place.tourId === "string" &&
    typeof place.revision === "string" &&
    typeof place.currentStep === "string" &&
    typeof place.updatedAt === "string" &&
    Array.isArray(place.visitedSteps) &&
    place.visitedSteps.includes(place.currentStep) &&
    place.visitedSteps.every((id: unknown) => typeof id === "string")
  );
}

/** Treat unreadable or future records as read-only; clearing them in Your data is explicit. */
export function readTourProgress(ctx: StorageContext): ReadResult<ProgressDocument> {
  const raw = readRaw(ctx, TOUR_PROGRESS_KEY);
  if (raw.status === "missing") return { status: "missing", value: empty };
  if (raw.value === undefined) return { status: raw.status };
  try {
    const doc: unknown = JSON.parse(raw.value);
    if (
      doc &&
      typeof doc === "object" &&
      "schemaVersion" in doc &&
      doc.schemaVersion === 1 &&
      "tours" in doc &&
      Array.isArray(doc.tours) &&
      doc.tours.every(isPlace)
    ) {
      return { status: "ok", value: { schemaVersion: 1, tours: doc.tours } };
    }
  } catch {
    // Preserve the original bytes below, including malformed JSON.
  }
  if (
    !listQuarantine(ctx).some(
      (entry) => entry.originalKey === TOUR_PROGRESS_KEY && entry.rawValue === raw.value,
    )
  ) {
    quarantine(ctx, TOUR_PROGRESS_KEY, raw.value, "unreadable-tour-progress");
  }
  return { status: "corrupt" };
}

/** A stop comes from the current catalogue. Saving after a revision change starts a fresh trail. */
export function updateTourProgress(
  ctx: StorageContext,
  tourId: string,
  stop: { revision: string; id: string } | null,
): WriteStatus | "corrupt" {
  const current = readTourProgress(ctx);
  if (!current.value) return current.status === "corrupt" ? "corrupt" : "unavailable";
  const tours = current.value.tours.filter((entry) => entry.tourId !== tourId);
  if (stop) {
    const previous = current.value.tours.find(
      (entry) => entry.tourId === tourId && entry.revision === stop.revision,
    );
    tours.push({
      tourId,
      revision: stop.revision,
      currentStep: stop.id,
      visitedSteps: [...new Set([...(previous?.visitedSteps ?? []), stop.id])],
      updatedAt: new Date().toISOString(),
    });
  }
  return writeDocument(ctx, TOUR_PROGRESS_KEY, { schemaVersion: 1, tours }).status;
}
