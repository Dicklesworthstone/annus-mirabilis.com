import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { installDom, uninstallDom } from "../../testing/reactDom.ts";
import { mapToFace } from "../anchors/mapToFace.ts";
import { splitStandaloneHref } from "./standaloneLinks.ts";

beforeEach(installDom);
afterEach(uninstallDom);

const scope = {
  section: "s1",
  argumentSections: { "arg-clock": "s1", "arg-procedure": "s1" },
  faceHrefs: {
    parallel: "/papers/special-relativity/s1/view/parallel/",
    german: "/papers/special-relativity/s1/view/german/",
    english: "/papers/special-relativity/s1/view/english/",
    gloss: "/papers/special-relativity/s1/view/gloss/",
    reading: "/papers/special-relativity/s1/",
    results: "/papers/special-relativity/s1/view/results/",
    facsimile: "/papers/special-relativity/s1/view/facsimile/",
  },
} as const;

function reader() {
  const root = document.createElement("div");
  root.innerHTML = `
    <section id="split-source-pane">
      <div id="split-row-s1-p1" data-split-source-row="s1-p1">
        <p data-split-language="german"><span id="s1-p1"></span><span id="s1-p1-s1">German source.</span></p>
        <p data-split-language="english"><span id="en-s1-p1-s1a">First translation.</span><span id="en-s1-p1-s1b">Second translation.</span></p>
        <p data-split-language="gloss"><span id="split-gloss--s1-p1-s1">Gloss.</span></p>
        <a href="#pane-b--arg-clock" data-split-go="companion">Read the explanation</a>
      </div>
    </section>
    <section id="split-companion-pane">
      <article id="pane-b--arg-clock" data-anchor="arg-clock" class="split-argument">
        <span id="arg-clock"></span><p id="explained-step">The actual argument.</p>
        <a href="#split-row-s1-p1" data-split-go="source">Read its source</a>
      </article>
      <article id="pane-b--arg-procedure" data-anchor="arg-procedure" class="split-argument"></article>
      <article id="result-clocks" data-result-id="clocks"><p>The result.</p><a href="#s1-p1-s1" data-split-scan="s1-p1-s1">Printed passage</a></article>
    </section>`;
  document.body.append(root);
  return root;
}

function current(hash: string, search = "") {
  return new URL(
    `https://annus-mirabilis.com/papers/special-relativity/s1/view/split/${search}${hash}`,
  );
}

