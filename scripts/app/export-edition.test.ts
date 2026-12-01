/**
 * The app edition export (App plan §5): what ships, what is excluded and why,
 * and the files the Xcode bundling phase consumes. Fixtures are real files in a
 * temporary directory, exported by the real function.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { readerDataManifest } from "../../src/platform/app-bridge/readerData.ts";
import {
  SETTINGS_SNAPSHOT_PLACEHOLDER,
  SETTINGS_SNAPSHOT_TEMPLATE,
  SITE_TYPE_SIZES,
} from "../../src/platform/app-bridge/settingsSnapshot.ts";
import { TEST_CONSOLE_USER_SCRIPT_SOURCE } from "../../src/platform/app-bridge/testConsole.ts";
import { BRIDGE_USER_SCRIPT_SOURCE } from "../../src/platform/app-bridge/userScripts.ts";
import { packageSearchIndex } from "../../src/search/build.ts";
import { newRunIdentity, TestLogger } from "../../src/testing/log/logger.ts";
import { parseLogLine } from "../../src/testing/log/schema.ts";
import { spawnObserved } from "../spawnObserved.ts";
import {
  AppExportError,
  BRIDGE_SCRIPT_FILE,
  contentTypeFor,
  EXCLUSION_RULES,
  EXPORT_LOG_SUITE,
  editionDigest,
  editionDirectories,
  exportEdition,
  exportLogEvent,
  largestFiles,
  OCTET_STREAM,
  planEdition,
  RELEASE_RECORD_SCHEMA,
  readReleaseRecord,
  referencedDigests,
  releaseBinding,
  SETTINGS_SNAPSHOT_FILE,
  siteBinding,
  TEST_CONSOLE_FILE,
  unsafePathReason,
} from "./export-edition.ts";
import {
  NATIVE_CATALOG_FILE,
  NATIVE_CATALOG_SCHEMA,
  type NativeCatalog,
} from "./native-catalog.ts";
import { NATIVE_SEARCH_MANIFEST_PATH, NATIVE_SEARCH_SCRIPT_FILE } from "./native-search.ts";

const LIVE = "a".repeat(64);
const STALE = "b".repeat(64);
const CHAINED = "c".repeat(64);

/** A catalogue whose pages the fixture site carries; the real one is built from content/. */
const CATALOG: NativeCatalog = {
  schemaVersion: NATIVE_CATALOG_SCHEMA,
  papers: [
    {
      slug: "light-quanta",
      name: "Light quanta",
      title: "Light quanta",
      germanTitle:
        "Über einen die Erzeugung und Verwandlung des Lichtes betreffenden heuristischen Gesichtspunkt",
      description: "A fixture.",
      route: "/papers/",
      sections: [{ id: "s1", title: "§1", route: "/papers/", anchor: "s1" }],
    },
  ],
  discover: [],
  labs: [],
};

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "app-edition-out-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const SITE: Record<string, string> = {
  "index.html": `<a href="/papers/">Papers</a><link href="/edition/${LIVE}/record.json">`,
  "index.txt": "flight payload for /",
  "404.html": "not found",
  "papers/index.html": "papers",
  "papers/index.txt": "flight payload for /papers/",
  "papers/pdfs/ap-17-132.pdf": "%PDF-1.4",
  "papers/transcripts/ap-17-132-machine-draft.txt": "a machine draft, not a flight payload",
  [`edition/${LIVE}/record.json`]: `{"next":"edition/${CHAINED}/more.md"}`,
  [`edition/${CHAINED}/more.md`]: "chained",
  [`edition/${STALE}/record.json`]: `{"orphan":"edition/${"d".repeat(64)}/x.md"}`,
  "edition/kitchen/worksheet.txt": "not a digest directory",
  "robots.txt": "User-agent: *",
  "sitemap.xml": `<urlset>${["/", "/papers/"].map((r) => `<url><loc>https://annus-mirabilis.com${r}</loc></url>`).join("")}</urlset>`,
  "opengraph-image": "png bytes",
  "share/brownian-motion.png": "png bytes",
  "offline/chapter-1.html": "an offline chapter",
  "wasm/kernel.wasm": "\u0000asm",
  "fonts/newsreader/OFL.txt": "licence",
  "pdfjs/pdf.worker.min.mjs": "the PDF.js worker",
  "pdfjs/wasm/openjpeg.wasm": "\u0000asm",
};

describe("contentTypeFor", () => {
  it("names the type from a fixed table, case-insensitively", () => {
    assert.equal(contentTypeFor("a/b/index.html"), "text/html; charset=utf-8");
    assert.equal(contentTypeFor("x/kernel.WASM"), "application/wasm");
    assert.equal(contentTypeFor("fonts/a.woff2"), "font/woff2");
    assert.equal(contentTypeFor("chunks/app.mjs"), "text/javascript; charset=utf-8");
  });

  it("falls back to octet-stream for an unknown or missing extension, never a guess", () => {
    assert.equal(contentTypeFor("pdfjs/wasm/LICENSE_QCMS"), OCTET_STREAM);
    assert.equal(contentTypeFor("fragments/_none"), OCTET_STREAM);
    assert.equal(contentTypeFor("dir/.hidden"), OCTET_STREAM);
    assert.equal(contentTypeFor("data.unknownext"), OCTET_STREAM);
  });
});

describe("referencedDigests", () => {
  const paths = Object.keys(SITE);
  const digests = referencedDigests(paths, (path) => SITE[path] ?? "");

  it("keeps a digest a page names and one named from inside a kept digest", () => {
    assert.ok(digests.has(LIVE));
    assert.ok(digests.has(CHAINED));
  });

  it("does not keep a digest named only from inside an unreferenced digest", () => {
    assert.ok(!digests.has(STALE));
    assert.ok(!digests.has("d".repeat(64)));
  });
});

