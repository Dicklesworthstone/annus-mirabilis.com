import { sectionAnchorOf } from "../../content/anchors.ts";
import { contentIdFromDomId } from "../anchors/paneIds.ts";
import { parseSplitPanesFromSearch } from "../viewMode.ts";

export type SplitSource = "parallel" | "german" | "english" | "gloss" | "reading" | "results";
export type SplitCompanion = "reading" | "results" | "facsimile";
export type SplitPane = "source" | "companion";
export const SPLIT_GLOSS_PREFIX = "split-gloss--";
export interface SplitSelection {
  readonly source: SplitSource;
  readonly companion: SplitCompanion;
  readonly reversed: boolean;
}

export const DEFAULT_SELECTION: SplitSelection = {
  source: "parallel",
  companion: "reading",
  reversed: false,
};

export const SOURCE_LABELS: Readonly<Record<SplitSource, string>> = {
  parallel: "German and English",
  german: "German source",
  english: "English translation",
  gloss: "Interlinear gloss",
  reading: "Explanation",
  results: "Results",
};
export const COMPANION_LABELS: Readonly<Record<SplitCompanion, string>> = {
  reading: "Explanation",
  results: "Results",
  facsimile: "Original journal scan",
};

const isSource = (face: string): face is SplitSource =>
  face === "parallel" ||
  face === "german" ||
  face === "english" ||
  face === "gloss" ||
  face === "reading";
const isCompanion = (face: string): face is SplitCompanion =>
  face === "reading" || face === "results" || face === "facsimile";

/** Reuse the reader's allowlist, then require a pair this renderer can actually show. */
export function splitSelectionFromSearch(search: string): {
  selection: SplitSelection;
  notice: string;
} {
  if (search.length > 4096) {
    return {
      selection: DEFAULT_SELECTION,
      notice: "The split settings could not be read. Showing the bilingual source and explanation.",
    };
  }
  const params = new URLSearchParams(search);
  const raw = params.getAll("panes");
  const [left, right] = parseSplitPanesFromSearch(search);
  if (raw.length > 0 && (raw.length !== 1 || raw[0] !== `${left},${right}`)) {
    return {
      selection: DEFAULT_SELECTION,
      notice: "The split settings could not be read. Showing the bilingual source and explanation.",
    };
  }
  // Results keeps its established companion role beside a source or explanation. Only its
  // scan comparison moves it into the primary role, so saved reading/results links retain
  // their pane identities, including when the displayed order is reversed.
  if (left === "results" && right === "facsimile") {
    return {
      selection: { source: "results", companion: "facsimile", reversed: false },
      notice: "",
    };
  }
  if (left === "facsimile" && right === "results") {
    return {
      selection: { source: "results", companion: "facsimile", reversed: true },
      notice: "",
    };
  }
  if (isSource(left) && isCompanion(right)) {
    return { selection: { source: left, companion: right, reversed: false }, notice: "" };
  }
  if (isCompanion(left) && isSource(right)) {
    return { selection: { source: right, companion: left, reversed: true }, notice: "" };
  }
  return {
    selection: DEFAULT_SELECTION,
    notice:
      "This pair is unavailable. Choose a source face beside the explanation, results, or scan, or compare the explanation, results, and scan in pairs. Showing the bilingual source and explanation.",
  };
}

/** Change only the split choice; detail, notation, passage and other reader state survive. */
export function withSplitSelection(url: URL, selection: SplitSelection): URL {
  const next = new URL(url);
  const pair = [selection.source, selection.companion];
  if (selection.reversed) pair.reverse();
  next.searchParams.set("panes", pair.join(","));
  return next;
}

export interface SplitLocation {
  readonly paper: string;
  readonly section: string;
  readonly sections: readonly string[];
  readonly argumentSections: Readonly<Record<string, string>>;
  /** Printed addresses that omit their section and result cards that can appear in several sections. */
  readonly recordedSections?: Readonly<Record<string, readonly string[]>>;
  /** Canonical static routes are supplied by the server's existing route owner. */
  readonly sectionHrefs: Readonly<Record<string, string>>;
  readonly faceHrefs: Readonly<Record<SplitSource | SplitCompanion, string>>;
}

/** Most source addresses name their section. Ship only the exceptions, plus each card's declared sections. */
export function splitRecordedSections(
  sources: ReadonlyMap<string, string> | undefined,
  cards: readonly { resultId: string; sectionAnchors: readonly string[] }[],
): Readonly<Record<string, readonly string[]>> {
  const entries: [string, readonly string[]][] = [];
  for (const [id, section] of sources ?? []) {
    if (sectionAnchorOf(id) !== section) entries.push([id, [section]]);
  }
  for (const card of cards) entries.push([`result-${card.resultId}`, card.sectionAnchors]);
  return Object.fromEntries(entries);
}

/** Whole-paper split opens one section. A deep link to another goes to its static section page. */
export function splitSectionDestination(url: URL, scope: SplitLocation): URL | null {
  let id: string;
  try {
    id = decodeURIComponent(url.hash.slice(1));
  } catch {
    return null;
  }
  if (id.length > 240) return null;
  id = contentIdFromDomId(id).replace(/^en-/, "");
  if (id.startsWith(SPLIT_GLOSS_PREFIX)) id = id.slice(SPLIT_GLOSS_PREFIX.length);
  if (id.startsWith("split-row-")) id = id.slice("split-row-".length);
  const recorded =
    scope.recordedSections && Object.hasOwn(scope.recordedSections, id)
      ? scope.recordedSections[id]
      : undefined;
  // A multi-section card can already be visible here. Otherwise use its first declared section.
  if (recorded?.includes(scope.section)) return null;
  const section = recorded?.[0] ?? scope.argumentSections[id] ?? sectionAnchorOf(id);
  if (!section || section === scope.section || !scope.sections.includes(section)) return null;
  const href = scope.sectionHrefs[section];
  if (!href) return null;
  const next = new URL(url);
  next.pathname = href;
  return next;
}
