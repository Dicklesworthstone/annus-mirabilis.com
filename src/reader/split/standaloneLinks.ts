import { parseAnchor } from "../../content/anchors.ts";
import type { Sr07Parameters } from "../../experiments/sr07/definition.ts";
import type { Sr08Parameters } from "../../experiments/sr08/definition.ts";
import type { Sr11Parameters } from "../../experiments/sr11/definition.ts";
import type { Sr12Parameters } from "../../experiments/sr12/definition.ts";
import { contentIdFromDomId, SECONDARY_PANE_PREFIX } from "../anchors/paneIds.ts";
import { crossesFaces } from "../faces/FaceSwitchAnchor.tsx";
import { parseDetail, parseNotation } from "../navigation/state.ts";
import { contentIdVariants } from "../weave/contentIds.ts";
import {
  SPLIT_GLOSS_PREFIX,
  type SplitCompanion,
  type SplitLocation,
  type SplitSource,
} from "./selection.ts";

type Face = SplitSource | SplitCompanion;
type Location = Pick<SplitLocation, "section" | "argumentSections" | "faceHrefs">;

// Exhaustive against the public units parameter owners, without loading their instruments.
const UNIT_LAYERS = {
  si: true,
  gaussian: true,
  "printed-gaussian": true,
  "modern-si": true,
} satisfies Record<
  | Sr07Parameters["unitLayer"]
  | Sr08Parameters["unitLayer"]
  | Sr11Parameters["unitLayer"]
  | Sr12Parameters["unitLayer"],
  true
>;

function fragment(hash: string): string | null {
  try {
    const id = decodeURIComponent(hash.replace(/^#/, ""));
    return id.length > 0 && id.length <= 240 ? id : null;
  } catch {
    return null;
  }
}

/** DOM namespaces distinguish panes; public destinations use the underlying content address. */
function contentAddress(id: string): string {
  let content = contentIdFromDomId(id).replace(/^en-/, "");
  if (content.startsWith(SPLIT_GLOSS_PREFIX)) content = content.slice(SPLIT_GLOSS_PREFIX.length);
  if (content.startsWith("split-row-")) content = content.slice("split-row-".length);
  return content;
}

function contentElement(root: HTMLElement, id: string): HTMLElement | null {
  for (const variant of new Set([id, ...contentIdVariants(id)])) {
    for (const candidate of [
      variant,
      `en-${variant}`,
      `${SECONDARY_PANE_PREFIX}${variant}`,
      `${SPLIT_GLOSS_PREFIX}${variant}`,
      `split-row-${variant}`,
    ]) {
      const element = root.ownerDocument.getElementById(candidate);
      if (element && root.contains(element)) return element;
    }
  }
  return null;
}

function enclosingAddress(
  root: HTMLElement,
  target: HTMLElement | null,
  accepts: (id: string) => boolean,
): string | null {
  for (let element = target; element && root.contains(element); element = element.parentElement) {
    const id = contentAddress(element.dataset.anchor ?? element.id);
    if (accepts(id)) return id;
  }
  return null;
}

/** Follow the authored relationship already printed beside the passage. Ambiguity keeps the section. */
function linkedAddress(
  root: HTMLElement,
  owner: Element | null,
  selector: string,
  accepts: (id: string) => boolean,
): string | null {
  const addresses = new Set<string>();
  for (const link of owner?.querySelectorAll<HTMLAnchorElement>(selector) ?? []) {
    const hash = fragment(new URL(link.href, root.ownerDocument.URL).hash);
    const id = hash ? contentAddress(hash) : "";
    if (accepts(id) && contentElement(root, id)) addresses.add(id);
  }
  return addresses.size === 1 ? ([...addresses][0] ?? null) : null;
}

function sourceAddress(root: HTMLElement, target: HTMLElement | null): string | null {
  // Explanation equations can have valid equation syntax without occurring in the printed
  // source. Only the source pane publishes direct source addresses; explanations use their
  // authored source links even when a nested model formula carries its own id.
  const sourceTarget = target?.closest("[data-split-source-content], [data-split-source-row]")
    ? target
    : null;
  return (
    enclosingAddress(root, sourceTarget, crossesFaces) ??
    linkedAddress(
      root,
      target?.closest(".split-argument, [data-clarification-anchor], [data-result-id]") ?? null,
      'a[data-split-go="source"], a[data-split-scan]',
      crossesFaces,
    )
  );
}

function scanAddress(root: HTMLElement, requested: string): string | null {
  const accepts = (id: string) => crossesFaces(id) || /^facsimile-page-[1-9]\d*$/.test(id);
  const viewer = root.querySelector<HTMLElement>("[data-facsimile-reader]");
  if (!viewer) return requested.length <= 240 && accepts(requested) ? requested : null;
  // A requested passage can be unresolved. Keep the page the reader actually sees in that case.
  if (requested === viewer.dataset.facsimileResolvedTarget && accepts(requested)) return requested;
  const page = viewer.querySelector<HTMLElement>('[data-facsimile-page-link][aria-current="page"]')
    ?.dataset.facsimileTarget;
  return page && accepts(page) ? page : null;
}

function readerContext(current: URL): URLSearchParams {
  const context = new URLSearchParams();
  if (current.search.length > 4096) return context;
  const single = (key: string) =>
    current.searchParams.getAll(key).length === 1 ? current.searchParams.get(key) : null;
  const detail = single("detail");
  if (detail !== null && parseDetail(detail) !== null) context.set("detail", detail);
  const notation = single("notation");
  if (notation !== null && parseNotation(notation) !== null) context.set("notation", notation);
  const lens = single("lens");
  if (lens === "paper" || lens === "modern") context.set("lens", lens);
  const units = single("units");
  if (units !== null && Object.hasOwn(UNIT_LAYERS, units)) context.set("units", units);
  return context;
}

/** Real hrefs preserve native new-tab/copy behavior without carrying split controls or private data. */
export function splitStandaloneHref(
  root: HTMLElement,
  scope: Location,
  face: Face,
  current: URL,
): string {
  const next = new URL(scope.faceHrefs[face], current);
  next.search = readerContext(current).toString();
  const raw = fragment(current.hash);
  const exact = raw ? root.ownerDocument.getElementById(raw) : null;
  const target =
    exact && root.contains(exact) ? exact : raw ? contentElement(root, contentAddress(raw)) : null;
  let anchor: string | null;
  if (face === "reading") {
    const isArgument = (id: string) => Object.hasOwn(scope.argumentSections, id);
    anchor =
      enclosingAddress(root, target, isArgument) ??
      linkedAddress(
        root,
        target?.closest("[data-split-source-row]") ?? null,
        'a[data-split-go="companion"]',
        isArgument,
      );
  } else if (face === "results") {
    anchor =
      enclosingAddress(root, target, (id) => {
        const parsed = parseAnchor(id);
        return parsed.ok && parsed.value.kind === "result";
      }) ?? sourceAddress(root, target);
  } else if (face === "facsimile") {
    anchor =
      scanAddress(
        root,
        root.dataset.splitScanTarget ?? current.searchParams.get("split-scan") ?? "",
      ) ?? sourceAddress(root, target);
  } else {
    anchor = sourceAddress(root, target);
  }
  next.hash = anchor ?? scope.section;
  return next.href;
}