describe("planEdition", () => {
  const paths = Object.keys(SITE);
  const plan = planEdition(
    paths,
    referencedDigests(paths, (path) => SITE[path] ?? ""),
  );
  const excludedBy = (rule: string) => plan.excluded.get(rule) ?? [];

  it("drops the pinned facsimile PDFs", () => {
    assert.deepEqual(excludedBy("facsimile-pdf"), ["papers/pdfs/ap-17-132.pdf"]);
  });

  it("drops the PDF viewer, which opens only the facsimile PDFs the app never bundles", () => {
    assert.deepEqual(excludedBy("unused-pdf-viewer"), [
      "pdfjs/pdf.worker.min.mjs",
      "pdfjs/wasm/openjpeg.wasm",
    ]);
  });

  it("drops a flight payload only where its page exists, and keeps other text files", () => {
    assert.deepEqual(excludedBy("flight-payload"), ["index.txt", "papers/index.txt"]);
    assert.ok(plan.included.includes("papers/transcripts/ap-17-132-machine-draft.txt"));
    assert.ok(plan.included.includes("edition/kitchen/worksheet.txt"));
    assert.ok(plan.included.includes("fonts/newsreader/OFL.txt"));
  });

  it("drops unreferenced edition digests and keeps the live and chained ones", () => {
    assert.deepEqual(excludedBy("unreferenced-edition-digest"), [`edition/${STALE}/record.json`]);
    assert.ok(plan.included.includes(`edition/${LIVE}/record.json`));
    assert.ok(plan.included.includes(`edition/${CHAINED}/more.md`));
  });

  it("drops crawler files and share cards", () => {
    assert.deepEqual(excludedBy("crawler-file"), ["robots.txt", "sitemap.xml"]);
    assert.deepEqual(excludedBy("share-card-image"), [
      "opengraph-image",
      "share/brownian-motion.png",
    ]);
  });

  it("ships everything no rule names, including offline chapters, 404 and WASM", () => {
    for (const path of [
      "index.html",
      "404.html",
      "papers/index.html",
      "offline/chapter-1.html",
      "wasm/kernel.wasm",
    ]) {
      assert.ok(plan.included.includes(path), path);
    }
  });

  /**
   * A SIBLING OF THE PINNED WASM BUNDLE IS DROPPED, AND THE PINNED ONE IS KEPT
   * (am-rc1001-bridge-plan-pcjk.41, am-tny4).
   *
   * `public/wasm/manifest.json` names one bundle and the loader reads that manifest, so a file under
   * another digest in the same directory cannot be reached by any page. Before this rule the export
   * met those files at `assertFrankensimWasmPinned` and refused the WHOLE edition with
   * `edition-wasm-unpinned` -- measured on the real build of 2026-10-10, four files under
   * `wasm/fs-annus-diffusion/105d7ffc15414de5/`, the 154-byte placeholder, beside the pinned
   * `80a1f8fda6f69003`.
   *
   * The four cases are the deliverable, not the one reclassification: the pinned bundle must be
   * KEPT, a sibling DROPPED, pdf.js wasm untouched (a check over every wasm file would refuse four
   * pdf.js modules, as assertFrankensimWasmPinned's own docblock records), and an absent pinned
   * manifest must drop NOTHING rather than everything.
   */
  describe("unpinned-wasm-bundle", () => {
    const PINNED = "wasm/fs-annus-diffusion/80a1f8fda6f69003";
    const wasmPaths = [
      `${PINNED}/fs_annus_diffusion_bg.wasm`,
      `${PINNED}/fs_annus_diffusion.js`,
      "wasm/fs-annus-diffusion/105d7ffc15414de5/fs_annus_diffusion_bg.wasm",
      "wasm/fs-annus-diffusion/105d7ffc15414de5/fs_annus_diffusion.js",
      "pdfjs/wasm/openjpeg.wasm",
      "wasm/kernel.wasm",
    ];
    const withPinned = planEdition(wasmPaths, new Set<string>(), PINNED);
    const dropped = withPinned.excluded.get("unpinned-wasm-bundle") ?? [];

    it("drops every file under a sibling digest, naming them", () => {
      assert.deepEqual(dropped, [
        "wasm/fs-annus-diffusion/105d7ffc15414de5/fs_annus_diffusion.js",
        "wasm/fs-annus-diffusion/105d7ffc15414de5/fs_annus_diffusion_bg.wasm",
      ]);
    });

    it("keeps the pinned bundle, which is what the refusal exists to protect", () => {
      assert.ok(withPinned.included.includes(`${PINNED}/fs_annus_diffusion_bg.wasm`));
      assert.ok(withPinned.included.includes(`${PINNED}/fs_annus_diffusion.js`));
    });

    it("leaves wasm outside the pinned bundle's directory alone", () => {
      // pdfjs/wasm/openjpeg.wasm is dropped by `unused-pdf-viewer`, not by this rule, and
      // wasm/kernel.wasm is kept outright: neither is a sibling of the pinned bundle.
      assert.ok(!dropped.includes("pdfjs/wasm/openjpeg.wasm"));
      assert.ok(withPinned.included.includes("wasm/kernel.wasm"));
    });

    it("drops nothing when no pinned manifest was read", () => {
      const noPin = planEdition(wasmPaths, new Set<string>());
      assert.deepEqual(noPin.excluded.get("unpinned-wasm-bundle") ?? [], []);
      for (const path of wasmPaths.filter((x) => !x.startsWith("pdfjs/")))
        assert.ok(noPin.included.includes(path), path);
    });
  });

  it("puts every path in exactly one bucket", () => {
    const excluded = [...plan.excluded.values()].flat();
    assert.equal(plan.included.length + excluded.length, paths.length);
    assert.equal(new Set([...plan.included, ...excluded]).size, paths.length);
  });

  it("gives every rule a reason a reader of the manifest can act on", () => {
    for (const rule of EXCLUSION_RULES) {
      assert.ok(rule.reason.length > 40, rule.id);
    }
  });
});

