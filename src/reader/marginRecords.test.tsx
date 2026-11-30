/**
 * A paper's misconceptions and margin notes reach its explanation page (dispatch 163): the loader
 * (marginRecords.ts) admits only what the page can show correctly, and the sections
 * (PaperMargins.tsx) are static markup that renders nothing for a paper without records.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Window } from "happy-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { exportMarkup } from "../testing/exportMarkup.ts";
import { loadPaperMargins, MarginRecordError } from "./marginRecords.ts";
import { PaperMargins } from "./PaperMargins.tsx";
import { PaperPage } from "./PaperPage.tsx";

const FIXTURES = join(process.cwd(), "src", "reader", "__fixtures__", "margins");
const NOTES_DIR = join(process.cwd(), "content", "editorial-notes");
const root = (name: string) => join(FIXTURES, name);

describe("loading a paper's margin records", () => {
  test("misconceptions and notes load in id order, with each cited source resolved", () => {
    const margins = loadPaperMargins("demo-paper", root("ok"));
    expect(margins.misconceptions.map((m) => m.id)).toEqual(["misc-demo-a", "misc-demo-b"]);
    expect(margins.notes.map((n) => n.id)).toEqual(["note-demo-a"]);
    expect(margins.citations.get("cit-demo")?.url).toBe("https://doi.org/10.1002/andp.19053231314");
  });

  test("a paper with no records has none, and reads nothing it does not have", () => {
    const margins = loadPaperMargins("no-such-paper", root("ok"));
    expect([margins.misconceptions.length, margins.notes.length, margins.citations.size]).toEqual([
      0, 0, 0,
    ]);
  });

  test("refuses bad-math", () => {
    expect(() => loadPaperMargins("demo-paper", root("bad-math"))).toThrow(
      "Unsupported math command: theta",
    );
  });

  // Each of the loader's own refusals, by its code, from a fixture that reaches exactly that site.
  const refusal = (name: string): MarginRecordError => {
    try {
      loadPaperMargins("demo-paper", root(name));
    } catch (error) {
      if (error instanceof MarginRecordError) return error;
      throw error;
    }
    throw new Error(`${name}: loaded without a refusal`);
  };

  // A comparison's rows point outwards (am-me-margin-entries-kfg5). Both halves the loader can
  // resolve are driven here; the half it cannot, a bare model identity with no registry to check it
  // against, is named in the loader's own comment rather than asserted over.
  test("refuses a comparison row citing a record this paper does not have", () => {
    const e = refusal("comparison-source-note-missing");
    expect(e.code).toBe("margin-comparison-source-note-missing");
    expect(e.message).toContain("row-one");
    expect(e.message).toContain("note-that-does-not-exist");
  });

  test("refuses a comparison row whose mode address names an unregistered instrument", () => {
    const e = refusal("comparison-instrument-unregistered");
    expect(e.code).toBe("margin-comparison-instrument-unregistered");
    expect(e.message).toContain("me-99:box-1906");
  });

  test("refuses a BARE reference that names no instrument, which is the shape that shipped", () => {
    // THE HOLE THIS CLOSES (dispatch 351). The check split the reference on ":" and compared the
    // instrument with the registry only when a mode followed, so a reference with no colon was never
    // compared with anything. The fixture above uses the colon form, so the planted negative only ever
    // exercised the branch that worked, and `four-momentum-modern` -- the id of ME03_FOUR_MOMENTUM_MODEL,
    // which opens nothing -- passed the loader and reached the corpus in
    // content/editorial-notes/mass-energy/note-me-g-argument-comparison.json.
    //
    // The same resolver refuses the near-miss `me-03:four-momentum` with "is not a declared mode of
    // me-03", because me-03 declares no mode; that case shares this code path and was checked by
    // planting it on the real record. This comment said "DECLARED_MODES is empty for all 37
    // instruments" until 2026-09-28: the catalogue holds 38 ids, and one of them, sr-02, has
    // declared `apparatus` since 9dbaf884. Nothing here depended on the wrong half, since me-03
    // declares nothing either way, but the sentence was quoted as evidence that the mechanism was
    // dead everywhere.
    const e = refusal("comparison-instrument-bare-unregistered");
    expect(e.code).toBe("margin-comparison-instrument-unregistered");
    expect(e.message).toContain("four-momentum-modern");
    expect(e.message).toContain("row-one");
    expect(e.message).toContain("a reader cannot open");
  });

  test("refuses a file that is not JSON: margin-record-not-json", () => {
    const e = refusal("yaml-file");
    expect(e.code).toBe("margin-record-not-json");
    expect(e.message).toContain("margin records are JSON");
  });

  test("refuses a misconception filed under the wrong paper: margin-record-paper-mismatch", () => {
    const e = refusal("paper-mismatch");
    expect(e.code).toBe("margin-record-paper-mismatch");
    expect(e.message).toContain("filed under demo-paper, names other-paper");
  });

  test("refuses an unregistered instrument: margin-instrument-unregistered", () => {
    const e = refusal("unregistered-instrument");
    expect(e.code).toBe("margin-instrument-unregistered");
    expect(e.message).toContain('instrument "zz-99" is not registered');
  });

  test("refuses a citation with no bibliography record: margin-citation-missing", () => {
    const e = refusal("dangling-citation");
    expect(e.code).toBe("margin-citation-missing");
    expect(e.message).toContain('cites "cit-demo", which has no bibliography record');
  });

  test("refuses a cited record that is not a citation: margin-citation-wrong-kind", () => {
    const e = refusal("citation-wrong-kind");
    expect(e.code).toBe("margin-citation-wrong-kind");
    expect(e.message).toContain("is not a citation");
  });

  test("refuses a margin note that cites no source: margin-note-uncited", () => {
    const e = refusal("note-uncited");
    expect(e.code).toBe("margin-note-uncited");
    expect(e.message).toContain("a margin note cites no source");
  });
});

describe("the sections on the page", () => {
  const html = renderToStaticMarkup(
    <PaperMargins margins={loadPaperMargins("demo-paper", root("ok"))} />,
  );

  test("both sections render, each entry marked as a draft not yet reviewed", () => {
    expect(html).toContain('id="common-wrong-turns"');
    expect(html).toContain('id="historians-margin"');
    expect((html.match(/data-misconception-id="/g) ?? []).length).toBe(2);
    expect(html).toContain('data-intervention-status="not-yet-reviewed"');
    expect(html).toContain('href="/lab/me-02/"');
    expect(html).toContain('data-review-state="draft"');
  });

  test("the paper ledger connects each authored correction to the reader's Detail and lens controls", () => {
    const { document } = new Window();
    document.body.innerHTML = html;
    const records = loadPaperMargins("demo-paper", root("ok")).misconceptions;
    for (const record of records) {
      const correction = document.querySelector(
        `#misconception-${record.id} [data-section="what-is-true"]`,
      );
      expect(correction).not.toBeNull();
      expect(correction?.querySelector('[data-reading="0"][hidden]')).not.toBeNull();
      expect(correction?.querySelector('[data-reading="1"]:not([hidden])')).not.toBeNull();
      expect(correction?.querySelector('details[data-reading="2"] p')?.textContent).toBeTruthy();
      const margin = correction?.querySelector('details[data-reading="3"] p');
      expect(Boolean(margin)).toBe(Boolean((record.whatIsTrue as { r3?: string }).r3));
    }
  });

  test("a note shows its source as a link, with the locator the note gives", () => {
    expect(html).toContain('<a href="https://doi.org/10.1002/andp.19053231314">');
    expect(html).toContain("p. 641");
    // The locator's own full stop is not doubled before the page ("(1905). , p. 641").
    expect(html).not.toMatch(/\.\s*,/);
  });

  test("inline mathematics is typeset in claims, readings and notes, never shown as TeX", () => {
    const visible = html.replace(/<annotation[^>]*>[\s\S]*?<\/annotation>/g, "");
    expect(visible).not.toContain("\\(");
    expect((html.match(/class="katex"/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });

  test("the site's own reconstruction says so to a reader, and the record does not pretend to", () => {
    // AGENTS.md on the fourth of its four historical statements: it "is always labeled 'A route you
    // could take,' never 'What Einstein thought'". The corpus carried the register from ce87e624
    // and no reader was shown it (dispatch 337). This asserts the page, on the real records.
    const margins = loadPaperMargins("mass-energy", process.cwd());
    const rendered = renderToStaticMarkup(<PaperMargins margins={margins} />);
    const { document } = new Window();
    document.body.innerHTML = rendered;
    const notes = [...document.querySelectorAll("#historians-margin article")];
    expect(notes.length).toBe(margins.notes.length);

    const shownFor = (statement: string) =>
      notes
        .filter((note) => note.getAttribute("data-historical-statement") === statement)
        .map((note) => note.querySelector("p.eyebrow")?.textContent ?? "");

    // The one that must be labelled, in those words, on every note that carries the register.
    const reconstructions = shownFor("site-reconstruction");
    expect(reconstructions.length).toBeGreaterThan(0);
    expect([...new Set(reconstructions)]).toEqual(["A route you could take"]);

    // And the decision for the other three, asserted rather than left to drift: nothing is shown.
    // A test that only checked the label above would pass just as well if every note wore it.
    for (const statement of ["paper-asserts", "publicly-available", "einstein-knew-or-used"]) {
      const shown = shownFor(statement);
      expect([statement, shown.length > 0]).toEqual([statement, true]);
      expect([statement, [...new Set(shown)]]).toEqual([statement, [""]]);
    }

    // Every note carries its register as data whether or not it is shown, so what the corpus knows
    // is on the page even where the page says nothing about it.
    expect(notes.map((note) => note.getAttribute("data-historical-statement"))).toEqual(
      margins.notes.map((note) => note.historicalStatement ?? null),
    );
  });

  test("every margin record that ships names its register", () => {
    // The requirement, where it costs nothing. Making historicalStatement REQUIRED in the schema is
    // one line of validation and a new throw site in the middle of source.ts, which would shift the
    // line citations that credit ~30 refusal sites below it and repeat the repair of 92f2c0a2 on the
    // file the orchestrator has already flagged. The contract it would enforce is enforced here
    // instead, over the population that matters: the records a reader is actually served. When the
    // line-citation bead lands, the schema can take this over.
    const papers = existsSync(NOTES_DIR) ? readdirSync(NOTES_DIR) : [];
    const missing: string[] = [];
    let checked = 0;
    for (const paper of papers) {
      for (const note of loadPaperMargins(paper, process.cwd()).notes) {
        checked++;
        if (!note.historicalStatement) missing.push(`${paper}/${note.id}`);
      }
    }
    // Non-vacuity: a run over no papers, or over papers whose notes all vanished, would report a
    // clean sweep of nothing.
    expect(papers.length).toBeGreaterThan(0);
    expect(checked).toBeGreaterThan(0);
    expect(missing).toEqual([]);
    console.log(
      `[margin registers] ${checked} shipped notes across ${papers.length} paper(s), 0 without a register`,
    );
  });

  test("a note with no register shows none and carries none", () => {
    // Every margin record of the other three papers, and the fixtures: the field is optional, and
    // absent must mean absent rather than an invented default.
    const { document } = new Window();
    document.body.innerHTML = html;
    const note = document.querySelector("#historians-margin article");
    expect(note?.getAttribute("data-historical-statement")).toBe(null);
    expect(note?.querySelector("p.eyebrow")).toBe(null);
  });

  /**
   * THE COMPARISON THE RECORD PROMISED (dispatch 357). note-me-g-argument-comparison's claim ends "The
   * table below asks each of them the same five questions", and until this was built nothing rendered
   * the body: the record was validated and never shown. These read the real corpus through the real
   * renderer, because the defect was not a wrong table, it was no table.
   */
  describe("the argument comparison a margin record carries", () => {
    const { document } = new Window();
    document.body.innerHTML = renderToStaticMarkup(
      <PaperMargins margins={loadPaperMargins("mass-energy")} />,
    );
    const note = document.getElementById("note-note-me-g-argument-comparison");
    const figure = note?.querySelector("figure.margin-comparison");

    test("all fifteen authored cells reach the page, under five questions and three arguments", () => {
      expect(figure, "the comparison did not render at all").not.toBe(null);
      const columns = [...(figure?.querySelectorAll("thead th") ?? [])].map((c) =>
        (c.textContent ?? "").trim(),
      );
      expect(columns).toEqual([
        "The question",
        "The 1905 ledger",
        "The 1906 box",
        "A modern four-momentum derivation",
      ]);
      const rows = [...(figure?.querySelectorAll("tbody tr") ?? [])];
      expect(rows.map((r) => r.getAttribute("data-question-id"))).toEqual([
        "importedResult",
        "massDefinition",
        "conservationLaw",
        "approximation",
        "classOfSystems",
      ]);
      // The count is the record's, not a number typed here: five questions times three arguments.
      const cells = [...(figure?.querySelectorAll("tbody td") ?? [])];
      expect(cells.length).toBe(15);
      expect(cells.filter((c) => (c.textContent ?? "").trim().length > 20).length).toBe(15);
      // Each cell names which argument it answers for, in markup rather than generated content, so
      // the label survives a browser's own find and a screen reader when the cells become blocks.
      expect(figure?.querySelectorAll(".comparison-which").length).toBe(15);
    });

    test("the scope-critical question is marked with a word, not only a tint", () => {
      const scope = figure?.querySelector(".comparison-scope");
      expect((scope?.textContent ?? "").trim()).toBe("Where the three routes differ in scope.");
      // It belongs to classOfSystems and to no other row.
      expect(
        figure?.querySelector('tr[data-question-id="classOfSystems"] .comparison-scope'),
      ).not.toBe(null);
      expect(figure?.querySelectorAll(".comparison-scope").length).toBe(1);
    });

    test("this note shows its register, and the words are the ones AGENTS.md fixes", () => {
      // The planted negative behind this: flipping historicalStatement to paper-asserts in the record
      // removes this note's own label while the table still renders, so the label is the record's and
      // not decoration. Nothing failed when I did that, which is why this assertion exists.
      expect(note?.getAttribute("data-historical-statement")).toBe("site-reconstruction");
      expect((note?.querySelector("p.eyebrow")?.textContent ?? "").trim()).toBe(
        "A route you could take",
      );
    });

    test("two rows share one instrument, and no two links say the same thing", () => {
      // The same laboratory now opens two distinct accepted presets. Each link still names the
      // argument it serves, so a screen reader can distinguish the two destinations.
      const links = [...(figure?.querySelectorAll("a") ?? [])].map((a) => ({
        text: (a.textContent ?? "").trim(),
        href: a.getAttribute("href") ?? "",
      }));
      const labs = links.filter((l) => l.href.startsWith("/lab/"));
      expect(labs[0]?.href).toBe("/lab/me-01/");
      expect(labs[1]?.href).toMatch(/^\/lab\/me-03\/\?tape=/);
      expect(labs[2]?.href).toMatch(/^\/lab\/me-03\/\?tape=/);
      expect(labs[1]?.href).not.toBe(labs[2]?.href);
      expect(new Set(labs.map((l) => l.text)).size).toBe(3);
      expect(labs[1]?.text).toBe("Open the 1906 box in ME-03");
      expect(labs[2]?.text).toBe("Open the four-momentum comparison in ME-03");
      // And every row's sources link names its own row rather than "the note this row cites".
      const sources = links.filter((l) => l.href.startsWith("#note-"));
      expect(sources.length).toBe(3);
      expect(new Set(sources.map((l) => l.text)).size).toBe(3);
    });

    test("no review state reaches the reader, and the table says what is unreviewed", () => {
      // D-2026-09-25-no-review-status-banners: the record is reviewState draft and that word appears in
      // no reader-facing text, only in the data attribute the page already carried.
      expect((document.body.textContent ?? "").toLowerCase()).not.toContain("draft");
      expect(note?.getAttribute("data-review-state")).toBe("draft");
      // The no-claim line, in the site's own voice rather than as a status chip.
      expect((figure?.querySelector("caption")?.textContent ?? "").toLowerCase()).toContain(
        "no physicist has reviewed them",
      );
    });
  });

  test("a paper without records renders no section at all", () => {
    const empty = renderToStaticMarkup(
      <PaperMargins margins={{ misconceptions: [], notes: [], citations: new Map() }} />,
    );
    expect(empty).toBe("");
  });
});

test("a whole-paper page shows each margin section exactly when the paper has its records", async () => {
  // A property over every paper, not one paper named as having none: light quanta was that paper
  // until dispatch 219 gave it a misconception ledger. A section with no records never appears, and
  // one with records always does.
  let withRecords = 0;
  for (const paper of ["light-quanta", "brownian-motion", "special-relativity", "mass-energy"]) {
    const margins = loadPaperMargins(paper);
    const page = await exportMarkup(await PaperPage({ paperId: paper } as never));
    expect(page.includes('id="common-wrong-turns"')).toBe(margins.misconceptions.length > 0);
    expect(page.includes('id="historians-margin"')).toBe(margins.notes.length > 0);
    if (margins.misconceptions.length > 0) withRecords += 1;
  }
  // Non-vacuity: some paper has records, so the presence branch is exercised. The absence branch is
  // held by the synthetic empty-margins render above, whatever the corpus holds.
  expect(withRecords).toBeGreaterThan(0);
});
