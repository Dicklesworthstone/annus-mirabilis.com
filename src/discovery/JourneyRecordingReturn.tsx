"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";
import { AfterHydration } from "../platform/hydration/AfterHydration.tsx";
import { useJourneyRecordingReturn } from "./JourneyRecordingContext.tsx";
import { resolveJourneyRecordingReturn } from "./sourceHandoff.ts";

/** Only this optional navigation aid waits for hydration; the experiment and guide remain static. */
export function JourneyRecordingReturn() {
  const controller = useJourneyRecordingReturn();
  if (!controller) return null;
  return (
    <AfterHydration>
      <JourneyRecordingReturnLocation />
    </AfterHydration>
  );
}

function JourneyRecordingReturnLocation() {
  const pathname = usePathname();
  const query = useSearchParams();
  return (
    <JourneyRecordingReturnControl
      pathname={pathname ?? window.location.pathname}
      search={query?.toString() ?? window.location.search}
    />
  );
}

/** Arrival offers a restore. Only the reader's button calls the existing scientific owner. */
export function JourneyRecordingReturnControl({
  pathname,
  search,
}: {
  pathname: string;
  search: string;
}) {
  const controller = useJourneyRecordingReturn();
  const navigation = controller?.navigation;
  const replaceIncoming = controller?.replaceIncoming;
  const generation = useRef(0);
  const location = useRef<string | null>(null);
  const load = useCallback(
    (path: string, query: string) => {
      if (!navigation || !replaceIncoming) return;
      const key = `${path}?${query.replace(/^\?/, "")}`;
      // A passage-anchor history change does not replace the saved calculation being restored.
      if (location.current === key) return;
      location.current = key;
      const ticket = ++generation.current;
      replaceIncoming(null);
      void resolveJourneyRecordingReturn(query, path, navigation).then((resolution) => {
        if (ticket === generation.current) replaceIncoming(resolution);
      });
    },
    [navigation, replaceIncoming],
  );

  useEffect(() => {
    load(pathname, search);
    return () => {
      generation.current++;
      location.current = null;
      replaceIncoming?.({ kind: "none" });
    };
  }, [load, pathname, search, replaceIncoming]);

  useEffect(() => {
    // Each history entry owns its recording. A tokenless visit never inherits a later one.
    const restoreLocation = () => load(window.location.pathname, window.location.search);
    window.addEventListener("popstate", restoreLocation);
    window.addEventListener("pageshow", restoreLocation);
    return () => {
      window.removeEventListener("popstate", restoreLocation);
      window.removeEventListener("pageshow", restoreLocation);
    };
  }, [load]);

  if (!controller || controller.state.phase === "none") return null;
  const { state, restore, cancel } = controller;
  return (
    <section
      className="journey-world-check no-print"
      aria-label="Your saved calculation"
      data-journey-recording-return={state.phase}
    >
      {state.incoming && (
        <p>You brought a saved {state.incoming.target.title} calculation back from the paper.</p>
      )}
      {state.phase === "loading" && <p role="status">Checking your saved calculation.</p>}
      {state.notice && <p role="status">{state.notice}</p>}
      {state.canRestore && (
        <button type="button" onClick={() => void restore()}>
          Restore saved calculation
        </button>
      )}
      {state.phase === "restoring" && (
        <button type="button" className="secondary" onClick={cancel}>
          Cancel restoration
        </button>
      )}
    </section>
  );
}