describe("unsafePathReason", () => {
  it("refuses a path Xcode would expand as a build setting", () => {
    assert.match(unsafePathReason("a/$(HOME)/b.html") ?? "", /build setting/);
    assert.equal(unsafePathReason("papers/brownian-motion/index.html"), null);
  });
});

describe("editionDigest", () => {
  const a = { path: "a.html", sha256: "1".repeat(64), size: 1, contentType: "text/html" };
  const b = { path: "b.html", sha256: "2".repeat(64), size: 2, contentType: "text/html" };

  it("does not depend on listing order", () => {
    assert.equal(editionDigest([a, b]), editionDigest([b, a]));
  });

  it("changes when one file's bytes change", () => {
    assert.notEqual(editionDigest([a, b]), editionDigest([a, { ...b, sha256: "3".repeat(64) }]));
  });
});

describe("exportEdition", () => {
  it("writes a manifest, checksums and file lists that agree with the bytes on disk", () => {
    const out = fixture(SITE);
    const dest = mkdtempSync(join(tmpdir(), "app-edition-dest-"));
    const result = exportEdition({ repo: dirname(out), outDir: out, dest, catalog: CATALOG });
    const manifest = JSON.parse(readFileSync(join(dest, "edition-manifest.json"), "utf8"));

    assert.equal(manifest.files.length, result.fileCount);
    assert.deepEqual(manifest.sourceAssets, [], "older exports do not invent source download pins");
    assert.ok(result.fileCount > 0);
    for (const file of manifest.files) {
      const bytes = readFileSync(join(out, file.path));
      assert.equal(file.sha256, createHash("sha256").update(bytes).digest("hex"), file.path);
      assert.equal(file.size, bytes.byteLength, file.path);
    }
    const sums = readFileSync(join(dest, "edition.sha256"), "utf8").trim().split("\n");
    assert.equal(sums.length, result.fileCount);
    assert.equal(sums[0], `${manifest.files[0].sha256}  ${manifest.files[0].path}`);
    const listed = readFileSync(join(dest, "edition-files.txt"), "utf8").trim().split("\n");
    assert.deepEqual(
      listed,
      manifest.files.map((file: { path: string }) => file.path),
    );
    const outputs = readFileSync(join(dest, "edition-outputs.xcfilelist"), "utf8")
      .trim()
      .split("\n");
    const directories = editionDirectories(manifest.files);
    assert.ok(directories.includes("papers") && directories.includes(`edition/${LIVE}`));
    assert.ok(
      directories.indexOf("edition") < directories.indexOf(`edition/${LIVE}`),
      "parents come first",
    );
    // The manifest, the three user scripts, the catalogue, and Edition/ itself, then its
    // directories and files.
    assert.equal(outputs.length, 6 + directories.length + result.fileCount);
    const [script, snapshot, testConsole] = manifest.userScripts;
    const written = readFileSync(join(dest, BRIDGE_SCRIPT_FILE), "utf8");
    assert.equal(written, BRIDGE_USER_SCRIPT_SOURCE);
    assert.equal(script.file, BRIDGE_SCRIPT_FILE);
    assert.equal(script.sha256, createHash("sha256").update(written).digest("hex"));
    assert.ok(
      outputs.some((line) => line.endsWith(`/${BRIDGE_SCRIPT_FILE}`)),
      "the script is a declared output",
    );
    const payload = join(dest, "payloads", result.editionDigest);
    assert.equal(readFileSync(join(dest, "edition-source.txt"), "utf8"), `${payload}\n`);
    const inputs = readFileSync(join(dest, "edition-inputs.xcfilelist"), "utf8").trim().split("\n");
    assert.ok(inputs.includes(`${payload}/index.html`), "Xcode reads the captured edition");
    assert.ok(inputs.every((path) => !path.startsWith(`${out}/`)));
    assert.ok(
      outputs.some((line) => line.endsWith("/Edition/papers")),
      "a directory is declared",
    );
    assert.equal(manifest.site.commit, null);
    assert.equal(manifest.site.binding, "unbound");
    assert.equal(manifest.editionDigest, result.editionDigest);
    // The settings snapshot: pinned like the bridge, with the one span the app fills in.
    const template = readFileSync(join(dest, SETTINGS_SNAPSHOT_FILE), "utf8");
    assert.equal(template, SETTINGS_SNAPSHOT_TEMPLATE);
    assert.equal(snapshot.id, "settings-snapshot");
    assert.equal(snapshot.sha256, createHash("sha256").update(template).digest("hex"));
    assert.equal(snapshot.placeholder, SETTINGS_SNAPSHOT_PLACEHOLDER);
    assert.equal(
      template.split(SETTINGS_SNAPSHOT_PLACEHOLDER).length,
      2,
      "exactly one placeholder",
    );
    assert.ok(outputs.some((line) => line.endsWith(`/${SETTINGS_SNAPSHOT_FILE}`)));
    // The test console: pinned like the bridge, and marked as a DEBUG build's alone.
    const consoleText = readFileSync(join(dest, TEST_CONSOLE_FILE), "utf8");
    assert.equal(consoleText, TEST_CONSOLE_USER_SCRIPT_SOURCE);
    assert.deepEqual(
      [testConsole.id, testConsole.file, testConsole.debugOnly],
      ["test-console", TEST_CONSOLE_FILE, true],
    );
    assert.equal(testConsole.sha256, createHash("sha256").update(consoleText).digest("hex"));
    assert.ok(outputs.some((line) => line.endsWith(`/${TEST_CONSOLE_FILE}`)));
    assert.ok(inputs.some((line) => line.endsWith(`/${TEST_CONSOLE_FILE}`)));
    assert.deepEqual(manifest.settings, { typeSizes: [...SITE_TYPE_SIZES] });
    // The native screens' data, pinned like the scripts.
    const catalogText = readFileSync(join(dest, NATIVE_CATALOG_FILE), "utf8");
    assert.deepEqual(JSON.parse(catalogText), CATALOG);
    assert.equal(
      manifest.nativeCatalog.sha256,
      createHash("sha256").update(catalogText).digest("hex"),
    );
    assert.ok(outputs.some((line) => line.endsWith(`/${NATIVE_CATALOG_FILE}`)));
    // The app labels and exports the reader's data from this, never from its own copy.
    assert.deepEqual(manifest.readerData, JSON.parse(JSON.stringify(readerDataManifest())));
  });

  it("keeps the captured edition usable after the original web build moves", () => {
    const out = fixture(SITE);
    const dest = mkdtempSync(join(tmpdir(), "app-edition-dest-"));
    const options = { repo: dirname(out), outDir: out, dest, catalog: CATALOG };
    const first = exportEdition(options);
    const payloadPath = () => readFileSync(join(dest, "edition-source.txt"), "utf8").trim();
    const firstPayload = payloadPath();
    writeFileSync(join(out, "papers/index.html"), "second edition");
    assert.equal(
      readFileSync(join(firstPayload, "papers/index.html"), "utf8"),
      SITE["papers/index.html"],
    );
    const second = exportEdition(options);
    const secondPayload = payloadPath();
    assert.notEqual(first.editionDigest, second.editionDigest);
    assert.notEqual(firstPayload, secondPayload);
    assert.equal(
      readFileSync(join(firstPayload, "papers/index.html"), "utf8"),
      SITE["papers/index.html"],
    );
    renameSync(out, join(dest, "old-worktree"));
    const manifest = JSON.parse(readFileSync(second.manifestPath, "utf8"));
    assert.equal(
      join(options.repo, manifest.source.dir),
      out,
      "web parity retains the original build identity",
    );
    for (const file of manifest.files) {
      const bytes = readFileSync(join(secondPayload, file.path));
      assert.equal(createHash("sha256").update(bytes).digest("hex"), file.sha256, file.path);
    }
    assert.equal(existsSync(join(secondPayload, "papers/pdfs/ap-17-132.pdf")), false);
  });

  it("repairs a damaged snapshot on re-export of the same edition", () => {
    const out = fixture(SITE);
    const dest = mkdtempSync(join(tmpdir(), "app-edition-dest-"));
    const options = { repo: dirname(out), outDir: out, dest, catalog: CATALOG };
    exportEdition(options);
    const payload = readFileSync(join(dest, "edition-source.txt"), "utf8").trim();
    writeFileSync(join(payload, "index.html"), "damaged");
    exportEdition(options);
    assert.equal(readFileSync(join(payload, "index.html"), "utf8"), SITE["index.html"]);
  });

  it("refuses to snapshot into its own input tree", () => {
    const out = fixture(SITE);
    for (const dest of [out, join(out, "generated")]) {
      assert.throws(
        () => exportEdition({ repo: dirname(out), outDir: out, dest, catalog: CATALOG }),
        (error) => error instanceof AppExportError && error.code === "unsafe-edition-path",
      );
    }
  });

  it("leaves pdfjs/ out of the edition although the build has it, and reports what the rule dropped", () => {
    const out = fixture(SITE);
    const dest = mkdtempSync(join(tmpdir(), "app-edition-dest-"));
    exportEdition({ repo: dirname(out), outDir: out, dest, catalog: CATALOG });
    const manifest = JSON.parse(readFileSync(join(dest, "edition-manifest.json"), "utf8"));
    const viewer = ["pdfjs/pdf.worker.min.mjs", "pdfjs/wasm/openjpeg.wasm"];
    for (const path of viewer) {
      assert.ok(existsSync(join(out, path)), `the build has ${path}`);
    }
    const shipped = manifest.files.map((file: { path: string }) => file.path);
    assert.ok(shipped.length > 0);
    assert.deepEqual(
      shipped.filter((path: string) => path.startsWith("pdfjs/")),
      [],
    );
    const listed = readFileSync(join(dest, "edition-files.txt"), "utf8");
    assert.ok(!listed.includes("pdfjs/"), "the bundling phase's file list names no pdfjs/ file");
    const rule = manifest.exclusions.find(
      (entry: { rule: string }) => entry.rule === "unused-pdf-viewer",
    );
    assert.equal(rule.files, 2);
    assert.equal(
      rule.bytes,
      viewer.reduce((sum, path) => sum + Buffer.byteLength(SITE[path] ?? ""), 0),
    );
  });

  it("refuses to leave the PDF viewer out when a shipped page or script names it", () => {
    for (const [path, text] of [
      ["papers/index.html", `<script>new Worker("/pdfjs/pdf.worker.min.mjs")</script>`],
      ["_next/static/chunks/viewer.js", `o.workerSrc="pdf.worker.min.mjs"`],
    ] as const) {
      const out = fixture({ ...SITE, [path]: text });
      const dest = mkdtempSync(join(tmpdir(), "app-edition-dest-"));
      assert.throws(
        () => exportEdition({ repo: dirname(out), outDir: out, dest, catalog: CATALOG }),
        (error: unknown) =>
          error instanceof AppExportError &&
          error.code === "pdf-viewer-referenced" &&
          error.message.includes(path),
        path,
      );
    }
  });

  it("records no release unless one is given, and refuses one out/ cannot be tied to", () => {
    const out = fixture(SITE);
    const dest = mkdtempSync(join(tmpdir(), "app-edition-dest-"));
    exportEdition({ repo: dirname(out), outDir: out, dest, catalog: CATALOG });
    const manifest = JSON.parse(readFileSync(join(dest, "edition-manifest.json"), "utf8"));
    assert.equal(manifest.release, null);
    assert.equal(manifest.site.binding, "unbound");
    // The fixture sits in no git worktree, so no release can be shown to be its source.
    assert.throws(
      () =>
        exportEdition({
          repo: dirname(out),
          outDir: out,
          dest: mkdtempSync(join(tmpdir(), "app-edition-dest-")),
          catalog: CATALOG,
          release: {
            schema: RELEASE_RECORD_SCHEMA,
            toolRunId: "20260924T182708Z-33e8c77b",
            commit: "d5ff5c76e6388b8b76b5675c3f458987c5c8e5b0",
            profile: "scaffold",
          },
        }),
      (error: unknown) => error instanceof AppExportError && error.code === "release-unbound",
    );
  });

  it("gives the gate one schema-valid log event: what shipped, or the refusal and its code", () => {
    const out = fixture(SITE);
    const result = exportEdition({
      repo: dirname(out),
      outDir: out,
      dest: mkdtempSync(join(tmpdir(), "app-edition-dest-")),
      catalog: CATALOG,
    });
    let refusal: unknown;
    try {
      exportEdition({
        repo: dirname(out),
        outDir: out,
        dest: mkdtempSync(join(tmpdir(), "app-edition-dest-")),
        catalog: CATALOG,
        budgetBytes: 10,
      });
    } catch (error) {
      refusal = error;
    }
    assert.ok(refusal instanceof AppExportError);

    const root = mkdtempSync(join(tmpdir(), "app-export-log-"));
    const logger = new TestLogger(EXPORT_LOG_SUITE, "20260924T190000Z-0a1b2c3d", root);
    logger.log(exportLogEvent({ result }));
    logger.log(exportLogEvent({ error: refusal }));
    logger.flushSync();
    assert.equal(
      logger.filePath,
      join(root, "app-edition-export", "20260924T190000Z-0a1b2c3d.jsonl"),
    );
    // parseLogLine validates each line against the shared schema, which is closed.
    const [shipped, refused, ...rest] = readFileSync(logger.filePath, "utf8")
      .trim()
      .split("\n")
      .map(parseLogLine);
    assert.deepEqual(rest, []);

    assert.equal(shipped?.outcome, "passed");
    assert.equal(shipped?.artifactDigest, result.editionDigest);
    // The fixture's sitemap lists / and /papers/.
    assert.equal(result.routeCount, 2);
    assert.equal(shipped?.extra?.routeCount, 2);
    assert.equal(shipped?.extra?.fileCount, result.fileCount);
    assert.equal(shipped?.extra?.totalBytes, result.totalBytes);
    const exclusions = (shipped?.extra?.exclusions ?? []) as { rule: string; files: number }[];
    assert.equal(exclusions.find((entry) => entry.rule === "unused-pdf-viewer")?.files, 2);
    assert.equal(shipped?.extra?.release, null);

    assert.equal(refused?.outcome, "failed");
    assert.equal(refused?.resultStatus, "edition-over-budget");
    assert.match(refused?.message ?? "", /over the 10-byte budget/);
  });

  it("logs from the command line under the gate's run id, refusal included", () => {
    const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
    const logRunId = newRunIdentity();
    // This fixture lacks the pages the repository's own catalogue opens, so the command refuses
    // (catalog-route-missing): the failed branch is the one a gate most needs to see logged.
    const run = spawnObserved(
      process.execPath,
      [
        ...(process.versions.bun ? [] : ["--experimental-strip-types"]),
        "scripts/app/export-edition.ts",
        "--out",
        fixture(SITE),
        "--dest",
        mkdtempSync(join(tmpdir(), "app-edition-dest-")),
      ],
      { cwd: repo, env: { ...process.env, AM_LOG_RUN_ID: logRunId } },
    );
    const log = join(repo, "artifacts", "test-logs", EXPORT_LOG_SUITE, `${logRunId}.jsonl`);
    assert.equal(run.exitCode, 1, run.stderr);
    assert.ok(run.stderr.includes(log), run.stderr);
    const events = readFileSync(log, "utf8").trim().split("\n").map(parseLogLine);
    assert.equal(events.length, 1);
    assert.equal(events[0]?.logRunId, logRunId);
    assert.equal(events[0]?.outcome, "failed");
    assert.equal(events[0]?.resultStatus, "catalog-route-missing");
  });

  it("refuses an edition over its budget and names the size", () => {
    const out = fixture(SITE);
    const dest = mkdtempSync(join(tmpdir(), "app-edition-dest-"));
    assert.throws(
      () =>
        exportEdition({ repo: dirname(out), outDir: out, dest, catalog: CATALOG, budgetBytes: 10 }),
      (error: unknown) =>
        error instanceof AppExportError &&
        error.code === "edition-over-budget" &&
        /over the 10-byte budget/.test(error.message) &&
        /Largest files: index\.html \(\d+ bytes\), /.test(error.message),
    );
  });

  it("orders the largest files biggest first, breaking ties by path", () => {
    const files = [
      { path: "b.html", size: 5 },
      { path: "a.html", size: 5 },
      { path: "big.js", size: 9 },
      { path: "tiny.css", size: 1 },
    ];
    assert.equal(largestFiles(files, 3), "big.js (9 bytes), a.html (5 bytes), b.html (5 bytes)");
  });

  it("refuses a catalogue that would open a page the edition does not carry, naming it", () => {
    const out = fixture(SITE);
    const dest = mkdtempSync(join(tmpdir(), "app-edition-dest-"));
    const lost: NativeCatalog = {
      ...CATALOG,
      labs: [
        {
          paper: "brownian-motion",
          name: "Brownian motion",
          instruments: [{ id: "bm-01", name: "Tracer ensemble", route: "/lab/bm-01/" }],
        },
      ],
    };
    assert.throws(
      () => exportEdition({ repo: dirname(out), outDir: out, dest, catalog: lost }),
      (error: unknown) =>
        error instanceof AppExportError &&
        error.code === "catalog-route-missing" &&
        error.message.includes("/lab/bm-01/") &&
        !error.message.includes("/papers/,"),
    );
  });

  it("refuses a route the site lists that has no static page: the app would need a server for it", () => {
    const sitemap = `<urlset><url><loc>https://annus-mirabilis.com/</loc></url><url><loc>https://annus-mirabilis.com/lab/sr-01/</loc></url></urlset>`;
    const out = fixture({ ...SITE, "sitemap.xml": sitemap });
    const dest = mkdtempSync(join(tmpdir(), "app-edition-dest-"));
    assert.throws(
      () => exportEdition({ repo: dirname(out), outDir: out, dest, catalog: CATALOG }),
      (error: unknown) =>
        error instanceof AppExportError &&
        error.code === "route-needs-server" &&
        error.message.includes("1 of 2 route(s)") &&
        error.message.includes("/lab/sr-01/"),
    );
  });

  it("refuses a build with no route list, rather than checking no route at all", () => {
    for (const sitemap of [
      undefined,
      "<urlset/>",
      "<urlset><url><loc>https://example.com/</loc></url></urlset>",
    ]) {
      const files: Record<string, string> = { ...SITE };
      if (sitemap === undefined) delete files["sitemap.xml"];
      else files["sitemap.xml"] = sitemap;
      const out = fixture(files);
      const dest = mkdtempSync(join(tmpdir(), "app-edition-dest-"));
      assert.throws(
        () => exportEdition({ repo: dirname(out), outDir: out, dest, catalog: CATALOG }),
        (error: unknown) => error instanceof AppExportError && error.code === "no-route-list",
        String(sitemap),
      );
    }
  });

  it("refuses a page that asks for a file the build lacks and no rule names, naming both", () => {
    const out = fixture({
      ...SITE,
      "papers/index.html": `papers<script src="/_next/static/chunks/gone-0a1b.js"></script>`,
    });
    const dest = mkdtempSync(join(tmpdir(), "app-edition-dest-"));
    assert.throws(
      () => exportEdition({ repo: dirname(out), outDir: out, dest, catalog: CATALOG }),
      (error: unknown) =>
        error instanceof AppExportError &&
        error.code === "referenced-file-missing" &&
        error.message.includes("_next/static/chunks/gone-0a1b.js (asked for by papers/index.html)"),
    );
  });

  it("accepts a declared omission and a file named with brackets that the page percent-encodes", () => {
    const out = fixture({
      ...SITE,
      "papers/index.html": `papers<a href="/papers/pdfs/ap-17-132.pdf">facsimile</a><script src="/_next/static/chunks/app/%5Bpaper%5D/page-0a1b.js"></script>`,
      "_next/static/chunks/app/[paper]/page-0a1b.js": "self.page=1",
    });
    const dest = mkdtempSync(join(tmpdir(), "app-edition-dest-"));
    const result = exportEdition({ repo: dirname(out), outDir: out, dest, catalog: CATALOG });
    const manifest = JSON.parse(readFileSync(join(dest, "edition-manifest.json"), "utf8"));
    assert.ok(result.fileCount > 0);
    assert.ok(
      manifest.files.some(
        (file: { path: string }) => file.path === "_next/static/chunks/app/[paper]/page-0a1b.js",
      ),
    );
    assert.ok(
      !manifest.files.some((file: { path: string }) => file.path.endsWith(".pdf")),
      "the PDF stays excluded",
    );
  });

  it("refuses when there is no web build to export", () => {
    const out = fixture({ "papers/index.html": "no root page" });
    const dest = mkdtempSync(join(tmpdir(), "app-edition-dest-"));
    assert.throws(
      () => exportEdition({ repo: dirname(out), outDir: out, dest, catalog: CATALOG }),
      (error: unknown) => error instanceof AppExportError && error.code === "no-web-build",
    );
  });

  it("refuses a path the bundling phase would misread, before hashing anything", () => {
    const out = fixture({ "index.html": "root", "a/$(HOME)/b.html": "x" });
    const dest = mkdtempSync(join(tmpdir(), "app-edition-dest-"));
    assert.throws(
      () => exportEdition({ repo: dirname(out), outDir: out, dest, catalog: CATALOG }),
      (error: unknown) => error instanceof AppExportError && error.code === "unsafe-edition-path",
    );
  });
});

