import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { resolveFacsimileTarget } from "../../facsimile/document.ts";
import { loadFacsimileDocument } from "../../facsimile/server.ts";
import { resultCardsFor } from "./fromRecords.ts";
import { ResultCard } from "./ResultCard.tsx";

const papers = {
  "light-quanta": "ap-17-132",
  "brownian-motion": "ap-17-549",
  "special-relativity": "ap-17-891",
  "mass-energy": "ap-18-639",
};

describe("result citations reach their original journal scan", () => {
  for (const [paper, key] of Object.entries(papers)) {
    test(`${paper}: every quotation has a real link resolved by the existing source map`, async () => {
      const cards = await resultCardsFor(paper);
      const scan = await loadFacsimileDocument(paper, key);
      if (!cards?.length || scan.kind !== "available")
        throw new Error("This paper requires its result records and published scan");
      const browser = new Window({ url: "https://annus-mirabilis.com/" });
      const document = browser.document;
      let checked = 0;
      try {
        for (const card of cards) {
          document.body.innerHTML = renderToStaticMarkup(<ResultCard card={card} scanAlongside />);
          const links = [...document.querySelectorAll("a[data-split-scan]")];
          expect(links).toHaveLength(card.printed?.length ?? 0);
          for (const [index, citation] of (card.printed ?? []).entries()) {
            const target = citation.germanHref.split("#")[1] ?? citation.anchor;
            const link = links[index];
            expect(link?.getAttribute("href")).toBe(`/papers/${paper}/view/facsimile/#${target}`);
            expect(link?.getAttribute("data-split-scan")).toBe(target);
            expect(link?.textContent).toContain("original journal scan");
            // Use the authoritative unit/edition alias map, including sentence and display IDs.
            // A model's compiled equation IDs are not source anchors and never supply a fallback.
            const pdfPage = resolveFacsimileTarget(scan.document, target);
            expect(pdfPage).not.toBeNull();
            expect(scan.document.pages.some((page) => page.pdfPage === pdfPage)).toBe(true);
            checked++;
          }
          document.body.innerHTML = renderToStaticMarkup(<ResultCard card={card} />);
          expect(document.querySelectorAll("[data-split-scan]")).toHaveLength(0);
          expect(
            document.querySelectorAll(`a[href^="/papers/${paper}/view/facsimile/#"]`),
          ).toHaveLength(card.printed?.length ?? 0);
        }
        expect(checked).toBeGreaterThan(0);
        const first = cards[0];
        if (!first) throw new Error("Missing first result");
        document.body.innerHTML = renderToStaticMarkup(
          <ResultCard card={{ ...first, printed: [] }} scanAlongside />,
        );
        expect(document.querySelectorAll("[data-split-scan]")).toHaveLength(0);
        expect(
          document.querySelectorAll(`a[href^="/papers/${paper}/view/facsimile/#"]`),
        ).toHaveLength(0);
      } finally {
        await browser.happyDOM.abort();
      }
    }, 30000);
  }
});
