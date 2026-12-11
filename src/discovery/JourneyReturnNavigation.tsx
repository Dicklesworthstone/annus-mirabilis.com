"use client";

import { useEffect, useState } from "react";
import { advanceJourneyReturn, type JourneyNavigation, type JourneyReturnState } from "./links.ts";

/** Only a declared guide/step/current-laboratory combination can offer a return link. */
export function JourneyReturnNavigation({
  navigation,
}: Readonly<{ navigation: readonly JourneyNavigation[] }>) {
  const [state, setState] = useState<JourneyReturnState | null>(null);
  useEffect(() => {
    const read = () =>
      setState((previous) =>
        advanceJourneyReturn(
          previous,
          window.location.search,
          window.location.pathname,
          navigation,
        ),
      );
    window.addEventListener("popstate", read);
    window.addEventListener("pageshow", read);
    read();
    return () => {
      window.removeEventListener("popstate", read);
      window.removeEventListener("pageshow", read);
    };
  }, [navigation]);
  const target = state?.target;
  if (!target) return null;
  return (
    <nav className="actions no-print" aria-label="Return to your discovery step">
      <a href={target.href}>
        Return to {target.title}: {target.stepTitle}
      </a>
    </nav>
  );
}