describe("releaseBinding", () => {
  const released = "d5ff5c76e6388b8b76b5675c3f458987c5c8e5b0";
  // The fields of a real record: artifacts/releases/<commit>-20260924T182708Z-33e8c77b.json.
  const record = {
    schema: RELEASE_RECORD_SCHEMA,
    toolRunId: "20260924T182708Z-33e8c77b",
    commit: released,
    profile: "scaffold",
    candidateUrl: "https://annus-mirabilis-hmudec8mr-dicklesworthstones-projects.vercel.app",
  };
  const builtFrom = (head: string | null) =>
    siteBinding({
      head,
      clean: true,
      headCommittedAt: "2026-09-24T18:20:00Z",
      outBuiltAt: new Date("2026-09-24T18:25:00Z"),
    });
  const refusal = (code: string, pattern: RegExp) => (error: unknown) =>
    error instanceof AppExportError && error.code === code && pattern.test(error.message);

  it("binds a build of the release's own commit, naming the release", () => {
    assert.deepEqual(releaseBinding(record, builtFrom(released)), {
      releaseId: "20260924T182708Z-33e8c77b",
      commit: released,
      profile: "scaffold",
    });
  });

  it("refuses a build of another commit, naming both", () => {
    assert.throws(
      () => releaseBinding(record, builtFrom("c1e80b4b0000000000000000000000000000000a")),
      refusal(
        "release-commit-mismatch",
        /deployed d5ff5c76e638, and out\/ was built from c1e80b4b0000/,
      ),
    );
  });

  it("refuses a build no commit can be read for, and says why", () => {
    assert.throws(
      () => releaseBinding(record, builtFrom(null)),
      refusal("release-unbound", /not inside a git worktree/),
    );
  });

  it("reads a record from disk, and refuses a file that is missing or not JSON, naming it", () => {
    const dir = mkdtempSync(join(tmpdir(), "app-release-record-"));
    writeFileSync(join(dir, "good.json"), JSON.stringify(record));
    assert.deepEqual(readReleaseRecord(join(dir, "good.json")), record);
    writeFileSync(join(dir, "torn.json"), '{"schema": "annus-mirabilis-rel');
    for (const name of ["torn.json", "absent.json"]) {
      assert.throws(
        () => readReleaseRecord(join(dir, name)),
        refusal("release-record-unreadable", new RegExp(`${name} could not be read as JSON`)),
        name,
      );
    }
  });

  it("refuses anything that is not a release record, naming each bad field", () => {
    for (const [bad, field] of [
      [{ ...record, schema: "annus-mirabilis-release-record.v2" }, /schema is/],
      [{ ...record, commit: "d5ff5c76" }, /commit is "d5ff5c76"/],
      [{ ...record, toolRunId: "latest" }, /toolRunId is "latest"/],
      [{ ...record, profile: "production" }, /profile is "production"/],
      [null, /schema is undefined/],
    ] as const) {
      assert.throws(
        () => releaseBinding(bad, builtFrom(released)),
        refusal("release-record-invalid", field),
      );
    }
  });
});

