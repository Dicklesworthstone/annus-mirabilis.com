import type { ReactNode } from "react";
import { JOURNEY_SOURCE_NAVIGATION } from "../../discovery/journeys/sourceNavigation.ts";
import { SourceReturnTrail } from "../../discovery/SourceReturnTrail.tsx";
import { AfterHydration } from "../../platform/hydration/AfterHydration.tsx";

export default function PapersLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <AfterHydration>
        <SourceReturnTrail navigation={JOURNEY_SOURCE_NAVIGATION} />
      </AfterHydration>
      {children}
    </>
  );
}
