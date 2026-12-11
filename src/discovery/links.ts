import type { DiscoveryJourney } from "../content/schemas/discovery.ts";
import { JOURNEY_QUERY_KEY, JOURNEY_STEP_QUERY_KEY } from "./journeyHandoff.ts";

export type JourneyNavigation = Readonly<{
  paper: string;
  title: string;
  steps: readonly Readonly<{
    id: string;
    title: string;
    labs: readonly string[];
    /** Live authored stages already include their `step-` prefix. */
    anchor?: string;
  }>[];
}>;
export function journeyNavigation(journey: DiscoveryJourney): JourneyNavigation {
  return Object.freeze({
    paper: journey.paper,
    title: journey.title,
    steps: Object.freeze(
      journey.stages.map((s) =>
        Object.freeze({
          id: s.id,
          title: s.title,
          labs: Object.freeze(s.labs.map((l) => l.id)),
        }),
      ),
    ),
  });
}
export function stepHref(paper: string, step: string): string {
  if (
    !/^(?:light-quanta|brownian-motion|special-relativity|mass-energy)$/.test(paper) ||
    !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(step) ||
    step.length > 96
  )
    throw new TypeError("Invalid discovery address.");
  return `/discover/${paper}/#step-${step}`;
}
export function labHref(journey: DiscoveryJourney, stageId: string, labId: string): string {
  const stage = journey.stages.find((s) => s.id === stageId);
  if (!stage?.labs.some((lab) => lab.id === labId))
    throw new TypeError("That laboratory is not part of this discovery step.");
  const query = new URLSearchParams({
    [JOURNEY_QUERY_KEY]: journey.paper,
    [JOURNEY_STEP_QUERY_KEY]: stage.id,
  });
  return `/lab/${labId}/?${query}`;
}
export type JourneyReturn = Readonly<{ href: string; title: string; stepTitle: string }>;
/** Never accept a caller-provided return URL. A known guide, step AND current lab must match. */
export function resolveJourneyReturn(
  search: string,
  pathname: string,
  navigation: readonly JourneyNavigation[],
): JourneyReturn | null {
  if (search.length > 2048) return null;
  const query = new URLSearchParams(search);
  if (
    query.getAll(JOURNEY_QUERY_KEY).length !== 1 ||
    query.getAll(JOURNEY_STEP_QUERY_KEY).length !== 1
  )
    return null;
  const currentLab = /^\/lab\/([a-z]{2}-\d{2})\/?$/.exec(pathname)?.[1];
  if (!currentLab) return null;
  const journey = navigation.find((j) => j.paper === query.get(JOURNEY_QUERY_KEY));
  const step = journey?.steps.find((s) => s.id === query.get(JOURNEY_STEP_QUERY_KEY));
  if (!journey || !step?.labs.includes(currentLab)) return null;
  const href = journeyStepHref(journey, step);
  if (!href) return null;
  return Object.freeze({
    href,
    title: journey.title,
    stepTitle: step.title,
  });
}

/** Retain an admitted handoff through a lab's own settings/permalink updates.
 * Scope is this exact pathname: visiting another lab must not inherit it.
 * An explicit invalid handoff clears it instead of reviving an older address.
 */
export type JourneyReturnState = Readonly<{ pathname: string; target: JourneyReturn | null }>;
export function advanceJourneyReturn(
  previous: JourneyReturnState | null,
  search: string,
  pathname: string,
  navigation: readonly JourneyNavigation[],
): JourneyReturnState {
  const requested = resolveJourneyReturn(search, pathname, navigation);
  const query = new URLSearchParams(search.length <= 2048 ? search : "");
  const explicit =
    query.has(JOURNEY_QUERY_KEY) || query.has(JOURNEY_STEP_QUERY_KEY) || search.length > 2048;
  const target =
    requested ?? (!explicit && previous?.pathname === pathname ? previous.target : null);
  if (
    previous?.pathname === pathname &&
    previous.target?.href === target?.href &&
    previous.target?.title === target?.title &&
    previous.target?.stepTitle === target?.stepTitle
  )
    return previous;
  return Object.freeze({ pathname, target });
}

function journeyStepHref(
  journey: JourneyNavigation,
  step: JourneyNavigation["steps"][number],
): string | null {
  const anchor = step.anchor ?? `step-${step.id}`;
  if (
    !/^(?:light-quanta|brownian-motion|special-relativity|mass-energy)$/.test(journey.paper) ||
    !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(anchor) ||
    anchor.length > 101
  )
    return null;
  return `/discover/${journey.paper}/#${anchor}`;
}

/**
 * Add a declared return address to an existing laboratory link. Preserve every byte of its
 * settings, tape and fragment; a handoff is navigation, not permission to rewrite an experiment.
 */
export function withJourneyReturn(
  href: string,
  journey: JourneyNavigation,
  stageId: string,
): string | null {
  if (href.length > 2048) return null;
  for (const character of href) {
    const code = character.charCodeAt(0);
    if (code <= 32 || code === 127 || character === "\\") return null;
  }
  const match = /^\/lab\/([a-z]{2}-\d{2})\/(?:[?#]|$)/.exec(href);
  const stage = journey.steps.find((step) => step.id === stageId);
  if (!match?.[1] || !stage?.labs.includes(match[1]) || !journeyStepHref(journey, stage))
    return null;
  const hashAt = href.indexOf("#");
  const head = hashAt < 0 ? href : href.slice(0, hashAt);
  const hash = hashAt < 0 ? "" : href.slice(hashAt);
  const queryAt = head.indexOf("?");
  const query = new URLSearchParams(queryAt < 0 ? "" : head.slice(queryAt));
  if (query.has(JOURNEY_QUERY_KEY) || query.has(JOURNEY_STEP_QUERY_KEY)) {
    return query.getAll(JOURNEY_QUERY_KEY).length === 1 &&
      query.getAll(JOURNEY_STEP_QUERY_KEY).length === 1 &&
      query.get(JOURNEY_QUERY_KEY) === journey.paper &&
      query.get(JOURNEY_STEP_QUERY_KEY) === stageId
      ? href
      : null;
  }
  const joiner = queryAt < 0 ? "?" : /[?&]$/.test(head) ? "" : "&";
  const next = `${head}${joiner}${JOURNEY_QUERY_KEY}=${encodeURIComponent(journey.paper)}&${JOURNEY_STEP_QUERY_KEY}=${encodeURIComponent(stageId)}${hash}`;
  return next.length <= 2048 ? next : null;
}
