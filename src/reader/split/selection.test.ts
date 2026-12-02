import { describe, expect, test } from "bun:test";
import {
  DEFAULT_SELECTION,
  splitRecordedSections,
  splitSectionDestination,
  splitSelectionFromSearch,
  withSplitSelection,
} from "./selection.ts";

describe("split face choices", () => {
  test("supported pairs and their reverse preserve the actual requested faces", () => {
    for (const source of ["parallel", "german", "english", "gloss"] as const) {
      for (const companion of ["reading", "results", "facsimile"] as const) {
        expect(splitSelectionFromSearch(`?panes=${source},${companion}`)).toEqual({
          selection: { source, companion, reversed: false },
          notice: "",
        });
        expect(splitSelectionFromSearch(`?panes=${companion},${source}`)).toEqual({
          selection: { source, companion, reversed: true },
          notice: "",
        });
      }
    }
  });
  test("the explanation can be compared directly with the scan or results in either order", () => {
    for (const companion of ["facsimile", "results"]) {
      for (const reversed of [true, false]) {
        const panes = reversed ? companion + ",reading" : "reading," + companion;
        expect(splitSelectionFromSearch("?panes=" + panes)).toEqual({
          selection: { source: "reading", companion, reversed },
          notice: "",
        });
      }
    }
  });
  test("results compare with their scan in either order without changing saved pane roles", () => {
    for (const reversed of [true, false]) {
      const panes = reversed ? "facsimile,results" : "results,facsimile";
      expect(splitSelectionFromSearch(`?panes=${panes}`)).toEqual({
        selection: { source: "results", companion: "facsimile", reversed },
        notice: "",
      });
    }
    expect(splitSelectionFromSearch("?panes=results,reading").selection).toEqual({
      source: "reading",
      companion: "results",
      reversed: true,
    });
    expect(splitSelectionFromSearch("?panes=results,english").selection).toEqual({
      source: "english",
      companion: "results",
      reversed: true,
    });
  });
  test("missing settings use the documented default; unsupported or malformed pairs say so", () => {
    expect(splitSelectionFromSearch("")).toEqual({ selection: DEFAULT_SELECTION, notice: "" });
    for (const query of [
      "?panes=german,english",
      "?panes=reading,reading",
      "?panes=results,results",
      "?panes=wat,results",
      "?panes=german,reading&panes=english,results",
      `?${"x".repeat(4096)}`,
    ]) {
      const parsed = splitSelectionFromSearch(query);
      expect(parsed.selection).toEqual(DEFAULT_SELECTION);
      expect(parsed.notice.length).toBeGreaterThan(0);
    }
  });
  test("changing a pair preserves notation, detail, fragment and the caller's URL", () => {
    const original = new URL(
      "https://annus-mirabilis.com/papers/mass-energy/view/split/?detail=2&notation=printed#s0-p8",
    );
    const changed = withSplitSelection(original, {
      source: "english",
      companion: "results",
      reversed: true,
    });
    expect(changed.searchParams.get("panes")).toBe("results,english");
    expect(changed.searchParams.get("detail")).toBe("2");
    expect(changed.searchParams.get("notation")).toBe("printed");
    expect(changed.hash).toBe("#s0-p8");
    expect(original.searchParams.has("panes")).toBe(false);
  });
});

describe("section-sized split deep links", () => {
  const scope = {
    paper: "special-relativity",
    section: "s0",
    sections: ["s0", "s1", "s10"],
    argumentSections: { "sr-dynamics": "s10" },
    sectionHrefs: {
      s0: "/papers/special-relativity/s0/view/split/",
      s1: "/papers/special-relativity/s1/view/split/",
      s10: "/papers/special-relativity/s10/view/split/",
    },
    faceHrefs: {
      parallel: "/papers/special-relativity/s0/view/parallel/",
      german: "/papers/special-relativity/s0/view/german/",
      english: "/papers/special-relativity/s0/view/english/",
      gloss: "/papers/special-relativity/s0/view/gloss/",
      reading: "/papers/special-relativity/s0/",
      results: "/papers/special-relativity/s0/view/results/",
      facsimile: "/papers/special-relativity/s0/view/facsimile/",
    },
  };
  test("source, English and secondary explanation anchors reach their existing static section", () => {
    for (const hash of [
      "#s10-p1-s1",
      "#en-s10-p1-s1",
      "#split-gloss--s10-p1-s1",
      "#split-gloss--eq-s10-d1",
      "#eq-s10-d1",
      "#pane-b--sr-dynamics",
      "#sr-dynamics",
    ]) {
      const next = splitSectionDestination(
        new URL(
          `https://example.test/papers/special-relativity/view/split/?panes=english,reading${hash}`,
        ),
        scope,
      );
      expect(next?.pathname).toBe("/papers/special-relativity/s10/view/split/");
      expect(next?.hash).toBe(hash);
      expect(next?.searchParams.get("panes")).toBe("english,reading");
    }
  });
  test("recorded placements carry printed equation names and result links into the section that renders them", () => {
    const recordedSections = splitRecordedSections(
      new Map([
        ["eq-A", "s10"],
        ["eq-s10-d1", "s10"],
      ]),
      [{ resultId: "relativistic-work", sectionAnchors: ["s1", "s10"] }],
    );
    expect(Object.keys(recordedSections)).toEqual(["eq-A", "result-relativistic-work"]);
    for (const [hash, section] of [
      ["#eq-A", "s10"],
      ["#split-row-eq-A", "s10"],
      ["#en-eq-A", "s10"],
      ["#split-gloss--eq-A", "s10"],
      ["#result-relativistic-work", "s1"],
    ] as const) {
      const incoming = new URL(
        "https://example.test/papers/special-relativity/view/split/?panes=reading,results" + hash,
      );
      const next = splitSectionDestination(incoming, { ...scope, recordedSections });
      expect(next?.pathname).toBe(scope.sectionHrefs[section]);
      expect(next?.search).toBe(incoming.search);
      expect(next?.hash).toBe(hash);
      expect(
        splitSectionDestination(incoming, { ...scope, section: "s10", recordedSections }),
      ).toBeNull();
    }
  });
  test("current, unknown, malformed and invented-section anchors never trigger a redirect", () => {
    for (const hash of [
      "#s0-p1",
      "#s999-p1",
      "#unknown",
      "#%E0%A4%A",
      "#pane-b--missing",
      `#${"s".repeat(241)}`,
    ]) {
      expect(
        splitSectionDestination(
          new URL(`https://example.test/papers/special-relativity/view/split/${hash}`),
          scope,
        ),
      ).toBeNull();
    }
  });
});
