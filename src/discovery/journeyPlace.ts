import type { DiscoveryPaper } from "../content/schemas/discovery.ts";

export type JourneyPlaceStage = Readonly<{ id: string; title: string; question: string }>;
export type JourneyPlaceManifest = Readonly<{
  paper: DiscoveryPaper;
  revision: string;
  title: string;
  stages: readonly JourneyPlaceStage[];
}>;
export type JourneyPlace =
  | Readonly<{ kind: "empty" }>
  | Readonly<{ kind: "available"; stage: JourneyPlaceStage; href: string }>
  | Readonly<{ kind: "stale"; reason: "revision" | "stage" | "invalid" }>;

/** Reserved choices belong to this owner, never to a fork, and keep v1 exports readable. */
export function journeyPlaceKey(paper: DiscoveryPaper): string {
  return `reading-place:${paper}`;
}

const validRevision = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(value);
const validStage = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z][a-z0-9-]{0,99}$/.test(value);

/** A reader explicitly chooses a current stage. No question, answer or generated URL is stored. */
export function encodeJourneyPlace(
  manifest: Readonly<{ revision: string; stages: readonly Readonly<{ id: string }>[] }>,
  stageId: string,
): string | null {
  if (
    !validRevision(manifest.revision) ||
    !validStage(stageId) ||
    !manifest.stages.some((stage) => stage.id === stageId)
  )
    return null;
  return JSON.stringify([1, manifest.revision, stageId]);
}

/** Imported or earlier places never become arbitrary links or relabel another revision's stage. */
export function readJourneyPlace(
  raw: string | undefined,
  manifest: JourneyPlaceManifest,
): JourneyPlace {
  if (raw === undefined) return { kind: "empty" };
  if (raw.length > 256) return { kind: "stale", reason: "invalid" };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { kind: "stale", reason: "invalid" };
  }
  if (
    !Array.isArray(value) ||
    value.length !== 3 ||
    value[0] !== 1 ||
    !validRevision(value[1]) ||
    !validStage(value[2])
  )
    return { kind: "stale", reason: "invalid" };
  if (value[1] !== manifest.revision) return { kind: "stale", reason: "revision" };
  const stage = manifest.stages.find((entry) => entry.id === value[2]);
  return stage
    ? {
        kind: "available",
        stage,
        href: `/discover/${manifest.paper}/#${encodeURIComponent(stage.id)}`,
      }
    : { kind: "stale", reason: "stage" };
}