describe("siteBinding", () => {
  const built = new Date("2026-09-24T01:40:28Z");
  const committed = "2026-09-23T21:31:52-04:00";

  it("names the commit for a clean worktree built after its HEAD", () => {
    const binding = siteBinding({
      head: "b9af6ebe",
      clean: true,
      headCommittedAt: committed,
      outBuiltAt: built,
    });
    assert.equal(binding.commit, "b9af6ebe");
    assert.equal(binding.binding, "clean-worktree-head");
  });

  it("stays unbound for a dirty tree, a build older than HEAD, or no git at all, and says which", () => {
    const dirty = siteBinding({
      head: "b9af6ebe",
      clean: false,
      headCommittedAt: committed,
      outBuiltAt: built,
    });
    assert.match(dirty.reason, /uncommitted/);
    const early = new Date("2026-09-23T20:00:00Z");
    const stale = siteBinding({
      head: "b9af6ebe",
      clean: true,
      headCommittedAt: committed,
      outBuiltAt: early,
    });
    assert.match(stale.reason, /older than/);
    const none = siteBinding({ head: null, clean: null, headCommittedAt: null, outBuiltAt: built });
    assert.match(none.reason, /not inside a git worktree/);
    for (const clean of [false, null]) {
      assert.equal(
        siteBinding({ head: "x", clean, headCommittedAt: committed, outBuiltAt: built }).commit,
        null,
      );
    }
  });
});

