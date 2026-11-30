import { expect, test } from "bun:test";
import { loadParagraphBindings } from "../../content/bindings/paragraphBindings.ts";
import { exportMarkup } from "../../testing/exportMarkup.ts";
import { loadPaperMargins } from "../marginRecords.ts";
import { PaperPage } from "../PaperPage.tsx";
import { PaperReader } from "../PaperReader.tsx";
import { wrongTurnsByPassage } from "./PassageWrongTurns.tsx";

for (const paper of ["brownian-motion", "mass-energy", "light-quanta", "special-relativity"]) {
  test(`${paper}: every ledger entry reaches the explanations of its bound paragraphs`, () => {
    const records = loadPaperMargins(paper).misconceptions;
    const bindings = loadParagraphBindings(process.cwd(), paper) ?? [];
    const actual = wrongTurnsByPassage(records, bindings);
    for (const record of records) {
      const passages = new Set(
        bindings.filter((b) => record.anchors.includes(b.unit)).flatMap((b) => b.passages),
      );
      expect(passages.size, record.id).toBeGreaterThan(0);
      const found = [...actual.entries()].flatMap(([id, entries]) =>
        entries.filter((e) => e.id === record.id).map(() => id),
      );
      expect(found.sort(), record.id).toEqual([...passages].sort());
    }
  });
}

for (const [paperId, section, wanted, unrelated] of [
  ["brownian-motion", "s4", "misc-bm-mean-is-zero", "misc-bm-synthetic-count"],
  ["mass-energy", "s0", "misc-me-low-speed-exact", "misc-sr-contraction-camera"],
] as const) {
  test(`${paperId}: the section offers the authored correction in a native disclosure`, async () => {
    const route =
      paperId === "brownian-motion" ? PaperReader({ section }) : PaperPage({ paperId, section });
    const html = await exportMarkup(await route);
    const disclosures = Array.from(
      html.matchAll(/<details[^>]+data-passage-wrong-turns=""[^>]*>([\s\S]*?)<\/details>/g),
      (m) => m[1],
    ).join("");
    expect(disclosures).toContain(`href="/papers/${paperId}/#misconception-${wanted}"`);
    expect(disclosures).not.toContain(unrelated);
    expect(disclosures).toContain("<summary>");
  });
}
