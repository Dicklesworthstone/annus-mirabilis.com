import { strToU8, type Zippable, zipSync } from "fflate";
import { escapeHtml } from "./assets.ts";
import type { OfflineChapterEntry } from "./chapter.ts";

type Chapter = Readonly<{ entry: OfflineChapterEntry; html: string }>;

/** The edition contains the admitted chapter HTML, with navigation local to the extracted folder. */
export function packageOfflinePaper(title: string, chapters: readonly Chapter[]): Uint8Array {
  const files: Zippable = {};
  const fileName = (entry: OfflineChapterEntry) => `chapter-${entry.section}.html`;
  const link = (entry: OfflineChapterEntry, label: string) =>
    `<a href="${fileName(entry)}">${escapeHtml(label)}</a>`;
  const contents = chapters.map(({ entry }) => `<li>${link(entry, entry.title)}</li>`).join("");
  files["index.html"] = strToU8(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · Contents</title>
<style>body{max-width:48rem;margin:2rem auto;padding:0 1rem;font:1.125rem/1.6 Georgia,serif;color:#222;background:#fffdf7}a{color:#733221}li{margin-block:.5rem}</style></head>
<body><main><h1>${escapeHtml(title)}</h1><nav aria-label="Chapters"><h2>Contents</h2><ol>${contents}</ol></nav></main></body></html>\n`);

  for (const [index, chapter] of chapters.entries()) {
    const previous = chapters[index - 1]?.entry;
    const next = chapters[index + 1]?.entry;
    const navigation = [
      '<a href="index.html">Contents</a>',
      ...(previous ? [link(previous, `Previous: ${previous.title}`)] : []),
      ...(next ? [link(next, `Next: ${next.title}`)] : []),
    ].join(" · ");
    const nav = `<nav aria-label="Chapters" data-screen-only>${navigation}</nav>`;
    // The generator owns the document structure. Keep all scientific content, original anchors,
    // fonts, notices, CSP and the hash-pinned reading script intact.
    files[fileName(chapter.entry)] = strToU8(
      chapter.html
        .replace("<main>", () => `${nav}<main>`)
        .replace("</main>", () => `</main>${nav}`),
    );
  }
  // ZIP records store *local* civil time. Use the same representable date in every timezone.
  return zipSync(files, { level: 6, mtime: new Date(1980, 0, 1) });
}