describe("native search in the app export", () => {
  function searchFiles(): Record<string, string> {
    const packaged = packageSearchIndex(
      [
        {
          id: "native-search-fixture",
          type: "paper",
          paper: "light-quanta",
          section: "",
          lang: "en",
          title: "Light quanta",
          text: "Quantum energy",
          terms: [],
          route: "/papers/",
          anchor: "",
          face: "reading",
          scopeLabel: "Authored explanatory preview",
        },
      ],
      [],
      LIVE,
      "preview",
    );
    return {
      [NATIVE_SEARCH_SCRIPT_FILE]: "globalThis.fixtureNativeSearch = true;",
      [NATIVE_SEARCH_MANIFEST_PATH]: packaged.manifestText,
      ...Object.fromEntries(
        packaged.files.map((file) => [file.descriptor.path.slice(1), file.text]),
      ),
    };
  }

  it("pins the query script and shared index in the existing copy and checksum lists", () => {
    const search = searchFiles();
    const out = fixture({ ...SITE, ...search });
    const dest = mkdtempSync(join(tmpdir(), "app-native-search-dest-"));
    exportEdition({ repo: dirname(out), outDir: out, dest, catalog: CATALOG });
    const manifest = JSON.parse(readFileSync(join(dest, "edition-manifest.json"), "utf8"));
    assert.deepEqual(manifest.nativeSearch, {
      schemaVersion: "annus-mirabilis-native-search.v1",
      queryScript: {
        file: NATIVE_SEARCH_SCRIPT_FILE,
        sha256: createHash("sha256")
          .update(search[NATIVE_SEARCH_SCRIPT_FILE] ?? "")
          .digest("hex"),
        bytes: Buffer.byteLength(search[NATIVE_SEARCH_SCRIPT_FILE] ?? ""),
      },
      manifestPath: NATIVE_SEARCH_MANIFEST_PATH,
      buildDigest: LIVE,
      totalDocuments: 1,
    });
    const listed = readFileSync(join(dest, "edition-files.txt"), "utf8").trim().split("\n");
    const outputs = readFileSync(join(dest, "edition-outputs.xcfilelist"), "utf8");
    for (const path of Object.keys(search)) {
      assert.ok(listed.includes(path), path);
      assert.ok(outputs.includes("/Edition/" + path), path);
      assert.ok(
        manifest.files.some((file: { path: string }) => file.path === path),
        path,
      );
    }
  });

  it("leaves an explicit unavailable state in an older export with no search assets", () => {
    const out = fixture(SITE);
    const dest = mkdtempSync(join(tmpdir(), "app-native-search-absent-"));
    exportEdition({ repo: dirname(out), outDir: out, dest, catalog: CATALOG });
    const manifest = JSON.parse(readFileSync(join(dest, "edition-manifest.json"), "utf8"));
    assert.equal(manifest.nativeSearch, null);
  });

  it("refuses a partial search bundle or shard that disagrees with its own manifest", () => {
    for (const partial of ["script", "index", "shard"]) {
      const search = searchFiles();
      if (partial === "script") delete search[NATIVE_SEARCH_SCRIPT_FILE];
      if (partial === "index") delete search[NATIVE_SEARCH_MANIFEST_PATH];
      if (partial === "shard") {
        const shard = Object.keys(search).find((path) => path.startsWith("search/s-"));
        assert.ok(shard);
        search[shard] += " ";
      }
      const out = fixture({ ...SITE, ...search });
      const dest = mkdtempSync(join(tmpdir(), "app-native-search-partial-"));
      assert.throws(
        () => exportEdition({ repo: dirname(out), outDir: out, dest, catalog: CATALOG }),
        (error: unknown) =>
          error instanceof AppExportError && error.code === "native-search-invalid",
        partial,
      );
      assert.equal(existsSync(join(dest, "edition-manifest.json")), false);
    }
  });
});

