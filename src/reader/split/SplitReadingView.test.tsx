import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { plainText } from "../../content/schemas/inlines.ts";
import { loadPaper } from "../../content/server.ts";
import { installDom, uninstallDom } from "../../testing/reactDom.ts";
import { FaceFallback } from "../FaceFallback.tsx";
import { buildAlignmentIndex } from "../faces/alignment.ts";
import { loadBilingualEdition } from "../faces/bilingualLoader.ts";
import { faceLinkHref } from "../paperRoutes.ts";
import { attachSplitReader } from "./controller.ts";
import { SplitReadingView } from "./SplitReadingView.tsx";
import { SPLIT_GLOSS_PREFIX } from "./selection.ts";
import { splitSourceSection } from "./sourceSection.ts";

const textOf = (html: string) =>
  html
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, "");
const probe = (text: string) =>
  text
    .split(/[&<>"'‘’“”$\\]/)
    .map((s) => s.replace(/\s+/g, ""))
    .find((s) => s.length >= 35)
    ?.slice(0, 35);
function uniqueIds(html: string) {
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
  const seen = new Set<string | undefined>();
  const duplicates: (string | undefined)[] = [];
  for (const id of ids) {
    if (seen.has(id)) duplicates.push(id);
    seen.add(id);
  }
  expect(duplicates).toEqual([]);
  return seen;
}

describe("published split reading markup", () => {
  test("the published relativity source and explanation retain their passage when opened alone", async () => {
    const paper = "special-relativity";
    const section = "s1";
    const payload = await loadPaper(paper);
    const html = renderToStaticMarkup(
      await SplitReadingView({
        payload,
        edition: await loadBilingualEdition(paper),
        section,
        availability: {},
      }),
    );
    await installDom();
    let detach: (() => void) | undefined;
    try {
      window.history.replaceState(
        null,
        "",
        `${faceLinkHref(paper, "split", section)}?panes=english,reading&detail=2&notation=modern#en-s1-p10-s1b`,
      );
      document.body.innerHTML = html;
      const root = document.querySelector<HTMLElement>("[data-split-comparison]");
      expect(root).not.toBeNull();
      if (!root) throw new Error("Missing published split reader");
      detach = attachSplitReader(root, {
        paper,
        section,
        sections: payload.paper.sections.map((s) => s.id),
        argumentSections: Object.fromEntries(payload.arguments.map((a) => [a.id, a.section])),
        sectionHrefs: Object.fromEntries(
          payload.paper.sections.map((s) => [s.id, faceLinkHref(paper, "split", s.id)]),
        ),
        faceHrefs: {
          parallel: faceLinkHref(paper, "parallel", section),
          german: faceLinkHref(paper, "german", section),
          english: faceLinkHref(paper, "english", section),
          gloss: faceLinkHref(paper, "gloss", section),
          reading: faceLinkHref(paper, "reading", section),
          results: faceLinkHref(paper, "results", section),
          facsimile: faceLinkHref(paper, "facsimile", section),
        },
      });
      const source = root.querySelector<HTMLAnchorElement>("[data-split-source-face-link]");
      const explanation = root.querySelector<HTMLAnchorElement>("[data-split-companion-face-link]");
      expect(source?.hash).toBe("#s1-p10-s1b");
      expect(source?.search).toBe("?detail=2&notation=modern");
      expect(explanation?.hash).toBe("#arg-sr-synchronization");
      const jump = root.querySelector<HTMLAnchorElement>(
        'a[data-split-go="companion"][href="#pane-b--arg-sr-synchronization"]',
      );
      expect(jump).not.toBeNull();
      jump?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      expect(window.location.hash).toBe("#pane-b--arg-sr-synchronization");
      expect(explanation?.hash).toBe("#arg-sr-synchronization");
      // This real argument covers several source paragraphs: keep the section rather than
      // silently picking one of them as though it were an exact inverse correspondence.
      expect(source?.hash).toBe("#s1");
    } finally {
      detach?.();
      await uninstallDom();
    }
  }, 30000);

  for (const paperId of ["brownian-motion", "light-quanta", "special-relativity", "mass-energy"]) {
    test(`${paperId} starts with actual bilingual prose and the first section's authored explanation`, async () => {
      const payload = await loadPaper(paperId);
      const edition = await loadBilingualEdition(paperId);
      if (!edition) throw new Error(`missing edition ${paperId}`);
      const first = payload.paper.sections[0];
      if (!first) throw new Error("missing first section");
      const html = renderToStaticMarkup(await FaceFallback({ paperId, face: "split" }));
      const text = textOf(html);
      const sourceProbe = edition.blocks
        .filter((b) => b.section === first.id && b.kind === "paragraph")
        .map((b) => probe(plainText(b.inlines)))
        .find(Boolean);
      const translationProbe = edition.units
        .filter((u) => u.sourceRefs.some((ref) => ref.id.startsWith(`${first.id}-p`)))
        .map((u) => probe(plainText(u.inlines)))
        .find(Boolean);
      const args = payload.arguments.filter((a) => a.section === first.id);
      const explanationProbe = args
        .flatMap((a) => a.readings.full)
        .filter((b) => b.kind === "paragraph")
        .map((b) => (b.kind === "paragraph" ? probe(b.text) : undefined))
        .find(Boolean);
      expect(sourceProbe).toBeDefined();
      expect(translationProbe).toBeDefined();
      expect(explanationProbe).toBeDefined();
      expect(text).toContain(sourceProbe ?? "missing German");
      expect(text).toContain(translationProbe ?? "missing English");
      expect(text).toContain(explanationProbe ?? "missing explanation");
      const ids = uniqueIds(html);
      const firstSentence = edition.blocks
        .filter((block) => block.section === first.id && block.kind === "paragraph")
        .flatMap((block) => block.sentenceSpans)[0];
      expect(firstSentence).toBeDefined();
      expect(ids.has(`${SPLIT_GLOSS_PREFIX}${firstSentence?.id}`)).toBe(true);
      expect(html).toContain('data-split-language="gloss"');
      expect(
        html
          .match(/<noscript>[\s\S]*?<\/noscript>/g)
          ?.some((fallback) =>
            fallback.includes(`href="/papers/${paperId}/${first.id}/view/gloss/"`),
          ),
      ).toBe(true);
      expect(html).toContain('data-split-gloss-tools="true" hidden=""');
      for (const a of args) {
        expect(ids.has(`pane-b--${a.id}`)).toBe(true);
        expect(ids.has(a.id)).toBe(true);
      }
      for (const a of payload.arguments.filter((a) => a.section !== first.id))
        expect(ids.has(`pane-b--${a.id}`)).toBe(false);
      for (const section of payload.paper.sections)
        expect(html).toContain(`/papers/${paperId}/${section.id}/view/split/`);
      expect(html).toContain('data-split-source-content="true"');
      expect(html).toContain("data-split-explanation");
      expect(html).not.toContain("data-face-reading");
      expect(html).not.toContain("<iframe");
      expect(html).toContain('<option value="facsimile">Original journal scan</option>');
      expect(html).toContain('<option value="reading">Explanation</option>');
      expect(html).toContain(`href="/papers/${paperId}/${first.id}/view/facsimile/#`);
      expect(html).toContain("data-split-scan=");
      expect(html).not.toContain("data-facsimile-plate=");
      expect(html).toContain('data-split-controls="true" hidden="" disabled=""');
      expect(html).not.toMatch(/id="split-(?:source|companion)-pane"[^>]*hidden=/);
    }, 30000);
  }

  test("relativity section 3 contains neither introduction nor section 10 text or translation", async () => {
    const edition = await loadBilingualEdition("special-relativity");
    if (!edition) throw new Error("missing relativity edition");
    const source = splitSourceSection(edition, "s3");
    const alignment = buildAlignmentIndex(source.alignment, source.blocks, source.units);
    expect(alignment.sourceToTarget.has("s3-p1-s1")).toBe(true);
    expect(alignment.sourceToTarget.has("s0-p1-s1")).toBe(false);
    expect(alignment.sourceToTarget.has("s10-p1-s1")).toBe(false);
    const html = renderToStaticMarkup(
      await FaceFallback({ paperId: "special-relativity", section: "s3", face: "split" }),
    );
    const ids = uniqueIds(html);
    expect(ids.has("s3-p1")).toBe(true);
    expect(ids.has(`${SPLIT_GLOSS_PREFIX}s3-p1-s1`)).toBe(true);
    expect(html).toContain('data-translation-unit-id="s3-p1-s1"');
    for (const block of source.blocks.filter((item) => item.kind !== "equation")) {
      for (const node of block.inlines) {
        if (node.kind === "math" && node.display && node.equationId) {
          expect(ids.has(node.equationId)).toBe(true);
          expect(ids.has(`${SPLIT_GLOSS_PREFIX}${node.equationId}`)).toBe(true);
        }
      }
    }
    for (const section of ["s0", "s10"]) {
      expect(html).not.toContain(`data-split-source-row="${section}-`);
      expect(html).not.toContain(`data-translation-unit-id="${section}-`);
    }
    expect(ids.has("masthead-title")).toBe(false);
    expect(html).toContain('href="#pane-b--');
    expect(html).toContain('href="#split-row-s3-');
  }, 30000);

  test("light-quanta section 1 footnotes and their displayed equations have unique targets", async () => {
    const html = renderToStaticMarkup(
      await FaceFallback({ paperId: "light-quanta", section: "s1", face: "split" }),
    );
    const ids = uniqueIds(html);
    expect(ids.has("s1-fn3")).toBe(true);
    expect(ids.has("footnote-s1-fn3")).toBe(true);
    expect(html).toContain('data-split-results="true" hidden=""');
    expect(html).toContain("data-result-id");
  }, 30000);

  test("unknown sections fail explicitly instead of serving the first section under a false title", async () => {
    const payload = await loadPaper("mass-energy");
    await expect(
      SplitReadingView({ payload, edition: null, section: "s999", availability: {} }),
    ).rejects.toMatchObject({ code: "split-section-missing" });
  });
});