describe("opening a split pane on its own", () => {
  test("preserves the selected sentence and validated public reader settings in a real href", () => {
    const root = reader();
    const at = current(
      "#s1-p1-s1",
      "?view=split&panes=german,reading&split-pane=source&split-scan=s1-p1&detail=2&lens=modern&notation=modern&units=gaussian&note=private&tape=private&open=foundation:private",
    );
    const before = at.href;
    const href = new URL(splitStandaloneHref(root, scope, "german", at));
    expect(href.pathname).toBe(scope.faceHrefs.german);
    expect(href.hash).toBe("#s1-p1-s1");
    expect([...href.searchParams]).toEqual([
      ["detail", "2"],
      ["notation", "modern"],
      ["lens", "modern"],
      ["units", "gaussian"],
    ]);
    expect(at.href).toBe(before);
  });

  test("English and gloss DOM prefixes never escape into a standalone face", () => {
    const root = reader();
    const english = new URL(splitStandaloneHref(root, scope, "english", current("#en-s1-p1-s1b")));
    expect(english.hash).toBe("#s1-p1-s1b");
    const german = new URL(splitStandaloneHref(root, scope, "german", current("#en-s1-p1-s1b")));
    // The existing destination owner resolves a split English sentence to its German source.
    expect(mapToFace(german.hash.slice(1), { units: [] }, new Set(["s1-p1-s1"]))).toBe("s1-p1-s1");
    expect(
      new URL(splitStandaloneHref(root, scope, "gloss", current("#split-gloss--s1-p1-s1"))).hash,
    ).toBe("#s1-p1-s1");
  });

  test("source and explanation links follow their authored counterpart, including nested steps", () => {
    const root = reader();
    expect(new URL(splitStandaloneHref(root, scope, "reading", current("#s1-p1-s1"))).hash).toBe(
      "#arg-clock",
    );
    expect(
      new URL(splitStandaloneHref(root, scope, "reading", current("#pane-b--arg-clock"))).hash,
    ).toBe("#arg-clock");
    expect(
      new URL(splitStandaloneHref(root, scope, "german", current("#explained-step"))).hash,
    ).toBe("#s1-p1");
  });

  test("an ambiguous or missing explanation keeps the declared section, never a guessed argument", () => {
    const root = reader();
    root
      .querySelector("[data-split-source-row]")
      ?.insertAdjacentHTML(
        "beforeend",
        '<a href="#pane-b--arg-procedure" data-split-go="companion">Another valid explanation</a>',
      );
    expect(new URL(splitStandaloneHref(root, scope, "reading", current("#s1-p1-s1"))).hash).toBe(
      "#s1",
    );
    expect(
      new URL(splitStandaloneHref(root, scope, "reading", current("#result-clocks"))).hash,
    ).toBe("#s1");
  });

  test("an explanation-only equation uses the authored source instead of inventing a printed equation", () => {
    const root = reader();
    root
      .querySelector("#arg-clock")
      ?.insertAdjacentHTML(
        "afterend",
        '<div id="eq-model-clocks">A model equation used by the explanation.</div>',
      );
    expect(
      new URL(splitStandaloneHref(root, scope, "german", current("#eq-model-clocks"))).hash,
    ).toBe("#s1-p1");
    expect(
      new URL(splitStandaloneHref(root, scope, "reading", current("#eq-model-clocks"))).hash,
    ).toBe("#arg-clock");
  });

  test("the selected result is retained without publishing its address on a source face", () => {
    const root = reader();
    expect(
      new URL(splitStandaloneHref(root, scope, "results", current("#result-clocks"))).hash,
    ).toBe("#result-clocks");
    expect(
      new URL(splitStandaloneHref(root, scope, "german", current("#result-clocks"))).hash,
    ).toBe("#s1-p1-s1");
  });

  test("the standalone scan opens the page actually displayed when a requested passage is unresolved", () => {
    const root = reader();
    root.dataset.splitScanTarget = "s9-p99";
    root.insertAdjacentHTML(
      "beforeend",
      '<div data-facsimile-reader data-facsimile-resolved-target="facsimile-page-3"><a data-facsimile-page-link data-facsimile-target="facsimile-page-3" aria-current="page">893</a></div>',
    );
    expect(
      new URL(splitStandaloneHref(root, scope, "facsimile", current("#split-companion-pane"))).hash,
    ).toBe("#facsimile-page-3");
    root.dataset.splitScanTarget = "s1-p1-s1";
    const viewer = root.querySelector<HTMLElement>("[data-facsimile-reader]");
    if (viewer) viewer.dataset.facsimileResolvedTarget = "s1-p1-s1";
    expect(
      new URL(splitStandaloneHref(root, scope, "facsimile", current("#split-companion-pane"))).hash,
    ).toBe("#s1-p1-s1");
  });

  test("malformed, missing and split-control fragments cannot become invented public passages", () => {
    const root = reader();
    document.body.insertAdjacentHTML("beforeend", '<p id="s9-p99">Outside this reader.</p>');
    for (const hash of ["#%E0%A4%A", "#s9-p99", "#pane-b--missing", "#split-source-pane", ""]) {
      expect(new URL(splitStandaloneHref(root, scope, "german", current(hash))).hash).toBe("#s1");
    }
  });

  test("duplicate and unsupported settings are ignored rather than copied into shareable hrefs", () => {
    const root = reader();
    const href = new URL(
      splitStandaloneHref(
        root,
        scope,
        "reading",
        current("#arg-clock", "?detail=0&detail=2&notation=invalid&lens=private&units=invalid"),
      ),
    );
    expect(href.search).toBe("");
    expect(href.hash).toBe("#arg-clock");
  });
});
