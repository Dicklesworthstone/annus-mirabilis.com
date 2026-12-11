"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { lazy, Suspense, useEffect, useState } from "react";
import type { JourneySourceNavigation } from "./sourceHandoff.ts";

// A normal paper visit does not load the recording decoder or the return controller.
const SourceReturnNavigation = lazy(() => import("./SourceReturnNavigation.tsx"));

export function SourceReturnTrail({
  navigation,
}: {
  navigation: readonly JourneySourceNavigation[];
}) {
  const pathname = usePathname() ?? "";
  const query = useSearchParams();
  const search = query?.toString() ?? "";
  const requested = Boolean(query?.has("journey-source") || query?.has("journey-recording"));
  const paper = navigation.find(
    (item) => pathname === `/papers/${item.paper}` || pathname.startsWith(`/papers/${item.paper}/`),
  )?.paper;
  const [activePaper, setActivePaper] = useState<string | null>(null);
  useEffect(() => {
    if (requested && paper) setActivePaper(paper);
    else if (activePaper !== paper) setActivePaper(null);
  }, [requested, paper, activePaper]);
  if (!paper || (!requested && activePaper !== paper)) return null;
  return (
    <Suspense fallback={null}>
      <SourceReturnNavigation
        key={paper}
        pathname={pathname}
        search={search}
        navigation={navigation}
      />
    </Suspense>
  );
}
