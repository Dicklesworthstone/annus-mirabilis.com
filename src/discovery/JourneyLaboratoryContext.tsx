"use client";

import { createContext, type ReactNode, useContext } from "react";
import { type JourneyNavigation, withJourneyReturn } from "./links.ts";

const JourneyContext = createContext<JourneyNavigation | null>(null);
const StageContext = createContext<string | null>(null);

/** Both contexts render on the server, so copied links and new tabs carry the same return step. */
export function JourneyLaboratoryProvider({
  journey,
  children,
}: Readonly<{ journey: JourneyNavigation; children: ReactNode }>) {
  return <JourneyContext.Provider value={journey}>{children}</JourneyContext.Provider>;
}

export function JourneyLaboratoryStage({
  stageId,
  children,
}: Readonly<{ stageId: string; children: ReactNode }>) {
  return <StageContext.Provider value={stageId}>{children}</StageContext.Provider>;
}

export function useJourneyLaboratoryHref(href: string): string {
  const journey = useContext(JourneyContext);
  const stageId = useContext(StageContext);
  return journey && stageId ? (withJourneyReturn(href, journey, stageId) ?? href) : href;
}

export function JourneyLaboratoryLink({
  href,
  children,
}: Readonly<{ href: string; children: ReactNode }>) {
  return <a href={useJourneyLaboratoryHref(href)}>{children}</a>;
}