describe("source downloads in the app export", () => {
  function sourceFixture(includeReceiptPage = true) {
    const root = mkdtempSync(join(tmpdir(), "app-facsimile-repo-"));
    const out = fixture({
      ...SITE,
      ...(includeReceiptPage ? { "sources/mass-energy/index.html": "Source receipt" } : {}),
    });
    const repo = join(dirname(fileURLToPath(import.meta.url)), "../..");
    for (const path of [
      "docs/provenance/ap-18-639.md",
      "scripts/sources/facsimile-sources/ap-18-639.yaml",
    ]) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      copyFileSync(join(repo, path), join(root, path));
    }
    const pdf = join(out, "papers/pdfs/ap-18-639.pdf");
    mkdirSync(dirname(pdf), { recursive: true });
    copyFileSync(join(repo, "public/papers/pdfs/ap-18-639.pdf"), pdf);
    const dest = mkdtempSync(join(tmpdir(), "app-facsimile-export-"));
    return { root, out, pdf, dest };
  }

  it("carries checked download pins while leaving PDF bytes out of the bundle and copy list", () => {
    const { root, out, pdf, dest } = sourceFixture();
    exportEdition({ repo: root, outDir: out, dest, catalog: CATALOG });
    const manifest = JSON.parse(readFileSync(join(dest, "edition-manifest.json"), "utf8"));
    const data = readFileSync(pdf);
    assert.deepEqual(
      manifest.sourceAssets.map((entry: { key: string }) => entry.key),
      ["ap-18-639"],
    );
    const asset = manifest.sourceAssets[0];
    assert.equal(asset.path, "/papers/pdfs/ap-18-639.pdf");
    assert.equal(asset.bytes, data.length);
    assert.equal(asset.sha256, createHash("sha256").update(data).digest("hex"));
    assert.equal(asset.receiptHref, "/sources/mass-energy/");
    assert.equal(asset.redistributable, true);
    assert.ok(!manifest.files.some((entry: { path: string }) => entry.path.endsWith(".pdf")));
    assert.ok(!readFileSync(join(dest, "edition-files.txt"), "utf8").includes("papers/pdfs/"));
  });

  it("refuses an exported PDF that changed from its receipt before writing a manifest", () => {
    // facsimile-source-invalid: wrap the failed source pin (export-edition.ts:882).
    const { root, out, pdf, dest } = sourceFixture();
    writeFileSync(pdf, "%PDF-1.7\nchanged file\n");
    assert.throws(
      () => exportEdition({ repo: root, outDir: out, dest, catalog: CATALOG }),
      (error: unknown) =>
        error instanceof AppExportError && error.code === "facsimile-source-invalid",
    );
    assert.equal(existsSync(join(dest, "edition-manifest.json")), false);
  });

  it("refuses a download list whose source receipt cannot be opened in the edition", () => {
    // facsimile-source-invalid: require the receipt route in this edition (export-edition.ts:890).
    const { root, out, dest } = sourceFixture(false);
    assert.throws(
      () => exportEdition({ repo: root, outDir: out, dest, catalog: CATALOG }),
      (error: unknown) =>
        error instanceof AppExportError &&
        error.code === "facsimile-source-invalid" &&
        error.message.includes("receipt is absent"),
    );
  });
});
