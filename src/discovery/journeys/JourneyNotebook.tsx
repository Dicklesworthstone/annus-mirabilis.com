import type { ReactNode } from "react";
import { DISCOVERY_PAPERS } from "../../content/schemas/discovery.ts";
import { JourneyLaboratoryProvider } from "../JourneyLaboratoryContext.tsx";
import { JourneyRecordingProvider } from "../JourneyRecordingContext.tsx";
import type { NoteManifest } from "../notebook.ts";
import { DiscoveryNotebookProvider } from "../notes/context.tsx";
import { JOURNEY_LABORATORY_NAVIGATION } from "./laboratoryNavigation.ts";
import { journeyNoteManifest } from "./noteCompatibility.ts";
import { REAL_JOURNEYS } from "./realJourneys.ts";
import { JOURNEY_SOURCE_NAVIGATION } from "./sourceNavigation.ts";

/**
 * Server-component bridge. The authored records stay here; the client receives only the
 * current guide revision, stage identities and the questions and branch labels for its notes.
 */
export const JOURNEY_NOTE_MANIFESTS: readonly NoteManifest[] = Object.freeze(
  DISCOVERY_PAPERS.flatMap((paper) => {
    const journey = REAL_JOURNEYS.find((item) => item.paper === paper);
    return journey && journey.stages.length > 0
      ? [journeyNoteManifest(paper, journey.revision, journey.stages, journey.forks)]
      : [];
  }),
);

export function JourneyNotebook({
  paper,
  children,
}: {
  paper: NoteManifest["paper"];
  children: ReactNode;
}) {
  const manifest = JOURNEY_NOTE_MANIFESTS.find((item) => item.paper === paper);
  const journey = JOURNEY_LABORATORY_NAVIGATION.find((item) => item.paper === paper);
  const source = JOURNEY_SOURCE_NAVIGATION.find((item) => item.paper === paper);
  const content = manifest ? (
    <DiscoveryNotebookProvider manifest={manifest}>{children}</DiscoveryNotebookProvider>
  ) : (
    children
  );
  const recording = source ? (
    <JourneyRecordingProvider navigation={source}>{content}</JourneyRecordingProvider>
  ) : (
    content
  );
  return journey ? (
    <JourneyLaboratoryProvider journey={journey}>{recording}</JourneyLaboratoryProvider>
  ) : (
    recording
  );
}
