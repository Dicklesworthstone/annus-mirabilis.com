import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { installDom, uninstallDom } from "../../testing/reactDom.ts";
import { frameForPassage } from "../notebook/lastFrame.ts";
import { emptyNotebook, notebookFrameHref, parseNotebookDocument } from "../notebook/schema.ts";
import { attachSplitReader } from "./controller.ts";

let cleanup: (() => void) | undefined;
beforeEach(installDom);
afterEach(async () => {
  cleanup?.();
  cleanup = undefined;
  await uninstallDom();
});

function windowWidth(width: number) {
  (
    window as unknown as {
      happyDOM: { setWindowSize(size: { width: number; height: number }): void };
    }
  ).happyDOM.setWindowSize({ width, height: 900 });
}

function comparison(width = 1280, search = "", hash = "") {
  windowWidth(width);
  window.history.replaceState(
    null,
    "",
    `/papers/special-relativity/s1/view/split/${search}${hash}`,
  );
  const root = document.createElement("div");
  root.dataset.splitComparison = "true";
  root.dataset.splitSection = "s1";
  root.innerHTML = `
    <a data-split-section-link href="/papers/special-relativity/s0/view/split/">Introduction</a>
    <fieldset hidden disabled data-split-controls>
      <select data-split-source-choice><option>parallel</option><option>german</option><option>english</option><option>gloss</option><option>reading</option><option>results</option></select>
      <select data-split-companion-choice><option value="reading">reading</option><option value="results">results</option><option>facsimile</option></select>
      <button data-split-swap>Swap pane order</button>
    </fieldset>
    <p data-split-notice hidden role="status"></p>
    <nav data-split-tabs><a id="split-source-tab" href="#split-source-pane" data-split-tab="source">German and English</a><a id="split-companion-tab" href="#split-companion-pane" data-split-tab="companion">Explanation</a></nav>
    <div data-split-columns>
      <section id="split-source-pane" data-split-role="source"><h2 id="split-source-heading" data-split-source-label>German and English</h2><a data-split-source-face-link href="/papers/special-relativity/s1/view/parallel/">Open source</a>
        <div data-split-source-content><div data-split-gloss-tools hidden>Show reasoning words</div>
        <div id="split-row-s1-p1" data-split-source-row="s1-p1"><p data-split-language="german"><span id="s1-p1">Deutsch</span><span id="s1-p1-s1">Die Kraft.</span></p><p data-split-language="english"><span id="en-s1-p1-s1">English</span><a data-action="show-aligned-source" href="#s1-p1">Show source</a></p><div data-split-language="gloss" hidden><span id="split-gloss--s1-p1-s1">Die / the Kraft / force</span><details><summary>Read the sentence and its glosses together</summary><p lang="de">Die Kraft.</p></details></div><a data-split-go="companion" href="#pane-b--argument">Explanation of this paragraph</a></div></div>
      </section>
      <section id="split-companion-pane" data-split-role="companion"><h2 id="split-companion-heading" data-split-companion-label>Explanation</h2><a data-split-companion-face-link href="/papers/special-relativity/s1/">Open explanation</a><a href="/papers/special-relativity/s1/view/facsimile/#s1-p1" data-split-scan="s1-p1">Printed passage</a><div data-split-explanation><article id="pane-b--argument"><span id="argument"></span><p>Actual explanation content.</p><a data-split-scan="s1-p1" href="#s1-p1">Open the scan for this argument</a><a href="#split-row-s1-p1" data-split-go="source">Read the source</a><details><summary>Steps</summary><p id="inside-step">An explained step</p></details></article></div><div data-split-results hidden><article id="result-energy">Actual result<details><summary>Read the translation</summary><p>Translated result</p></details><a href="/papers/special-relativity/view/facsimile/#s1-p1-s1" data-split-scan="s1-p1-s1">Text on its original journal page</a></article><a href="#pane-b--argument" data-split-go="explanation">Read this explanation</a></div></section>
    </div>`;
  document.body.append(root);
  cleanup = attachSplitReader(root, {
    paper: "special-relativity",
    section: "s1",
    sections: ["s0", "s1"],
    argumentSections: { argument: "s1" },
    sectionHrefs: {
      s0: "/papers/special-relativity/s0/view/split/",
      s1: "/papers/special-relativity/s1/view/split/",
    },
    faceHrefs: {
      parallel: "/papers/special-relativity/s1/view/parallel/",
      german: "/papers/special-relativity/s1/view/german/",
      english: "/papers/special-relativity/s1/view/english/",
      gloss: "/papers/special-relativity/s1/view/gloss/",
      reading: "/papers/special-relativity/s1/",
      results: "/papers/special-relativity/s1/view/results/",
      facsimile: "/papers/special-relativity/s1/view/facsimile/",
    },
  });
  return root;
}
const q = <T extends HTMLElement = HTMLElement>(root: HTMLElement, selector: string): T => {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`Missing ${selector}`);
  return el;
};
function click(root: HTMLElement, selector: string, options: MouseEventInit = {}) {
  q(root, selector).dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true, ...options }),
  );
}
function change(root: HTMLElement, selector: string, value: string) {
  const select = q<HTMLSelectElement>(root, selector);
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("real split reader controller", () => {
  test("standalone links keep the current passage and safe settings through native navigation", () => {
    const root = comparison(
      1280,
      "?panes=german,reading&detail=2&notation=modern&lens=modern&note=private&tape=private",
      "#s1-p1-s1",
    );
    const source = q<HTMLAnchorElement>(root, "[data-split-source-face-link]");
    const reading = q<HTMLAnchorElement>(root, "[data-split-companion-face-link]");
    expect(source.hash).toBe("#s1-p1-s1");
    expect(reading.hash).toBe("#argument");
    for (const link of [source, reading]) {
      expect([...new URL(link.href).searchParams]).toEqual([
        ["detail", "2"],
        ["notation", "modern"],
        ["lens", "modern"],
      ]);
    }

    // Alignment can replace the fragment without firing hashchange. Copy/open must still use it.
    window.history.replaceState(null, "", "?panes=german,reading&detail=overview#en-s1-p1-s1");
    source.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(source.hash).toBe("#s1-p1-s1");
    expect(source.search).toBe("?detail=overview");
    window.history.replaceState(null, "", "?panes=german,reading&detail=full#pane-b--argument");
    const modifiedClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
    });
    reading.dispatchEvent(modifiedClick);
    expect(modifiedClick.defaultPrevented).toBe(false);
    expect(reading.hash).toBe("#argument");
    expect(reading.search).toBe("?detail=full");
  });

  test("opening a scan on its own retains the resolved page after lazy viewer arrival", () => {
    const root = comparison(
      1280,
      "?panes=german,facsimile&split-scan=s1-p1",
      "#split-companion-pane",
    );
    const link = q<HTMLAnchorElement>(root, "[data-split-companion-face-link]");
    expect(link.hash).toBe("#s1-p1");
    q(root, "[data-split-role=companion]").insertAdjacentHTML(
      "beforeend",
      '<div data-facsimile-reader data-facsimile-resolved-target="facsimile-page-3"><a data-facsimile-page-link data-facsimile-target="facsimile-page-3" aria-current="page">893</a></div>',
    );
    link.dispatchEvent(new Event("focusin", { bubbles: true }));
    expect(link.hash).toBe("#facsimile-page-3");
    expect(link.search).toBe("");
  });

  test("desktop has both full panes and source choice changes only the rendered language", () => {
    const root = comparison();
    expect(q(root, "[data-split-language=gloss]").hidden).toBe(true);
    expect(q(root, "[data-split-controls]").hidden).toBe(false);
    expect(q(root, "[data-split-role=source]").hidden).toBe(false);
    expect(q(root, "[data-split-role=companion]").hidden).toBe(false);
    change(root, "[data-split-source-choice]", "english");
    expect(q(root, "[data-split-language=german]").hidden).toBe(true);
    expect(q(root, "[data-split-language=english]").hidden).toBe(false);
    expect(new URL(window.location.href).searchParams.get("panes")).toBe("english,reading");
    expect(q<HTMLAnchorElement>(root, "[data-split-section-link]").search).toContain(
      "panes=english%2Creading",
    );
    expect(q(root, "[data-split-explanation]").textContent).toContain(
      "Actual explanation content.",
    );
  });

  test("gloss preserves its sentence target and chosen companion across mobile links", async () => {
    const root = comparison(320, "?panes=gloss,reading", "#s1-p1-s1");
    expect(q(root, "[data-split-language=gloss]").hidden).toBe(false);
    expect(q(root, "[data-split-language=german]").hidden).toBe(true);
    expect(q(root, "[data-split-language=english]").hidden).toBe(true);
    expect(q(root, "[data-split-gloss-tools]").hidden).toBe(false);
    expect(q<HTMLAnchorElement>(root, "[data-split-source-face-link]").pathname).toBe(
      "/papers/special-relativity/s1/view/gloss/",
    );
    click(root, '[data-split-go="companion"]');
    const sourceLink = q<HTMLAnchorElement>(root, '[data-split-go="source"]');
    sourceLink.href = "#s1-p1-s1";
    click(root, '[data-split-go="source"]');
    await new Promise<number>((resolve) => window.requestAnimationFrame(resolve));
    expect(document.activeElement?.id).toBe("split-gloss--s1-p1-s1");
    expect(q(root, "[data-split-role=source]").hidden).toBe(false);
    expect(new URL(window.location.href).searchParams.get("panes")).toBe("gloss,reading");
    expect(q<HTMLAnchorElement>(root, "[data-split-section-link]").search).toContain(
      "panes=gloss%2Creading",
    );
    expect(q(root, '[data-split-language="gloss"] details [lang="de"]').textContent).toBe(
      "Die Kraft.",
    );
    change(root, "[data-split-source-choice]", "parallel");
    expect(q(root, "[data-split-language=gloss]").hidden).toBe(true);
    expect(q(root, "[data-split-language=german]").hidden).toBe(false);
    expect(q(root, "[data-split-language=english]").hidden).toBe(false);
    expect(q(root, "[data-split-gloss-tools]").hidden).toBe(true);
  });

  for (const width of [320, 390]) {
    test(`${width}px tabs are keyboard-operable and cross-pane links reveal their target`, () => {
      const root = comparison(width);
      expect(q(root, "[data-split-tabs]").getAttribute("role")).toBe("tablist");
      expect(q(root, "[data-split-role=companion]").hidden).toBe(true);
      const sourceTab = q(root, "[data-split-tab=source]");
      sourceTab.focus();
      sourceTab.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(q(root, "[data-split-tab=companion]"));
      expect(q(root, "[data-split-tab=companion]").getAttribute("aria-selected")).toBe("true");
      expect(q(root, "[data-split-role=source]").hidden).toBe(true);
      click(root, '[data-split-go="source"]');
      expect(q(root, "[data-split-role=source]").hidden).toBe(false);
      expect(window.location.hash).toBe("#split-row-s1-p1");
      click(root, '[data-split-go="companion"]');
      expect(q(root, "[data-split-role=companion]").hidden).toBe(false);
      expect(window.location.hash).toBe("#pane-b--argument");
    });
  }

  test("reversed custom pairs, result links and history restore the visible content", () => {
    const root = comparison(390, "?panes=results,english");
    expect(q(root, "[data-split-columns]").firstElementChild?.id).toBe("split-companion-pane");
    expect(q(root, "[data-split-results]").hidden).toBe(false);
    click(root, '[data-split-go="explanation"]');
    expect(q(root, "[data-split-results]").hidden).toBe(true);
    expect(q(root, "[data-split-explanation]").hidden).toBe(false);
    window.history.replaceState(
      null,
      "",
      "/papers/special-relativity/s1/view/split/?panes=german,results#result-energy",
    );
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(q(root, "[data-split-results]").hidden).toBe(false);
    expect(q(root, "[data-split-role=companion]").hidden).toBe(false);
    expect(q(root, "[data-split-language=english]").hidden).toBe(true);
  });

  test("an incoming explanation fragment opens its pane and a nested native disclosure", () => {
    const root = comparison(320, "?panes=english,results", "#inside-step");
    expect(q(root, "[data-split-explanation]").hidden).toBe(false);
    expect(q(root, "[data-split-role=companion]").hidden).toBe(false);
    expect(q(root, "#inside-step").closest("details")?.open).toBe(true);
  });

  test("the Results URL produced by controls survives reload and Back, including pane hashes", () => {
    const root = comparison(390);
    change(root, "[data-split-source-choice]", "english");
    change(root, "[data-split-companion-choice]", "results");
    const saved = new URL(window.location.href);
    expect(saved.hash).toBe("#split-companion-pane");
    expect(saved.searchParams.get("panes")).toBe("english,results");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(q(root, "[data-split-results]").hidden).toBe(false);
    expect(q<HTMLSelectElement>(root, "[data-split-companion-choice]").value).toBe("results");
    cleanup?.();
    cleanup = undefined;
    root.remove();
    const reloaded = comparison(390, saved.search, saved.hash);
    expect(q(reloaded, "[data-split-results]").hidden).toBe(false);
    click(reloaded, '[data-split-tab="source"]');
    click(reloaded, '[data-split-tab="companion"]');
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(q(reloaded, "[data-split-results]").hidden).toBe(false);
    expect(q(reloaded, "[data-split-explanation]").hidden).toBe(true);
  });

  test("a printed passage opens beside its translation and its page survives history traversal", () => {
    const root = comparison(390, "?panes=english,results");
    click(root, "[data-split-scan]");
    const first = new URL(window.location.href);
    expect(first.searchParams.get("panes")).toBe("english,facsimile");
    expect(first.searchParams.get("split-scan")).toBe("s1-p1");
    expect(q(root, "[data-split-role=companion]").hidden).toBe(false);
    expect(q(root, "[data-split-explanation]").hidden).toBe(true);
    expect(q(root, "[data-split-results]").hidden).toBe(true);
    expect(q<HTMLAnchorElement>(root, "[data-split-companion-face-link]").hash).toBe("#s1-p1");
    q(root, "[data-split-role=companion]").dispatchEvent(
      new CustomEvent("facsimile-page-selected", { bubbles: true, detail: "facsimile-page-893" }),
    );
    expect(root.dataset.splitScanTarget).toBe("facsimile-page-893");
    click(root, "[data-split-swap]");
    expect(new URL(window.location.href).searchParams.get("panes")).toBe("facsimile,english");
    expect(q<HTMLAnchorElement>(root, "[data-split-section-link]").search).not.toContain(
      "split-scan",
    );
    window.history.replaceState(null, "", first.href);
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(root.dataset.splitScanTarget).toBe("s1-p1");
    expect(q(root, "[data-split-role=companion]").hidden).toBe(false);
  });

  test("compare the explanation and scan without losing an open step or duplicating its anchor", () => {
    const root = comparison(390);
    const explanation = q(root, "[data-split-explanation]");
    const details = q<HTMLDetailsElement>(explanation, "details");
    details.open = true;
    click(root, "[data-split-explanation] [data-split-scan]");
    expect(new URL(window.location.href).searchParams.get("panes")).toBe("reading,facsimile");
    expect(root.dataset.splitScanTarget).toBe("s1-p1");
    expect(q(root, "[data-split-source-content]").hidden).toBe(true);
    expect(q(root, "[data-split-role=source]").contains(explanation)).toBe(true);
    click(root, '[data-split-tab="source"]');
    expect(details.open).toBe(true);
    expect(root.querySelectorAll("#pane-b--argument").length).toBe(1);
    click(root, '[data-split-go="source"]');
    expect(new URL(window.location.href).searchParams.get("panes")).toBe("parallel,reading");
    expect(q(root, "[data-split-source-content]").hidden).toBe(false);
    expect(q(root, "[data-split-role=companion]").contains(explanation)).toBe(true);
    expect(details.open).toBe(true);
  });

  test("reading and results allow a narrow-screen return to the exact explanation", () => {
    const root = comparison(320);
    change(root, "[data-split-source-choice]", "reading");
    expect(new URL(window.location.href).searchParams.get("panes")).toBe("reading,results");
    expect(
      q<HTMLOptionElement>(root, '[data-split-companion-choice] option[value="reading"]').disabled,
    ).toBe(true);
    click(root, '[data-split-tab="companion"]');
    click(root, '[data-split-go="explanation"]');
    expect(window.location.hash).toBe("#pane-b--argument");
    expect(q(root, "[data-split-role=source]").hidden).toBe(false);
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(q(root, "[data-split-source-content]").hidden).toBe(true);
    expect(q(root, "[data-split-role=source]").hidden).toBe(false);
    expect(q(root, "[data-split-role=companion]").hidden).toBe(true);
    expect(q(root, "[data-split-results]").hidden).toBe(false);
  });

  test("a result's citation keeps its card and open translation beside the exact scan through history", async () => {
    const root = comparison(
      320,
      "?panes=english,results&detail=2&notation=modern",
      "#result-energy",
    );
    const card = q(root, "#result-energy");
    const translation = q<HTMLDetailsElement>(card, "details");
    translation.open = true;
    click(root, "#result-energy [data-split-scan]");
    const recorded = new URL(window.location.href);
    expect(recorded.searchParams.get("panes")).toBe("facsimile,results");
    expect(recorded.searchParams.get("split-scan")).toBe("s1-p1-s1");
    expect(recorded.searchParams.get("detail")).toBe("2");
    expect(recorded.searchParams.get("notation")).toBe("modern");
    expect(q(root, "[data-split-role=source]").contains(card)).toBe(true);
    expect(q(root, "[data-split-source-content]").hidden).toBe(true);
    expect(q(root, "[data-split-results]").hidden).toBe(false);
    expect(q(root, "[data-split-role=companion]").hidden).toBe(false);
    expect(q<HTMLAnchorElement>(root, "[data-split-companion-face-link]").hash).toBe("#s1-p1-s1");
    click(root, '[data-split-tab="source"]');
    expect(translation.open).toBe(true);
    expect(root.querySelectorAll("#result-energy").length).toBe(1);
    click(root, '[data-split-go="explanation"]');
    await new Promise<number>((resolve) => window.requestAnimationFrame(resolve));
    expect(document.activeElement?.id).toBe("pane-b--argument");
    expect(new URL(window.location.href).searchParams.get("panes")).toBe("reading,results");
    expect(q(root, "[data-split-results]").hidden).toBe(false);
    expect(q(root, "[data-split-role=companion]").contains(card)).toBe(true);
    window.history.replaceState(null, "", recorded.href);
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(root.dataset.splitScanTarget).toBe("s1-p1-s1");
    expect(q(root, "[data-split-role=source]").contains(card)).toBe(true);
    expect(q(root, "[data-split-role=companion]").hidden).toBe(false);
    expect(translation.open).toBe(true);
    expect(root.querySelectorAll("#result-energy").length).toBe(1);
  });

  test("results and scan support keyboard tabs in either order and restore static content on teardown", () => {
    const root = comparison(320, "?panes=results,facsimile&split-scan=s1-p1-s1", "#result-energy");
    const results = q(root, "[data-split-results]");
    expect(q(root, "[data-split-notice]").hidden).toBe(true);
    expect(q(root, "[data-split-role=source]").contains(results)).toBe(true);
    expect(q(root, "[data-split-role=source]").hidden).toBe(false);
    const tab = q(root, '[data-split-tab="source"]');
    tab.focus();
    tab.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
    );
    expect(document.activeElement).toBe(q(root, '[data-split-tab="companion"]'));
    expect(q(root, "[data-split-role=companion]").hidden).toBe(false);
    click(root, "[data-split-swap]");
    expect(new URL(window.location.href).searchParams.get("panes")).toBe("facsimile,results");
    expect(q(root, "[data-split-columns]").firstElementChild?.id).toBe("split-companion-pane");
    expect(q<HTMLAnchorElement>(root, "[data-split-source-face-link]").pathname).toBe(
      "/papers/special-relativity/s1/view/results/",
    );
    cleanup?.();
    cleanup = undefined;
    expect(q(root, "[data-split-role=companion]").contains(results)).toBe(true);
    expect(q(root, "[data-split-source-content]").hidden).toBe(false);
    expect(results.hidden).toBe(true);
  });

  test("choosing results opens a scan comparison and an explanation fragment updates the saved pair", () => {
    const root = comparison();
    change(root, "[data-split-source-choice]", "results");
    expect(new URL(window.location.href).searchParams.get("panes")).toBe("results,facsimile");
    expect(
      q<HTMLOptionElement>(root, '[data-split-companion-choice] option[value="reading"]').disabled,
    ).toBe(true);
    expect(
      q<HTMLOptionElement>(root, '[data-split-companion-choice] option[value="results"]').disabled,
    ).toBe(true);
    window.history.replaceState(null, "", "?panes=results,facsimile#pane-b--argument");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(new URL(window.location.href).searchParams.get("panes")).toBe("results,reading");
    expect(q(root, "[data-split-explanation]").hidden).toBe(false);
    expect(q(root, "[data-split-results]").hidden).toBe(false);
  });

  for (const panes of ["results,facsimile", "facsimile,results"]) {
    test(`${panes}: a result note exports and reopens the exact card, scan, section and pane order`, () => {
      const root = comparison(
        320,
        `?panes=${panes}&split-scan=s1-p1-s1&detail=2`,
        "#result-energy",
      );
      const card = q(root, "#result-energy");
      const frame = frameForPassage(card, window.location, root);
      expect(frame).not.toBeNull();
      if (!frame) throw new Error("The visible result must have a portable notebook frame");
      expect(frame.split).toEqual({ section: "s1", panes, pane: "source", scan: "s1-p1-s1" });
      const exported = JSON.stringify({
        ...emptyNotebook(),
        entries: [
          {
            id: "result-scan-note",
            kind: "note",
            frame,
            title: "Compare with the original",
            text: "Check the printed passage.",
            createdAt: "2026-10-01T00:00:00.000Z",
          },
        ],
      });
      const reopened = parseNotebookDocument(JSON.parse(exported));
      const saved = reopened.entries[0]?.frame;
      if (!saved) throw new Error("The exported note must survive import");
      const href = notebookFrameHref(saved);
      expect(href).toBe(
        `/papers/special-relativity/s1/view/split/?panes=${encodeURIComponent(panes)}&split-pane=source&split-scan=s1-p1-s1&detail=2#result-energy`,
      );
      change(root, "[data-split-source-choice]", "english");
      window.history.replaceState(null, "", href);
      window.dispatchEvent(new PopStateEvent("popstate"));
      expect(q(root, "[data-split-role=source]").contains(card)).toBe(true);
      expect(q(root, "[data-split-role=source]").hidden).toBe(false);
      expect(q(root, "[data-split-results]").hidden).toBe(false);
      expect(root.dataset.splitScanTarget).toBe("s1-p1-s1");
      expect(new URL(window.location.href).searchParams.get("panes")).toBe(panes);
      expect(root.querySelectorAll("#result-energy")).toHaveLength(1);
    });
  }

  test("unsupported pairs are disclosed and never represented by misleading selected labels", () => {
    const root = comparison(390, "?panes=german,english");
    expect(q(root, "[data-split-notice]").hidden).toBe(false);
    expect(q(root, "[data-split-notice]").textContent).toContain("unavailable");
    expect(q<HTMLSelectElement>(root, "[data-split-source-choice]").value).toBe("parallel");
    expect(q<HTMLSelectElement>(root, "[data-split-companion-choice]").value).toBe("reading");
  });

  test("modified links preserve browser behavior, and cleanup stops responding", () => {
    const root = comparison(320);
    const link = q(root, '[data-split-go="companion"]');
    const modifiedClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
    });
    link.dispatchEvent(modifiedClick);
    expect(modifiedClick.defaultPrevented).toBe(false);
    expect(q(root, "[data-split-role=companion]").hidden).toBe(true);
    cleanup?.();
    cleanup = undefined;
    expect(q(root, "[data-split-role=companion]").hidden).toBe(false);
    expect(q(root, "[data-split-controls]").hidden).toBe(true);
    expect(q(root, "[data-split-language=gloss]").hidden).toBe(true);
    change(root, "[data-split-source-choice]", "german");
    expect(q(root, "[data-split-language=english]").hidden).toBe(false);
  });
});
