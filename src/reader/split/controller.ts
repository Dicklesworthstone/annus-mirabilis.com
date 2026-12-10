import {
  COMPANION_LABELS,
  SOURCE_LABELS,
  SPLIT_GLOSS_PREFIX,
  type SplitCompanion,
  type SplitLocation,
  type SplitPane,
  type SplitSource,
  splitSectionDestination,
  splitSelectionFromSearch,
  withSplitSelection,
} from "./selection.ts";
import { splitStandaloneHref } from "./standaloneLinks.ts";

const modified = (event: MouseEvent) =>
  event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;

/** Enhance static text in place. No source, explanation or numerical value is fetched or recomputed. */
export function attachSplitReader(root: HTMLElement, scope: SplitLocation): () => void {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  if (!win) return () => {};
  const sourcePane = root.querySelector<HTMLElement>('[data-split-role="source"]');
  const companionPane = root.querySelector<HTMLElement>('[data-split-role="companion"]');
  const tabs = root.querySelector<HTMLElement>("[data-split-tabs]");
  const sourceTab = root.querySelector<HTMLAnchorElement>('[data-split-tab="source"]');
  const companionTab = root.querySelector<HTMLAnchorElement>('[data-split-tab="companion"]');
  const sourceChoice = root.querySelector<HTMLSelectElement>("[data-split-source-choice]");
  const companionChoice = root.querySelector<HTMLSelectElement>("[data-split-companion-choice]");
  const controls = root.querySelector<HTMLFieldSetElement>("[data-split-controls]");
  const explanation = root.querySelector<HTMLElement>("[data-split-explanation]");
  const results = root.querySelector<HTMLElement>("[data-split-results]");
  const sourceText = root.querySelector<HTMLElement>("[data-split-source-content]");
  const readingOption =
    companionChoice?.querySelector<HTMLOptionElement>('option[value="reading"]');
  const resultsOption =
    companionChoice?.querySelector<HTMLOptionElement>('option[value="results"]');
  const columns = root.querySelector<HTMLElement>("[data-split-columns]");
  if (
    !sourcePane ||
    !companionPane ||
    !tabs ||
    !sourceTab ||
    !companionTab ||
    !sourceChoice ||
    !companionChoice ||
    !controls ||
    !explanation ||
    !results ||
    !columns
  )
    return () => {};

  const media = win.matchMedia("(max-width: 48em)");
  let { selection, notice } = splitSelectionFromSearch(win.location.search);
  let active: SplitPane = "source";
  let frame: number | undefined;
  const panes = { source: sourcePane, companion: companionPane };
  const tabFor = { source: sourceTab, companion: companionTab };

  const explanationNext = explanation.nextSibling;
  const restoreExplanation = () => {
    if (explanation.parentNode !== companionPane)
      companionPane.insertBefore(explanation, explanationNext);
  };

  const resultsNext = results.nextSibling;
  const restoreResults = () => {
    if (results.parentNode !== companionPane) companionPane.insertBefore(results, resultsNext);
  };

  const standaloneLinks = "a[data-split-source-face-link], a[data-split-companion-face-link]";
  const refreshStandaloneLinks = () => {
    const current = new URL(win.location.href);
    for (const link of root.querySelectorAll<HTMLAnchorElement>(standaloneLinks)) {
      const face = link.hasAttribute("data-split-source-face-link")
        ? selection.source
        : selection.companion;
      link.href = splitStandaloneHref(root, scope, face, current);
    }
  };
  const prepareStandaloneLink = (event: Event) => {
    if ((event.target as Element | null)?.closest(standaloneLinks)) refreshStandaloneLinks();
  };

  const render = () => {
    root.dataset.splitEnhanced = "true";
    root.dataset.splitSource = selection.source;
    root.dataset.splitCompanion = selection.companion;
    root.dataset.splitScanTarget = new URL(win.location.href).searchParams.get("split-scan") ?? "";
    sourcePane.dataset.splitPane = selection.source;
    companionPane.dataset.splitPane = selection.companion;
    sourceChoice.value = selection.source;
    companionChoice.value = selection.companion;
    controls.disabled = false;
    controls.hidden = false;
    const status = root.querySelector<HTMLElement>("[data-split-notice]");
    if (status) {
      status.textContent = notice;
      status.hidden = notice.length === 0;
    }
    for (const el of root.querySelectorAll<HTMLElement>("[data-split-source-label]"))
      el.textContent = SOURCE_LABELS[selection.source];
    for (const el of root.querySelectorAll<HTMLElement>("[data-split-companion-label]"))
      el.textContent = COMPANION_LABELS[selection.companion];
    sourceTab.textContent = SOURCE_LABELS[selection.source];
    companionTab.textContent = COMPANION_LABELS[selection.companion];
    for (const el of sourcePane.querySelectorAll<HTMLElement>("[data-split-language]")) {
      const language = el.dataset.splitLanguage;
      el.hidden = !(
        language === selection.source ||
        (selection.source === "parallel" && (language === "german" || language === "english")) ||
        (selection.source === "gloss" && el.hasAttribute("data-split-gloss-fallback"))
      );
    }
    for (const el of sourcePane.querySelectorAll<HTMLElement>("[data-split-gloss-tools]"))
      el.hidden = selection.source !== "gloss";
    // Move the existing reading, including its open disclosures and clarification anchors.
    // Rendering another copy would give the same passage two fragment destinations.
    const primaryReading = selection.source === "reading";
    const primaryResults = selection.source === "results";
    if (sourceText) sourceText.hidden = primaryReading || primaryResults;
    if (readingOption) readingOption.disabled = primaryReading || primaryResults;
    if (resultsOption) resultsOption.disabled = primaryResults;
    if (primaryReading) {
      if (explanation.parentNode !== sourcePane) sourcePane.append(explanation);
    } else restoreExplanation();
    if (primaryResults) {
      if (results.parentNode !== sourcePane) sourcePane.append(results);
    } else restoreResults();
    explanation.hidden = !primaryReading && selection.companion !== "reading";
    results.hidden = !primaryResults && selection.companion !== "results";
    // Match DOM and visual order, including keyboard traversal and the screen-reader sequence.
    const order: readonly SplitPane[] = selection.reversed
      ? ["companion", "source"]
      : ["source", "companion"];
    const first = order[0];
    if (first && columns.firstElementChild !== panes[first]) columns.prepend(panes[first]);
    if (first && tabs.firstElementChild !== tabFor[first]) tabs.prepend(tabFor[first]);
    if (media.matches) tabs.setAttribute("role", "tablist");
    else tabs.removeAttribute("role");
    for (const pane of ["source", "companion"] as const) {
      const visible = !media.matches || active === pane;
      // Resizing a desktop comparison must not leave keyboard focus in its now-hidden pane.
      if (!visible && panes[pane].contains(doc.activeElement)) tabFor[active].focus();
      panes[pane].hidden = !visible;
      if (media.matches) {
        panes[pane].setAttribute("role", "tabpanel");
        panes[pane].setAttribute("aria-labelledby", tabFor[pane].id);
        panes[pane].tabIndex = 0;
        tabFor[pane].setAttribute("role", "tab");
        tabFor[pane].setAttribute("aria-selected", String(active === pane));
        tabFor[pane].setAttribute("aria-controls", panes[pane].id);
        tabFor[pane].tabIndex = active === pane ? 0 : -1;
      } else {
        panes[pane].removeAttribute("role");
        panes[pane].setAttribute("aria-labelledby", `split-${pane}-heading`);
        panes[pane].removeAttribute("tabindex");
        tabFor[pane].removeAttribute("role");
        tabFor[pane].removeAttribute("aria-selected");
        tabFor[pane].removeAttribute("aria-controls");
        tabFor[pane].removeAttribute("tabindex");
      }
    }
    const sourceLink = root.querySelector<HTMLAnchorElement>("[data-split-source-face-link]");
    if (sourceLink) {
      sourceLink.textContent = primaryReading
        ? "Open this explanation on its own"
        : primaryResults
          ? "Open these results on their own"
          : "Open this source on its own";
    }
    const companionLink = root.querySelector<HTMLAnchorElement>("[data-split-companion-face-link]");
    if (companionLink) {
      companionLink.textContent =
        selection.companion === "reading"
          ? "Open this explanation on its own"
          : selection.companion === "facsimile"
            ? "Open this scan on its own"
            : "Open these results on their own";
    }
    refreshStandaloneLinks();
    for (const link of root.querySelectorAll<HTMLAnchorElement>("[data-split-section-link]")) {
      const next = withSplitSelection(new URL(link.href), selection);
      const current = new URL(win.location.href);
      next.search = current.search;
      next.searchParams.set(
        "panes",
        withSplitSelection(current, selection).searchParams.get("panes") ?? "parallel,reading",
      );
      next.searchParams.delete("split-pane");
      next.searchParams.delete("split-scan");
      link.href = next.href;
    }
  };

  const write = (mode: "push" | "replace", hash?: string, scan?: string) => {
    const next = withSplitSelection(new URL(win.location.href), selection);
    next.searchParams.set("split-pane", active);
    if (hash !== undefined) next.hash = hash;
    if (scan !== undefined) next.searchParams.set("split-scan", scan);
    if (next.href !== win.location.href)
      win.history[mode === "push" ? "pushState" : "replaceState"](win.history.state, "", next);
    notice = "";
    render();
  };

  const revealHash = (focus: boolean) => {
    let id: string;
    try {
      id = decodeURIComponent(win.location.hash.slice(1));
    } catch {
      return;
    }
    if (!id || id.length > 240) return;
    let target = doc.getElementById(id);
    if (selection.source === "gloss") {
      const glossTarget = doc.getElementById(`${SPLIT_GLOSS_PREFIX}${id}`);
      if (glossTarget && sourcePane.contains(glossTarget)) target = glossTarget;
    }
    if (!target || !root.contains(target)) return;
    const original = target;
    const incomingSelection = selection;
    // Keep the result beside a requested explanation and preserve the result's screen position.
    if (selection.source === "results" && explanation.contains(target)) {
      selection = { source: "reading", companion: "results", reversed: !selection.reversed };
      render();
    }
    if (companionPane.contains(target)) {
      active = "companion";
      // Pane and heading hashes are shared by both choices. Only an actual content target
      // overrides the saved choice; otherwise Results would turn into Explanation on reload.
      if (results.contains(target)) selection = { ...selection, companion: "results" };
      else if (explanation.contains(target)) selection = { ...selection, companion: "reading" };
    } else if (sourcePane.contains(target)) {
      active = "source";
      if (sourceText?.contains(target)) {
        if (selection.source === "reading") {
          selection = { ...selection, source: "parallel" };
        } else if (selection.source === "results") {
          selection = { source: "parallel", companion: "results", reversed: !selection.reversed };
        }
      }
      const language = target.closest<HTMLElement>("[data-split-language]");
      if (
        language &&
        (selection.source !== "parallel" || language.dataset.splitLanguage === "gloss") &&
        language.dataset.splitLanguage !== selection.source
      ) {
        const row = target.closest<HTMLElement>("[data-split-source-row]");
        target =
          row?.querySelector<HTMLElement>(`[data-split-language="${selection.source}"]`) ??
          row ??
          target;
      }
    }
    if (selection !== incomingSelection) write("replace");
    else render();
    for (
      let parent = original.parentElement;
      parent && parent !== root;
      parent = parent.parentElement
    ) {
      if (parent.tagName === "DETAILS") (parent as HTMLDetailsElement).open = true;
    }
    if (frame !== undefined) win.cancelAnimationFrame(frame);
    const landing = target;
    frame = win.requestAnimationFrame(() => {
      landing.scrollIntoView?.({ block: "start" });
      if (focus) {
        if (!landing.hasAttribute("tabindex")) landing.tabIndex = -1;
        landing.focus({ preventScroll: true });
      }
    });
  };

  const restore = () => {
    const url = new URL(win.location.href);
    const destination = splitSectionDestination(url, scope);
    if (destination) {
      win.location.replace(destination.href);
      return;
    }
    ({ selection, notice } = splitSelectionFromSearch(url.search));
    active =
      url.searchParams.get("split-pane") === "companion"
        ? "companion"
        : selection.reversed
          ? "companion"
          : "source";
    if (url.searchParams.get("split-pane") === "source") active = "source";
    render();
    revealHash(false);
  };

  const onChange = (event: Event) => {
    if (event.target === sourceChoice) {
      const source = sourceChoice.value as SplitSource;
      const companion =
        source === "results"
          ? "facsimile"
          : source === "reading" && selection.companion === "reading"
            ? "results"
            : selection.companion;
      selection = { ...selection, source, companion };
      active = "source";
    } else if (event.target === companionChoice) {
      selection = { ...selection, companion: companionChoice.value as SplitCompanion };
      active = "companion";
    } else return;
    write("push", panes[active].id);
  };

  const onClick = (event: MouseEvent) => {
    prepareStandaloneLink(event);
    if (modified(event)) return;
    const target = event.target as Element | null;
    const tab = target?.closest<HTMLElement>("[data-split-tab]");
    if (tab) {
      event.preventDefault();
      active = tab.dataset.splitTab === "companion" ? "companion" : "source";
      write("push", panes[active].id);
      return;
    }
    if (target?.closest("[data-split-swap]")) {
      selection = { ...selection, reversed: !selection.reversed };
      write("push");
      return;
    }
    const scan = target?.closest<HTMLAnchorElement>("a[data-split-scan]")?.dataset.splitScan;
    if (scan) {
      event.preventDefault();
      const fromResults = results.contains(target);
      const source = fromResults
        ? "results"
        : explanation.contains(target)
          ? "reading"
          : selection.source;
      selection = {
        ...selection,
        source,
        companion: "facsimile",
        reversed:
          fromResults && selection.source !== "results" ? !selection.reversed : selection.reversed,
      };
      active = "companion";
      write("push", companionPane.id, scan);
      revealHash(true);
      return;
    }
    const crossLink = target?.closest<HTMLAnchorElement>("a[data-split-go]");
    if (crossLink) {
      event.preventDefault();
      if (crossLink.dataset.splitGo === "source") {
        active = "source";
        if (selection.source === "reading")
          selection = { ...selection, source: "parallel", companion: "reading" };
      } else if (selection.source === "results") {
        selection = { source: "reading", companion: "results", reversed: !selection.reversed };
        active = "source";
      } else if (selection.source === "reading") {
        active = "source";
      } else {
        active = "companion";
        selection = { ...selection, companion: "reading" };
      }
      write("push", new URL(crossLink.href).hash);
      revealHash(true);
      return;
    }
    // Sentence-alignment controls can reveal the other language even from a single-language face.
    if (
      sourcePane.contains(target) &&
      target?.closest('[data-action="show-aligned-source"], [data-action="show-aligned-target"]') &&
      selection.source !== "parallel"
    ) {
      selection = { ...selection, source: "parallel" };
      write("replace");
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as Element | null;
    if (!media.matches || !target?.closest("[data-split-tab]")) return;
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    if (event.key === "Home") active = selection.reversed ? "companion" : "source";
    else if (event.key === "End") active = selection.reversed ? "source" : "companion";
    else active = active === "source" ? "companion" : "source";
    write("replace", panes[active].id);
    tabFor[active].focus();
  };

  const sourceKeys = (event: KeyboardEvent) => {
    // The existing alignment controller navigates German sentences. Let an English-only pane
    // retain ordinary page scrolling rather than attempting to focus its hidden German partner.
    if (selection.source === "english" && ["j", "k", "ArrowDown", "ArrowUp"].includes(event.key))
      event.stopPropagation();
  };
  const pageSelected = (event: Event) => {
    const anchor: unknown = (event as CustomEvent).detail;
    if (
      selection.companion !== "facsimile" ||
      typeof anchor !== "string" ||
      !/^facsimile-page-\d+$/.test(anchor)
    )
      return;
    active = "companion";
    write("push", companionPane.id, anchor);
  };
  companionPane.addEventListener("facsimile-page-selected", pageSelected);
  const resize = () => render();
  root.addEventListener("change", onChange);
  root.addEventListener("click", onClick);
  // Alignment and the lazy scan can update their place without a history event. Refresh the
  // actual href before native activation or copying, including modified and middle clicks.
  const prepareEvents = ["pointerdown", "focusin", "contextmenu", "auxclick"] as const;
  for (const event of prepareEvents) root.addEventListener(event, prepareStandaloneLink);
  root.addEventListener("keydown", onKeyDown);
  sourcePane.addEventListener("keydown", sourceKeys, true);
  win.addEventListener("popstate", restore);
  win.addEventListener("hashchange", restore);
  media.addEventListener("change", resize);
  restore();

  return () => {
    companionPane.removeEventListener("facsimile-page-selected", pageSelected);
    root.removeEventListener("change", onChange);
    root.removeEventListener("click", onClick);
    for (const event of prepareEvents) root.removeEventListener(event, prepareStandaloneLink);
    root.removeEventListener("keydown", onKeyDown);
    sourcePane.removeEventListener("keydown", sourceKeys, true);
    win.removeEventListener("popstate", restore);
    win.removeEventListener("hashchange", restore);
    media.removeEventListener("change", resize);
    if (frame !== undefined) win.cancelAnimationFrame(frame);
    controls.disabled = true;
    controls.hidden = true;
    sourcePane.hidden = false;
    companionPane.hidden = false;
    restoreExplanation();
    restoreResults();
    if (sourceText) sourceText.hidden = false;
    if (readingOption) readingOption.disabled = false;
    if (resultsOption) resultsOption.disabled = false;
    explanation.hidden = false;
    results.hidden = true;
    for (const language of sourcePane.querySelectorAll<HTMLElement>("[data-split-language]"))
      language.hidden = language.dataset.splitLanguage === "gloss";
    for (const el of sourcePane.querySelectorAll<HTMLElement>("[data-split-gloss-tools]"))
      el.hidden = true;
    root.removeAttribute("data-split-enhanced");
  };
}
