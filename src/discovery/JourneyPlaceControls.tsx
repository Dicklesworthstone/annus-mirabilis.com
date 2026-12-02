"use client";

import { type MouseEvent, useRef } from "react";
import { encodeJourneyPlace, type JourneyPlaceManifest, readJourneyPlace } from "./journeyPlace.ts";
import type { NoteManifest } from "./notebook.ts";
import { useDiscoveryNotebook } from "./notes/context.tsx";
import { useJourneyPlace } from "./useJourneyPlace.ts";
import "./journeyPlace.css";

/** Every authored stage already receives the real guide revision from its notes provider. */
export function SaveJourneyPlace({ stageId }: { stageId: string }) {
  const notebook = useDiscoveryNotebook();
  const stage = notebook?.manifest.stages.find((item) => item.id === stageId);
  if (!notebook || !stage) return null;
  return <PlaceButton manifest={notebook.manifest} stageId={stageId} />;
}

function PlaceButton({ manifest, stageId }: { manifest: NoteManifest; stageId: string }) {
  const view = useJourneyPlace(manifest.paper);
  const value = encodeJourneyPlace(manifest, stageId);
  if (value === null) return null;
  const savedHere = view.raw === value;
  const title = manifest.stages.find((stage) => stage.id === stageId)?.title ?? "";
  return (
    <div
      className="journey-place-actions"
      data-journey-place-step={stageId}
      data-saved={savedHere ? "true" : undefined}
    >
      <a
        href={`/discover/${manifest.paper}/#${stageId}`}
        aria-label={`Link to this step: ${title}`}
      >
        Link to this step
      </a>
      <button
        type="button"
        hidden={!view.ready}
        onClick={() => view.choose(value)}
        aria-label={`Save my place here: ${title}`}
      >
        Save my place here
      </button>
      {savedHere && (
        <p className="fine" role="status" aria-atomic="true">
          {view.message}
        </p>
      )}
      <noscript>
        <p className="fine">
          Saving a place needs JavaScript. You can bookmark the link to this step.
        </p>
      </noscript>
    </div>
  );
}

/** Ordinary links always work; a same-page resume also returns keyboard focus to the named stage. */
function focusResumedStage(event: MouseEvent<HTMLAnchorElement>) {
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
    return;
  const href = new URL(event.currentTarget.href);
  if (href.pathname !== window.location.pathname || href.search !== window.location.search) return;
  const target = document.getElementById(decodeURIComponent(href.hash.slice(1)));
  if (target) window.requestAnimationFrame(() => target.focus({ preventScroll: true }));
}

export function ResumeJourneyPlace({ manifest }: { manifest: JourneyPlaceManifest }) {
  const view = useJourneyPlace(manifest.paper);
  const host = useRef<HTMLElement>(null);
  const place = readJourneyPlace(view.raw, manifest);
  if (!view.ready || (place.kind === "empty" && !view.pending && !view.message)) return null;
  const stale =
    place.kind === "stale"
      ? place.reason === "revision"
        ? "Your saved place belongs to an earlier version of this route. It is kept until you choose a new place or clear it."
        : place.reason === "stage"
          ? "The saved step is not part of this route. Your saved place is kept; choose a step from the route."
          : "The saved place could not be read. It is kept until you choose a new place or clear it."
      : "";
  return (
    <section
      ref={host}
      className="journey-place"
      data-journey-place={manifest.paper}
      data-place-status={place.kind}
      tabIndex={-1}
      aria-label={`Saved place in ${manifest.title}`}
    >
      {place.kind === "available" && (
        <>
          <p>
            <a href={place.href} onClick={focusResumedStage}>
              Resume: {place.stage.title}
            </a>
          </p>
          <p className="fine">The question at this step: {place.stage.question}</p>
        </>
      )}
      {stale && <p className="fine">{stale}</p>}
      {(view.raw !== undefined || view.pending) && (
        <div className="journey-place-actions">
          {view.raw !== undefined && (
            <button
              type="button"
              onClick={() => {
                view.choose();
                host.current?.focus();
              }}
            >
              Clear this route's saved place
            </button>
          )}
          {view.pending && (
            <button
              type="button"
              onClick={() => {
                view.retry();
                host.current?.focus();
              }}
            >
              {view.conflict ? "Keep this page's place" : "Try saving the place again"}
            </button>
          )}
        </div>
      )}
      <p className="fine" role="status" aria-atomic="true">
        {view.message}
      </p>
    </section>
  );
}
