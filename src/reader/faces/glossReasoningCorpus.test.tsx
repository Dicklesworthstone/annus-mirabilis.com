import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { getModalityClasses } from "../../content/schemas/glossConventions.ts";
import { loadBilingualEdition } from "./bilingualLoader.ts";
import { GlossFace } from "./GlossFace.tsx";

test("the four reading faces expose the authored reasoning notes for each kind of qualification", async () => {
  const modalityClasses = getModalityClasses();
  const expected = ["condition", "consequence", "hedge", "necessity", "restriction"];
  const found = new Set<string>();
  for (const paper of ["light-quanta", "brownian-motion", "special-relativity", "mass-energy"]) {
    const edition = await loadBilingualEdition(paper);
    if (!edition?.glossUnits) throw new Error("No gloss for " + paper);
    const example = edition.glossUnits.find(unit =>
      unit.tokens.some(token => expected.includes(token.noteClass ?? "")));
    const block = edition.blocks.find(block => block.sentenceSpans.some(span => span.id === example?.sentenceId));
    expect(block, paper).toBeDefined();
    const html = renderToStaticMarkup(<GlossFace
      paper={edition.paper} blocks={edition.blocks} glossUnits={edition.glossUnits}
      section={block!.section} modalityClasses={modalityClasses} initialReasoningWords
    />);
    for (const category of expected) {
      if (html.includes(`data-modality-class="${category}"`)) found.add(category);
    }
    expect(html).toContain("reasoning-word-item");
    expect(html).toContain(`data-modality-class="${example!.tokens.find(token => expected.includes(token.noteClass ?? ""))!.noteClass}"`);
  }
  expect([...found].sort()).toEqual([...expected].sort());
});
