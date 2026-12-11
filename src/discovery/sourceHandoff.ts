import type { DiscoveryPaper } from "../content/schemas/discovery.ts";
import type { TapeV2 } from "../experiments/permalink/types.ts";
import { JOURNEY_QUERY_KEY, JOURNEY_STEP_QUERY_KEY } from "./journeyHandoff.ts";

export const JOURNEY_SOURCE_QUERY_KEY = "journey-source";
export const JOURNEY_RECORDING_QUERY_KEY = "journey-recording";
/** The entire relative address, including its source anchor, must fit the transport budget. */
export const MAX_SOURCE_HANDOFF_HREF_LENGTH = 2048;

export type JourneySourceJumpNavigation = Readonly<{
  id: string;
  path: string;
  anchor: string;
  label: string;
}>;

export type JourneySourceNavigation = Readonly<{
  paper: DiscoveryPaper;
  title: string;
  laboratory: string;
  step: string;
  jumps: readonly JourneySourceJumpNavigation[];
}>;

export type SourceReturnContext = Readonly<{
  paper: DiscoveryPaper;
  jumpId: string;
  recording: string;
}>;

export type SourceReturnTarget = Readonly<{
  href: string;
  journeyHref: string;
  title: string;
  paper: DiscoveryPaper;
  laboratory: string;
  step: string;
  sourceHref: string;
}>;

export type SourceReturnResolution =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "invalid"; notice: string }>
  | Readonly<{ kind: "ready"; context: SourceReturnContext; target: SourceReturnTarget }>;

export type JourneyRecordingReturnResolution =
  | Exclude<SourceReturnResolution, { kind: "ready" }>
  | Readonly<{
      kind: "ready";
      context: SourceReturnContext;
      target: SourceReturnTarget;
      tape: TapeV2;
    }>;

const NONE: Extract<SourceReturnResolution, { kind: "none" }> = Object.freeze({ kind: "none" });
const INVALID: Extract<SourceReturnResolution, { kind: "invalid" }> = Object.freeze({
  kind: "invalid",
  notice: "The saved laboratory link is unavailable. You can continue reading the paper.",
});
const INVALID_JOURNEY: JourneyRecordingReturnResolution = Object.freeze({
  kind: "invalid",
  notice: "The saved calculation is unavailable. You can continue using the guide.",
});
const RESERVED = [JOURNEY_QUERY_KEY, JOURNEY_SOURCE_QUERY_KEY, JOURNEY_RECORDING_QUERY_KEY];
const IDENTIFIER = /^[A-Za-z][A-Za-z0-9._-]{0,179}$/;

function hasUnsafeSpacing(address: string): boolean {
  for (const character of address) {
    const code = character.charCodeAt(0);
    if (code <= 32 || code === 127) return true;
  }
  return false;
}

/** Reading faces and sections share a paper, but a laboratory or another paper never does. */
export function sourcePaper(pathname: string): DiscoveryPaper | null {
  const match =
    /^\/papers\/(light-quanta|brownian-motion|special-relativity|mass-energy)(?:\/[A-Za-z0-9_-]+)*\/?$/.exec(
      pathname,
    );
  return (match?.[1] as DiscoveryPaper | undefined) ?? null;
}

function encodedRecording(recording: string): boolean {
  return (
    typeof recording === "string" &&
    recording.length > 0 &&
    recording.length <= MAX_SOURCE_HANDOFF_HREF_LENGTH &&
    /^[A-Za-z0-9_-]+$/.test(recording)
  );
}

function declaredJump(
  jumpId: string,
  navigation: JourneySourceNavigation,
): JourneySourceJumpNavigation | null {
  if (
    sourcePaper(`/papers/${navigation.paper}/`) !== navigation.paper ||
    !/^(?:bm|lq|sr|me)-[0-9]{2}$/.test(navigation.laboratory) ||
    !/^step-[0-9]{2}$/.test(navigation.step) ||
    !IDENTIFIER.test(jumpId)
  )
    return null;
  const matches = navigation.jumps.filter((jump) => jump.id === jumpId);
  const jump = matches.length === 1 ? matches[0] : undefined;
  return jump && sourcePaper(jump.path) === navigation.paper && IDENTIFIER.test(jump.anchor)
    ? jump
    : null;
}

function sourceQuery(context: SourceReturnContext): readonly [string, string][] {
  return [
    [JOURNEY_QUERY_KEY, context.paper],
    [JOURNEY_SOURCE_QUERY_KEY, context.jumpId],
    [JOURNEY_RECORDING_QUERY_KEY, context.recording],
  ];
}

/**
 * The publisher supplies its current owner recording, encoded without private predictions.
 * The source page carries it only for returning; its own laboratories never receive ?tape=.
 */
export function buildSourceHandoffHref(
  jumpId: string,
  encoded: string,
  navigation: JourneySourceNavigation,
): string | null {
  const jump = declaredJump(jumpId, navigation);
  if (!jump || !encodedRecording(encoded)) return null;
  const query = sourceQuery({ paper: navigation.paper, jumpId, recording: encoded })
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
  const href = `${jump.path}?${query}#${jump.anchor}`;
  return href.length <= MAX_SOURCE_HANDOFF_HREF_LENGTH ? href : null;
}

function contextNavigation(
  context: SourceReturnContext,
  navigationAll: readonly JourneySourceNavigation[],
): JourneySourceNavigation | null {
  const matches = navigationAll.filter((navigation) => navigation.paper === context.paper);
  const navigation = matches.length === 1 ? matches[0] : undefined;
  return navigation &&
    declaredJump(context.jumpId, navigation) &&
    encodedRecording(context.recording)
    ? navigation
    : null;
}

