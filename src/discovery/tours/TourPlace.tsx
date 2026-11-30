"use client";

import { useEffect, useState } from "react";
import { createStorageContext } from "../../platform/storage/store.ts";
import { readTourProgress, TOUR_PROGRESS_KEY, updateTourProgress } from "./tourProgress.ts";

const changed = "am-tour-place-change";
type Stop = Readonly<{ id: string; title: string; href: string }>;

function useProgress() {
  const [progress, setProgress] = useState<ReturnType<typeof readTourProgress>>();
  useEffect(() => {
    const refresh = () => setProgress(readTourProgress(createStorageContext()));
    const storage = (event: StorageEvent) => {
      if (event.key === TOUR_PROGRESS_KEY || event.key === null) refresh();
    };
    refresh();
    window.addEventListener(changed, refresh);
    window.addEventListener("storage", storage);
    window.addEventListener("pageshow", refresh);
    return () => {
      window.removeEventListener(changed, refresh);
      window.removeEventListener("storage", storage);
      window.removeEventListener("pageshow", refresh);
    };
  }, []);
  return progress;
}

async function change(tourId: string, stop: { revision: string; id: string } | null) {
  const write = () => updateTourProgress(createStorageContext(), tourId, stop);
  try {
    // Read the latest document inside the lock, so two tabs marking different tours keep both.
    const result = navigator.locks
      ? await navigator.locks.request(TOUR_PROGRESS_KEY, write)
      : write();
    if (result === "ok") {
      window.dispatchEvent(new Event(changed));
      return stop ? "Saved on this device." : "Cleared the saved place for this route.";
    }
    if (result === "corrupt")
      return "Your saved places could not be read. You can manage them in Your data.";
  } catch {
    // Restricted browser contexts can refuse the lock as well as storage access.
  }
  return "The change could not be saved on this device. You can still bookmark the stop.";
}

export function MarkTourStop({
  tourId,
  revision,
  id,
}: {
  tourId: string;
  revision: string;
  id: string;
}) {
  const [notice, setNotice] = useState("");
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  if (!ready) return null;
  return (
    <div className="guided-tour-actions">
      <button type="button" onClick={async () => setNotice(await change(tourId, { revision, id }))}>
        Save my place here
      </button>
      <span role="status">{notice}</span>
    </div>
  );
}

/** Only authored step ids can become links, even for imported or older device data. */
export function ResumeTour({
  tourId,
  revision,
  stops,
}: {
  tourId: string;
  revision: string;
  stops: readonly Stop[];
}) {
  const progress = useProgress();
  const [notice, setNotice] = useState("");
  const place = progress?.value?.tours.find((entry) => entry.tourId === tourId);
  const index =
    place?.revision === revision ? stops.findIndex((stop) => stop.id === place.currentStep) : -1;
  const stop = stops[index];
  return (
    <div id="saved-tour-place" className="guided-tour-actions">
      {place && (
        <>
          {stop ? (
            <a href={stop.href}>
              Resume at step {index + 1} of {stops.length}: {stop.title}
            </a>
          ) : (
            <span>Your saved place belongs to an earlier version. Choose a step below.</span>
          )}
          <button type="button" onClick={async () => setNotice(await change(tourId, null))}>
            Clear this route’s saved place
          </button>
        </>
      )}
      {(progress?.status === "unavailable" || progress?.status === "corrupt") && (
        <span>
          Saved places are unavailable. You can keep reading or{" "}
          <a href="/your-data/">open Your data</a>.
        </span>
      )}
      <span role="status">{notice}</span>
    </div>
  );
}

export function SavedTourList({ tours }: { tours: readonly { id: string; title: string }[] }) {
  const progress = useProgress();
  const saved = progress?.value?.tours ?? [];
  const available = tours.filter((tour) => saved.some((place) => place.tourId === tour.id));
  if (!available.length) return null;
  return (
    <section aria-labelledby="saved-tours">
      <h2 id="saved-tours">Your saved reading places</h2>
      <ul>
        {available.map((tour) => (
          <li key={tour.id}>
            <a href={`/tours/${tour.id}/#saved-tour-place`}>{tour.title}</a>
          </li>
        ))}
      </ul>
      <a href="/your-data/">Manage saved places on this device</a>
    </section>
  );
}
