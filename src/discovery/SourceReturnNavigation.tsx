"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  type JourneySourceNavigation,
  resolveSourceReturn,
  type SourceReturnResolution,
  sourcePaper,
} from "./sourceHandoff.ts";
import { mountSourceReturnLinks } from "./sourceReturnLinks.ts";

type ReadyReturn = Extract<SourceReturnResolution, { kind: "ready" }>;
type LoadedReturn = { location: string; resolution: SourceReturnResolution };
const locationKey = (path: string, query: string) => `${path}?${new URLSearchParams(query)}`;

/** Reading never restores or runs the experiment; the named laboratory owns that operation. */
export default function SourceReturnNavigation({
  pathname,
  search,
  navigation,
}: {
  pathname: string;
  search: string;
  navigation: readonly JourneySourceNavigation[];
}) {
  const admitted = useRef<ReadyReturn | null>(null);
  const generation = useRef(0);
  const [loaded, setLoaded] = useState<LoadedReturn | null>(null);
  const load = useCallback(
    (path: string, query: string, retain: boolean) => {
      const ticket = ++generation.current;
      const previous = retain ? admitted.current : null;
      admitted.current = null;
      setLoaded(null);
      void resolveSourceReturn(query, path, navigation).then((resolution) => {
        if (ticket !== generation.current) return;
        const next =
          resolution.kind === "none" && previous && sourcePaper(path) === previous.context.paper
            ? previous
            : resolution;
        admitted.current = next.kind === "ready" ? next : null;
        setLoaded({ location: locationKey(path, query), resolution: next });
      });
    },
    [navigation],
  );
  useEffect(() => {
    load(pathname, search, true);
    return () => {
      generation.current++;
    };
  }, [load, pathname, search]);
  useEffect(() => {
    // A historical entry without a recording cannot inherit a later visit's calculation.
    const restore = () => load(window.location.pathname, window.location.search, false);
    window.addEventListener("popstate", restore);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("popstate", restore);
      window.removeEventListener("pageshow", restore);
    };
  }, [load]);

  const current = loaded?.location === locationKey(pathname, search) ? loaded.resolution : null;
  const context = current?.kind === "ready" ? current.context : null;
  // The queried <main> is route-owned; rebind when navigation replaces its descendants.
  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname rebinds a non-reactive DOM root
  useEffect(() => {
    const root = document.querySelector<HTMLElement>("main");
    if (root && context) return mountSourceReturnLinks(root, context, navigation);
  }, [context, navigation, pathname]);

  if (current?.kind === "invalid")
    return (
      <p className="no-print" role="status">
        {current.notice}
      </p>
    );
  if (current?.kind !== "ready") return null;
  return (
    <nav className="no-print" aria-label="Return to your saved calculation">
      <p>
        <a href={current.target.journeyHref}>
          Return to {current.target.title} with your saved calculation
        </a>
      </p>
      <p>Restore the saved calculation in the guide&rsquo;s experiment when you return.</p>
      <p>
        <a href={current.target.href}>Open the saved calculation in its laboratory</a>
      </p>
    </nav>
  );
}