/**
 * Source reading and guide arrival share admission. The namespaced recording never becomes the
 * page's ?tape=, which could belong to an unrelated embedded instrument.
 */
async function admitReturn(
  search: string,
  pathname: string,
  paper: DiscoveryPaper | null,
  navigationAll: readonly JourneySourceNavigation[],
): Promise<JourneyRecordingReturnResolution> {
  const searchLength = search.length + (search.startsWith("?") ? 0 : 1);
  if (pathname.length + searchLength > MAX_SOURCE_HANDOFF_HREF_LENGTH || hasUnsafeSpacing(search))
    return INVALID;
  const query = new URLSearchParams(search);
  if (!RESERVED.some((key) => query.has(key))) return NONE;
  if (RESERVED.some((key) => query.getAll(key).length !== 1)) return INVALID;
  const jumpId = query.get(JOURNEY_SOURCE_QUERY_KEY);
  const recording = query.get(JOURNEY_RECORDING_QUERY_KEY);
  if (!paper || query.get(JOURNEY_QUERY_KEY) !== paper || !jumpId || !recording) return INVALID;
  const context: SourceReturnContext = { paper, jumpId, recording };
  const navigation = contextNavigation(context, navigationAll);
  if (!navigation) return INVALID;
  const sourceHref = buildSourceHandoffHref(jumpId, recording, navigation);
  const href = `/lab/${navigation.laboratory}/?tape=${recording}&${JOURNEY_QUERY_KEY}=${paper}&${JOURNEY_STEP_QUERY_KEY}=${navigation.step}`;
  const journeyQuery = sourceQuery(context)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
  const journeyHref = `/discover/${paper}/?${journeyQuery}#${navigation.step}`;
  if (
    !sourceHref ||
    href.length > MAX_SOURCE_HANDOFF_HREF_LENGTH ||
    journeyHref.length > MAX_SOURCE_HANDOFF_HREF_LENGTH
  )
    return INVALID;
  let tape: TapeV2;
  try {
    // Ordinary source reading does not load a tape codec. Only a handoff needs this admission.
    const { decodeTapePermalinkInBrowser } = await import(
      "../experiments/permalink/browserCodec.ts"
    );
    const decoded = await decodeTapePermalinkInBrowser(recording);
    if (
      decoded.kind !== "success" ||
      decoded.tape.tapeVersion !== 2 ||
      decoded.tape.experimentId !== navigation.laboratory ||
      (decoded.tape.predictions?.length ?? 0) > 0
    )
      return INVALID;
    tape = decoded.tape;
  } catch {
    return INVALID;
  }
  return {
    kind: "ready",
    context,
    tape,
    target: {
      href,
      journeyHref,
      title: navigation.title,
      paper,
      laboratory: navigation.laboratory,
      step: navigation.step,
      sourceHref,
    },
  };
}

/** Reading a passage admits a return address but never restores or calculates an experiment. */
export async function resolveSourceReturn(
  search: string,
  pathname: string,
  navigationAll: readonly JourneySourceNavigation[],
): Promise<SourceReturnResolution> {
  const result = await admitReturn(search, pathname, sourcePaper(pathname), navigationAll);
  return result.kind === "ready"
    ? { kind: "ready", context: result.context, target: result.target }
    : result;
}

/** The current guide alone may offer its primary owner's saved recording for explicit restore. */
export async function resolveJourneyRecordingReturn(
  search: string,
  pathname: string,
  navigation: JourneySourceNavigation,
): Promise<JourneyRecordingReturnResolution> {
  const expectedPath = `/discover/${navigation.paper}`;
  const paper =
    pathname === expectedPath || pathname === `${expectedPath}/` ? navigation.paper : null;
  const result = await admitReturn(search, pathname, paper, [navigation]);
  return result.kind === "invalid" ? INVALID_JOURNEY : result;
}

/**
 * Carry an already admitted return through native reading-face links. Keep existing query and
 * fragment bytes intact, and never replace another explicit return context. Callers resolve
 * relative links against the live page before passing a root-relative address here.
 */
export function propagateSourceReturnHref(
  href: string,
  context: SourceReturnContext,
  navigationAll: readonly JourneySourceNavigation[],
): string | null {
  if (
    href.length > MAX_SOURCE_HANDOFF_HREF_LENGTH ||
    hasUnsafeSpacing(href) ||
    href.includes("\\") ||
    !href.startsWith("/") ||
    href.startsWith("//")
  )
    return null;
  const hashAt = href.indexOf("#");
  const address = hashAt === -1 ? href : href.slice(0, hashAt);
  const fragment = hashAt === -1 ? "" : href.slice(hashAt);
  const queryAt = address.indexOf("?");
  const pathname = queryAt === -1 ? address : address.slice(0, queryAt);
  if (sourcePaper(pathname) !== context.paper) return null;
  const navigation = contextNavigation(context, navigationAll);
  if (!navigation || !buildSourceHandoffHref(context.jumpId, context.recording, navigation))
    return null;
  const search = queryAt === -1 ? "" : address.slice(queryAt + 1);
  const query = new URLSearchParams(search);
  const missing: string[] = [];
  for (const [key, value] of sourceQuery(context)) {
    const present = query.getAll(key);
    if (present.length > 1 || (present.length === 1 && present[0] !== value)) return null;
    if (present.length === 0) missing.push(`${key}=${encodeURIComponent(value)}`);
  }
  if (missing.length === 0) return href;
  const separator = queryAt === -1 ? "?" : search === "" || search.endsWith("&") ? "" : "&";
  const result = `${address}${separator}${missing.join("&")}${fragment}`;
  return result.length <= MAX_SOURCE_HANDOFF_HREF_LENGTH ? result : null;
}
