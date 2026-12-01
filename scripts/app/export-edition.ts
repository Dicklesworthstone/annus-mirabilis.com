/**
 * Export the iPhone app's edition from the web build (App plan §5).
 *
 * Reads the static export in `out/` and never builds it: builds belong to the
 * orchestrator, and the app ships the same bytes the website serves. Writes to
 * the gitignored `generated/app-edition/`:
 *
 * - `payloads/<editionDigest>/`: a complete snapshot of the files Xcode will bundle;
 * - `edition-manifest.json`: every shipped file with path, SHA-256, size and
 *   content type, the declared exclusions with their reasons, the size budget,
 *   and what the export can and cannot say about which commit built `out/`;
 * - `edition.sha256`: the same digests in `shasum -c` form, relative to the snapshot,
 *   which the Xcode bundling phase checks twice (snapshot still matches, bundle
 *   matches);
 * - `edition-files.txt`: the list `rsync --files-from` copies;
 * - `bridge-user-script.js`: the native bridge's document-start script, whose
 *   SHA-256 the manifest records; the app injects it only when the digest matches;
 * - `test-console.js`: the test console (src/platform/app-bridge/testConsole.ts),
 *   pinned the same way, which only a DEBUG build injects and only in a UI test;
 * - `edition-inputs.xcfilelist` and `edition-outputs.xcfilelist`: the bundling
 *   phase's declared inputs and outputs, so user-script sandboxing stays on.
 *
 * Usage: `bun scripts/app/export-edition.ts [--out <dir>] [--dest <dir>] [--release <record.json>]`,
 * where the record is one scripts/verified-production-deploy.ts wrote (artifacts/releases/).
 */

import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readerDataManifest } from "../../src/platform/app-bridge/readerData.ts";
import { SITE_ORIGIN } from "../../src/platform/app-bridge/schemas.ts";
import {
  SETTINGS_SNAPSHOT_PLACEHOLDER,
  SETTINGS_SNAPSHOT_TEMPLATE,
  SITE_TYPE_SIZES,
} from "../../src/platform/app-bridge/settingsSnapshot.ts";
import { TEST_CONSOLE_USER_SCRIPT_SOURCE } from "../../src/platform/app-bridge/testConsole.ts";
import { BRIDGE_USER_SCRIPT_SOURCE } from "../../src/platform/app-bridge/userScripts.ts";
import { TestLogger } from "../../src/testing/log/logger.ts";
import { RUN_IDENTITY_PATTERN } from "../../src/testing/log/schema.ts";
import {
  buildNativeCatalog,
  NATIVE_CATALOG_FILE,
  type NativeCatalog,
  nativeCatalogRoutes,
} from "./native-catalog.ts";
import { buildNativeFacsimiles } from "./native-facsimiles.ts";
import { inspectNativeSearch } from "./native-search.ts";
import { editionPageFor, pageAssetReferences, sitemapRoutes } from "./site-routes.ts";

export const EDITION_SCHEMA_VERSION = "annus-mirabilis-app-edition.v1";

/** The bridge user script, written beside the manifest and bundled beside it, never inside Edition/. */
export const BRIDGE_SCRIPT_FILE = "bridge-user-script.js";
export const SETTINGS_SNAPSHOT_FILE = "settings-snapshot.js";
export const TEST_CONSOLE_FILE = "test-console.js";

export type AppExportErrorCode =
  | "no-web-build"
  | "unsafe-edition-path"
  | "source-changed"
  | "edition-over-budget"
  | "catalog-route-missing"
  | "no-route-list"
  | "route-needs-server"
  | "referenced-file-missing"
  | "pdf-viewer-referenced"
  | "release-record-unreadable"
  | "release-record-invalid"
  | "release-unbound"
  | "release-commit-mismatch"
  // am-rc1001-bridge-plan-pcjk.41: the edition shipped the 154-byte placeholder WASM.
  | "edition-wasm-unpinned"
  | "native-search-invalid"
  | "facsimile-source-invalid";

/** A refusal of the export, with a code a caller or a test can branch on. */
export class AppExportError extends Error {
  readonly code: AppExportErrorCode;

  constructor(code: AppExportErrorCode, message: string) {
    super(message);
    this.name = "AppExportError";
    this.code = code;
  }
}

/**
 * App plan §5.3 proposed 80 MB, provisional, "adjusted only with a recorded
 * measurement". Measured 2026-09-23 on the export of 2026-09-22: 87,384,748
 * bytes in 842 files after the exclusions below, of which the offline chapters
 * are 11.2 MB. The plan also lists those chapters as an exclusion, but 334 of
 * the 358 pages link to /offline/, so dropping them would put a dead link on
 * nearly every page until the bridge can hide that action. They ship, and the
 * budget is 100 MB until a measurement moves it again.
 */
export const EDITION_BUDGET_BYTES = 100_000_000;

/** One fixed table, so the scheme handler never guesses a type (App plan §6.2). */
export const CONTENT_TYPES: Readonly<Record<string, string>> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  xml: "application/xml",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  ico: "image/x-icon",
  wasm: "application/wasm",
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
  otf: "font/otf",
  pdf: "application/pdf",
  webmanifest: "application/manifest+json",
  map: "application/json",
};

export const OCTET_STREAM = "application/octet-stream";

export function contentTypeFor(path: string): string {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  if (dot <= 0) {
    return OCTET_STREAM;
  }
  return CONTENT_TYPES[base.slice(dot + 1).toLowerCase()] ?? OCTET_STREAM;
}

const DIGEST_DIRECTORY = /^edition\/([0-9a-f]{64})\//;
const DIGEST_REFERENCE = /edition\/([0-9a-f]{64})/g;
const SCANNED_FOR_REFERENCES = /\.(html|js|mjs|json|css|txt|md)$/;

export type ExclusionRule = {
  readonly id: string;
  readonly reason: string;
  readonly matches: (path: string, context: PlanContext) => boolean;
};

export type PlanContext = {
  readonly paths: ReadonlySet<string>;
  readonly referencedDigests: ReadonlySet<string>;
  /**
   * The pinned FrankenSim bundle as it appears inside the edition, e.g.
   * `wasm/fs-annus-diffusion/80a1f8fda6f69003`, or undefined when no pinned manifest was read.
   * Undefined disables the `unpinned-wasm-bundle` rule rather than dropping every wasm file.
   */
  readonly pinnedWasmPrefix?: string | undefined;
};

/**
 * The declared exclusions (App plan §5.2). Each names what it drops and why;
 * everything else in `out/` ships, so a new kind of file is bundled by default
 * rather than dropped silently.
 */
export const EXCLUSION_RULES: readonly ExclusionRule[] = [
  {
    id: "facsimile-pdf",
    reason:
      "Facsimile PDFs are never bundled; the app downloads a pinned facsimile only when the reader asks (App plan §5.3, §8.8).",
    matches: (path) => path.startsWith("papers/pdfs/") && path.endsWith(".pdf"),
  },
  {
    id: "unused-pdf-viewer",
    reason:
      "pdfjs/ holds the PDF.js worker and its wasm, which open a facsimile PDF, and the app bundles no facsimile PDF. Measured on the build of 2026-09-24 (c1e80b4b): no shipped file named pdf.worker or /pdfjs/, and the directory was 15 files, 2,811,558 bytes. The export refuses if a shipped file ever names either (pdf-viewer-referenced).",
    matches: (path) => path.startsWith("pdfjs/"),
  },
  {
    id: "flight-payload",
    reason:
      "React flight payloads serve next/link client navigation, which one component uses (the facsimile face). When a payload is missing, Next loads the document instead, and the edition links with plain anchors everywhere else.",
    matches: (path, context) => {
      if (!(path === "index.txt" || path.endsWith("/index.txt"))) {
        return false;
      }
      return context.paths.has(`${path.slice(0, -"index.txt".length)}index.html`);
    },
  },
  {
    id: "unreferenced-edition-digest",
    reason:
      "public/edition/ keeps one content-addressed directory per content build. A page can reach only a digest it names, so digests no shipped page names are leftovers from earlier builds.",
    matches: (path, context) => {
      const match = DIGEST_DIRECTORY.exec(path);
      return match !== null && !context.referencedDigests.has(match[1] ?? "");
    },
  },
  {
    /**
     * A SIBLING OF THE PINNED WASM BUNDLE IS A LEFTOVER, by the same reasoning the rule above gives
     * for an unreferenced edition digest: `public/wasm/manifest.json` names ONE bundle, a page can
     * reach only the bundle the manifest names, so files under any other digest are from an earlier
     * build (am-rc1001-bridge-plan-pcjk.41, am-tny4).
     *
     * Measured 2026-10-10: `out/wasm/fs-annus-diffusion/` holds two directories --
     * `80a1f8fda6f69003`, the pinned 92,751-byte module, and `105d7ffc15414de5`, the 154-byte
     * hand-built placeholder whose digest survives as the bm01 HOST reference identity in
     * src/workers/host/hostWorker.ts. Nothing can load the second: the loader reads the manifest.
     * The export refused the whole edition over those three files with `edition-wasm-unpinned`,
     * which was the right verdict on the wrong subject -- they are not an unpinned MODULE being
     * shipped as the pinned one, they are a directory nobody can reach.
     *
     * SCOPED TO SIBLINGS OF THE PINNED BUNDLE, never to "every .wasm". The edition also ships four
     * pdf.js modules that are in no pinned manifest, and `assertFrankensimWasmPinned` already
     * records why a check over every wasm file would refuse all four. This matches only paths under
     * the pinned bundle's own parent directory, and only those outside the pinned bundle itself, so
     * the pinned module is always kept and the refusal above still fires if it is wrong.
     */
    id: "unpinned-wasm-bundle",
    reason:
      "public/wasm/manifest.json names one FrankenSim bundle, and the loader reads that manifest, so files under another digest in the same bundle directory cannot be reached by any page (App plan; am-rc1001-bridge-plan-pcjk.41).",
    matches: (path, context) => {
      const pinned = context.pinnedWasmPrefix;
      if (pinned === undefined || pinned === "") return false;
      const parent = pinned.slice(0, pinned.lastIndexOf("/") + 1);
      if (parent === "" || !path.startsWith(parent)) return false;
      return !path.startsWith(`${pinned}/`);
    },
  },
  {
    id: "crawler-file",
    reason:
      "robots.txt and sitemap.xml are read by search crawlers, never by the app (App plan §5.2).",
    matches: (path) => path === "robots.txt" || path === "sitemap.xml",
  },
  {
    id: "share-card-image",
    reason:
      "Share-card images (opengraph-image, and share/*.png since the cards moved there) are fetched by other sites when a link is shared. Pages name them only in og:image and twitter:image metadata, as absolute https URLs, so no page in the app displays them (App plan §5.2).",
    matches: (path) =>
      /(^|\/)(opengraph-image|twitter-image)(\.[a-z]+)?$/.test(path) ||
      /^share\/[a-z0-9-]+\.png$/.test(path),
  },
  {
    id: "finder-metadata",
    reason: "macOS Finder metadata, not part of the edition.",
    matches: (path) => path === ".DS_Store" || path.endsWith("/.DS_Store"),
  },
];

/** What a file that uses the PDF viewer names: its worker, or anything under its directory. */
export const PDF_VIEWER_REFERENCE = /pdf\.worker|\/pdfjs\//;

/**
 * Shipped text files that name the PDF viewer the unused-pdf-viewer rule leaves out. Any one
 * means the viewer is a real dependency after all, and the rule would hide it, so the export
 * refuses instead of shipping a page that asks for a file the app does not have.
 */
export function pdfViewerReferences(
  included: readonly string[],
  readText: (path: string) => string,
): string[] {
  return included.filter(
    (path) => SCANNED_FOR_REFERENCES.test(path) && PDF_VIEWER_REFERENCE.test(readText(path)),
  );
}

/**
 * Digests named by any file outside a digest directory, then closed over
 * digests named from inside a kept digest directory.
 */
export function referencedDigests(
  paths: readonly string[],
  readText: (path: string) => string,
): Set<string> {
  const kept = new Set<string>();
  const scan = (path: string) => {
    for (const match of readText(path).matchAll(DIGEST_REFERENCE)) {
      const digest = match[1];
      if (digest !== undefined) {
        kept.add(digest);
      }
    }
  };
  for (const path of paths) {
    if (SCANNED_FOR_REFERENCES.test(path) && !DIGEST_DIRECTORY.test(path)) {
      scan(path);
    }
  }
  const scanned = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const digest of [...kept]) {
      if (scanned.has(digest)) {
        continue;
      }
      scanned.add(digest);
      const before = kept.size;
      for (const path of paths) {
        if (path.startsWith(`edition/${digest}/`) && SCANNED_FOR_REFERENCES.test(path)) {
          scan(path);
        }
      }
      if (kept.size > before) {
        grew = true;
      }
    }
  }
  return kept;
}

export type EditionPlan = {
  readonly included: readonly string[];
  readonly excluded: ReadonlyMap<string, readonly string[]>;
};

export function planEdition(
  paths: readonly string[],
  digests: ReadonlySet<string>,
  pinnedWasmPrefix?: string | undefined,
): EditionPlan {
  const context: PlanContext = {
    paths: new Set(paths),
    referencedDigests: digests,
    pinnedWasmPrefix,
  };
  const included: string[] = [];
  const excluded = new Map<string, string[]>();
  for (const path of [...paths].sort()) {
    const rule = EXCLUSION_RULES.find((candidate) => candidate.matches(path, context));
    if (rule === undefined) {
      included.push(path);
    } else {
      const list = excluded.get(rule.id) ?? [];
      list.push(path);
      excluded.set(rule.id, list);
    }
  }
  return { included, excluded };
}

/** The `count` largest files, biggest first, as "path (N bytes)", for an over-budget refusal. */
export function largestFiles(
  files: readonly { path: string; size: number }[],
  count: number,
): string {
  return [...files]
    .sort((a, b) => b.size - a.size || (a.path < b.path ? -1 : 1))
    .slice(0, count)
    .map((file) => `${file.path} (${file.size} bytes)`)
    .join(", ");
}

export type SiteBinding = {
  readonly commit: string | null;
  readonly binding: "unbound" | "clean-worktree-head";
  readonly reason: string;
};

/**
 * Name the commit that built out/ only when that is the one reading left: the
 * build sits in a clean git worktree and is newer than its HEAD commit. The
 * main checkout is never clean in a shared tree, so an edition exported from
 * it stays unbound, and says why.
 */
export function siteBinding(input: {
  readonly head: string | null;
  readonly clean: boolean | null;
  readonly headCommittedAt: string | null;
  readonly outBuiltAt: Date;
}): SiteBinding {
  const unbound = (reason: string): SiteBinding => ({ commit: null, binding: "unbound", reason });
  if (input.head === null || input.headCommittedAt === null) {
    return unbound("out/ is not inside a git worktree, so no commit can be read for it.");
  }
  if (input.clean !== true) {
    return unbound(
      "The worktree holding out/ has uncommitted changes, so out/ may contain work that no commit records.",
    );
  }
  if (input.outBuiltAt.getTime() < new Date(input.headCommittedAt).getTime()) {
    return unbound(
      "out/ is older than its worktree's HEAD commit, so it was built from an earlier commit.",
    );
  }
  return {
    commit: input.head,
    binding: "clean-worktree-head",
    reason:
      "out/ sits in a clean worktree and was built after that worktree's HEAD commit. Inferred from the tree, not from a release record; the verified app release still checks the release record (App plan §14.3).",
  };
}

/** The record scripts/verified-production-deploy.ts writes for each web release. */
export const RELEASE_RECORD_SCHEMA = "annus-mirabilis-release-record.v1";

export type ReleaseBinding = {
  /** The release record's toolRunId, which names the web release. */
  readonly releaseId: string;
  readonly commit: string;
  readonly profile: "scaffold" | "preview" | "launch";
};

/** A release record read from disk, or a refusal naming the file when it is not readable JSON. */
export function readReleaseRecord(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new AppExportError(
      "release-record-unreadable",
      `${path} could not be read as JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * Bind the edition to the web release it is exported for (bead am-app-edition-export-kwpu,
 * requirement 2 and criterion 3). The release record names the commit that release deployed, and
 * out/ must be shown to be that commit's build: a site binding that names no commit cannot show
 * it, and one that names another commit is another release's build. Either refuses, rather than
 * an edition that claims a release it may not match.
 */
export function releaseBinding(record: unknown, site: SiteBinding): ReleaseBinding {
  const fields = (typeof record === "object" && record !== null ? record : {}) as Record<
    string,
    unknown
  >;
  const { schema, toolRunId, commit, profile } = fields;
  const problems = [
    schema === RELEASE_RECORD_SCHEMA ? null : `schema is ${JSON.stringify(schema)}`,
    typeof toolRunId === "string" && /^\d{8}T\d{6}Z-[0-9a-f]{8}$/.test(toolRunId)
      ? null
      : `toolRunId is ${JSON.stringify(toolRunId)}`,
    typeof commit === "string" && /^[0-9a-f]{40}$/.test(commit)
      ? null
      : `commit is ${JSON.stringify(commit)}`,
    profile === "scaffold" || profile === "preview" || profile === "launch"
      ? null
      : `profile is ${JSON.stringify(profile)}`,
  ].filter((problem) => problem !== null);
  if (problems.length > 0) {
    throw new AppExportError(
      "release-record-invalid",
      `Not a ${RELEASE_RECORD_SCHEMA} record: ${problems.join("; ")}.`,
    );
  }
  const id = toolRunId as string;
  const released = commit as string;
  if (site.commit === null) {
    throw new AppExportError(
      "release-unbound",
      `Release ${id} deployed ${released.slice(0, 12)}, and no commit can be read for out/: ${site.reason} Export from that commit's build in a clean worktree.`,
    );
  }
  if (site.commit !== released) {
    throw new AppExportError(
      "release-commit-mismatch",
      `Release ${id} deployed ${released.slice(0, 12)}, and out/ was built from ${site.commit.slice(0, 12)}, so this edition would not be that release.`,
    );
  }
  return { releaseId: id, commit: released, profile: profile as ReleaseBinding["profile"] };
}

/**
 * THE EDITION'S FRANKENSIM WASM MUST BE THE PINNED MODULE (am-rc1001-bridge-plan-pcjk.41).
 *
 * Measured 2026-10-09: the only exported edition carries
 * `wasm/fs-annus-diffusion/105d7ffc15414de5/fs_annus_diffusion_bg.wasm` at 154 bytes -- the
 * hand-built placeholder -- while `public/wasm/manifest.json` pins `80a1f8fda6f69003` at 92,751
 * bytes. So BM-01 in the app could not earn the FrankenSim label whatever else were fixed, and the
 * export never looked. AGENTS.md: "Numbers come from the edition's runtime", and a loaded WASM file
 * does not earn the label.
 *
 * SCOPED TO THE PINNED BUNDLE, not to every `.wasm`. The edition also ships four pdf.js modules
 * (jbig2, openjpeg, qcms_bg, quickjs-eval, 104,852 to 469,105 bytes), which are not FrankenSim's
 * and are in no pinned manifest; a check over "every wasm file" would refuse all four. The subject
 * is the files under the manifest's own `bundleDir`, matched by basename within it.
 *
 * A FILE THE MANIFEST DOES NOT NAME IS ALSO A PROBLEM, not just a mismatched one. The placeholder
 * sits at a DIFFERENT digest path (`105d7ffc...` rather than `80a1f8fd...`), so a check that only
 * compared files it found at the pinned path would have passed this edition by never meeting the
 * placeholder at all -- which is the shape of gate this repository keeps finding.
 */
export type PinnedWasmFile = Readonly<{ sha256: string; size: number }>;

export type WasmMismatch = Readonly<{
  path: string;
  reason: "not-in-pinned-manifest" | "digest-mismatch" | "size-mismatch" | "pinned-file-missing";
  detail: string;
}>;

/** The bundle directory as it appears inside the edition, e.g. `wasm/fs-annus-diffusion/<digest>`. */
export function editionWasmPrefix(bundleDir: string): string {
  const marker = "public/";
  const relative = bundleDir.startsWith(marker) ? bundleDir.slice(marker.length) : bundleDir;
  return relative.replace(/\/+$/, "");
}

/**
 * Every way the edition's FrankenSim WASM can fail to be the pinned module.
 *
 * `pinned` is keyed by basename, as `public/wasm/manifest.json` keys its `files`. Returns an empty
 * list only when every pinned file is present at the pinned path with the pinned digest and size,
 * and the edition carries no other file under any `wasm/fs-annus-diffusion/` path.
 */
export function frankensimWasmMismatches(
  files: readonly EditionFile[],
  bundleDir: string,
  pinned: ReadonlyMap<string, PinnedWasmFile>,
): readonly WasmMismatch[] {
  const prefix = editionWasmPrefix(bundleDir);
  const family = prefix.replace(/\/[^/]+$/, ""); // wasm/fs-annus-diffusion
  const out: WasmMismatch[] = [];
  const seen = new Set<string>();

  for (const file of files) {
    if (!file.path.startsWith(`${family}/`)) continue;
    const basename = file.path.slice(file.path.lastIndexOf("/") + 1);
    if (!file.path.startsWith(`${prefix}/`)) {
      out.push({
        path: file.path,
        reason: "not-in-pinned-manifest",
        detail: `The pinned bundle is ${prefix}; this file is under another digest path, so it is not the pinned module.`,
      });
      continue;
    }
    const expected = pinned.get(basename);
    if (expected === undefined) {
      out.push({
        path: file.path,
        reason: "not-in-pinned-manifest",
        detail: `public/wasm/manifest.json names no file ${basename}.`,
      });
      continue;
    }
    seen.add(basename);
    if (file.sha256 !== expected.sha256) {
      out.push({
        path: file.path,
        reason: "digest-mismatch",
        detail: `pinned sha256 ${expected.sha256.slice(0, 16)}, edition ${file.sha256.slice(0, 16)}.`,
      });
    } else if (file.size !== expected.size) {
      // Only when the digest agrees, since a different digest already explains a different size.
      out.push({
        path: file.path,
        reason: "size-mismatch",
        detail: `pinned ${expected.size} bytes, edition ${file.size}.`,
      });
    }
  }

  for (const [basename, expected] of pinned) {
    if (seen.has(basename)) continue;
    out.push({
      path: `${prefix}/${basename}`,
      reason: "pinned-file-missing",
      detail: `The pinned manifest names it at ${expected.size} bytes and the edition carries no such file.`,
    });
  }
  return out;
}

/** Refuses with one typed code naming every mismatch, so a reader sees all of them at once. */
export function assertFrankensimWasmPinned(
  files: readonly EditionFile[],
  bundleDir: string,
  pinned: ReadonlyMap<string, PinnedWasmFile>,
): void {
  const mismatches = frankensimWasmMismatches(files, bundleDir, pinned);
  if (mismatches.length === 0) return;
  throw new AppExportError(
    "edition-wasm-unpinned",
    `The edition's FrankenSim WASM is not the pinned module (${mismatches.length} problem(s)): ${mismatches
      .map((m) => `${m.path} [${m.reason}] ${m.detail}`)
      .join(" ")} Re-export from a build whose public/wasm matches public/wasm/manifest.json.`,
  );
}

/** Characters Xcode's file lists or `shasum -c` would misread. */
export function unsafePathReason(path: string): string | null {
  if (path.includes("$")) {
    return "contains '$', which Xcode expands as a build setting in a file list";
  }
  if (/[\n\r\\]/.test(path)) {
    return "contains a newline or backslash, which shasum -c escapes";
  }
  return null;
}

export type EditionFile = {
  readonly path: string;
  readonly sha256: string;
  readonly size: number;
  readonly contentType: string;
};

/** Every directory the bundled edition needs, parents before children. */
export function editionDirectories(files: readonly { readonly path: string }[]): string[] {
  const directories = new Set<string>();
  for (const file of files) {
    const parts = file.path.split("/").slice(0, -1);
    for (let depth = 1; depth <= parts.length; depth++) {
      directories.add(parts.slice(0, depth).join("/"));
    }
  }
  return [...directories].sort();
}

/** Digest over the sorted file table, so identical bytes give an identical edition id. */
export function editionDigest(files: readonly EditionFile[]): string {
  const hash = createHash("sha256");
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    hash.update(`${file.path}\0${file.sha256}\0${file.size}\n`);
  }
  return hash.digest("hex");
}

/** Capture the checked web bytes without making the Xcode build depend on the web worktree. */
function snapshotEdition(
  outDir: string,
  dest: string,
  digest: string,
  files: readonly EditionFile[],
): string {
  const snapshot = resolve(dest, "payloads", digest);
  for (const file of files) {
    const target = join(snapshot, file.path);
    if (
      existsSync(target) &&
      createHash("sha256").update(readFileSync(target)).digest("hex") === file.sha256
    ) {
      continue;
    }
    const bytes = readFileSync(join(outDir, file.path));
    if (createHash("sha256").update(bytes).digest("hex") !== file.sha256) {
      throw new AppExportError(
        "source-changed",
        `The web build changed while exporting ${file.path}. Export the finished build again.`,
      );
    }
    mkdirSync(dirname(target), { recursive: true });
    // Only complete files become visible, also when repairing an interrupted export.
    const temporary = `${target}.${randomUUID()}.tmp`;
    writeFileSync(temporary, bytes, { flag: "wx" });
    renameSync(temporary, target);
  }
  return snapshot;
}

function walk(root: string): string[] {
  const out: string[] = [];
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile()) {
        out.push(relative(root, full).split("\\").join("/"));
      }
    }
  };
  visit(root);
  return out;
}

function git(repo: string, args: readonly string[]): string | null {
  try {
    return execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

function nextBuildId(outDir: string): string | null {
  const staticDir = join(outDir, "_next", "static");
  try {
    const ids = readdirSync(staticDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !["chunks", "css", "media"].includes(entry.name))
      .map((entry) => entry.name);
    return ids.length === 1 ? (ids[0] ?? null) : null;
  } catch {
    return null;
  }
}

/**
 * The edition needs no server and lacks nothing a page asks for (bead am-app-edition-export-kwpu,
 * requirements 3 and 4). Every route the build's own sitemap lists has its static page in the
 * edition; a route without one would need a server at request time. Every file an included page
 * asks for by src or href is in the build: one excluded by a named rule (a facsimile PDF) is a
 * declared omission, and one that is absent altogether is an omission nothing declares.
 */
export function checkRoutesAndReferences(
  outDir: string,
  paths: readonly string[],
  included: readonly string[],
): number {
  const sitemap = join(outDir, "sitemap.xml");
  let routes: string[] = [];
  try {
    routes = sitemapRoutes(readFileSync(sitemap, "utf8"), SITE_ORIGIN);
  } catch {
    routes = [];
  }
  if (routes.length === 0) {
    throw new AppExportError(
      "no-route-list",
      `${sitemap} is missing or lists no route of ${SITE_ORIGIN}, so the export cannot tell whether every route has a page.`,
    );
  }
  const carried = new Set(included);
  const needServer = routes.filter((route) => !carried.has(editionPageFor(route)));
  if (needServer.length > 0) {
    throw new AppExportError(
      "route-needs-server",
      `${needServer.length} of ${routes.length} route(s) the site lists have no static page in this build, so the app would need a server for them: ${needServer.slice(0, 10).join(", ")}`,
    );
  }
  const inBuild = new Set(paths);
  const absent: string[] = [];
  for (const page of included.filter((path) => path.endsWith(".html"))) {
    for (const file of pageAssetReferences(readFileSync(join(outDir, page), "utf8"))) {
      if (!inBuild.has(file)) absent.push(`${file} (asked for by ${page})`);
    }
  }
  if (absent.length > 0) {
    throw new AppExportError(
      "referenced-file-missing",
      `${absent.length} file(s) a page asks for are not in the build, and no exclusion rule names them: ${absent.slice(0, 10).join("; ")}`,
    );
  }
  return routes.length;
}

export type ExportResult = {
  readonly manifestPath: string;
  /** Routes the build's sitemap lists, each of which has its page in the edition. */
  readonly routeCount: number;
  readonly fileCount: number;
  readonly totalBytes: number;
  readonly excludedCount: number;
  /** What each exclusion rule dropped, as the manifest records it. */
  readonly exclusions: readonly {
    readonly rule: string;
    readonly files: number;
    readonly bytes: number;
  }[];
  readonly editionDigest: string;
  readonly release: ReleaseBinding | null;
  readonly siteBinding: SiteBinding["binding"];
};

/** The export's JSONL suite (bead am-app-edition-export-kwpu, requirement 9). */
export const EXPORT_LOG_SUITE = "app-edition-export";

/**
 * The export's one log event: what shipped, or the refusal with its code. Counts and identities
 * only: the rules' reasons stay in the manifest, which is where a reader of the export looks.
 */
export function exportLogEvent(
  outcome: { readonly result: ExportResult } | { readonly error: unknown },
): Record<string, unknown> {
  const base = { testId: "export-edition", beadId: "am-app-edition-export-kwpu" };
  if ("result" in outcome) {
    const { result } = outcome;
    return {
      ...base,
      outcome: "passed",
      artifactDigest: result.editionDigest,
      message: `${result.fileCount} files, ${result.totalBytes} bytes, ${result.routeCount} routes, ${result.excludedCount} excluded`,
      extra: {
        routeCount: result.routeCount,
        fileCount: result.fileCount,
        totalBytes: result.totalBytes,
        excludedCount: result.excludedCount,
        exclusions: result.exclusions,
        release: result.release,
        siteBinding: result.siteBinding,
      },
    };
  }
  const { error } = outcome;
  return {
    ...base,
    outcome: "failed",
    resultStatus: error instanceof AppExportError ? error.code : "error",
    message: error instanceof Error ? error.message : String(error),
  };
}

export function exportEdition(options: {
  readonly repo: string;
  readonly outDir: string;
  readonly dest: string;
  readonly budgetBytes?: number;
  /** The native screens' data; built from the repository's records when not given. */
  readonly catalog?: NativeCatalog;
  /** A web release record to bind the edition to (releaseBinding); none leaves release null. */
  readonly release?: unknown;
}): ExportResult {
  const { repo, outDir, dest } = options;
  const budgetBytes = options.budgetBytes ?? EDITION_BUDGET_BYTES;
  const indexHtml = join(outDir, "index.html");
  try {
    statSync(indexHtml);
  } catch {
    throw new AppExportError(
      "no-web-build",
      `No web build at ${outDir}: ${indexHtml} is missing. The app edition is exported from a finished build.`,
    );
  }

  const destinationInBuild = relative(resolve(outDir), resolve(dest));
  if (
    destinationInBuild === "" ||
    (!destinationInBuild.startsWith("../") && destinationInBuild !== "..")
  ) {
    throw new AppExportError(
      "unsafe-edition-path",
      "The app edition destination must be outside the web build.",
    );
  }
  const paths = walk(outDir);
  const unsafe = paths
    .map((path) => [path, unsafePathReason(path)] as const)
    .filter(([, reason]) => reason !== null);
  if (unsafe.length > 0) {
    throw new AppExportError(
      "unsafe-edition-path",
      `Refusing ${unsafe.length} path(s) the bundling phase cannot carry: ${unsafe.map(([p, r]) => `${p} (${r})`).join("; ")}`,
    );
  }

  const digests = referencedDigests(paths, (path) => readFileSync(join(outDir, path), "utf8"));
  /**
   * The pinned bundle is read BEFORE planning, not only before the refusal below, because the
   * `unpinned-wasm-bundle` rule needs it: a sibling of the pinned bundle has to be dropped at plan
   * time or it reaches `assertFrankensimWasmPinned` and refuses the whole edition
   * (am-rc1001-bridge-plan-pcjk.41, am-tny4). Absent manifest -> undefined prefix -> the rule is
   * inert and every wasm file is kept, which is the safe direction.
   */
  const pinnedWasmManifestPath = join(repo, "public/wasm/manifest.json");
  const pinnedWasmBundleDir = existsSync(pinnedWasmManifestPath)
    ? ((JSON.parse(readFileSync(pinnedWasmManifestPath, "utf8")) as { bundleDir?: unknown })
        .bundleDir as string | undefined)
    : undefined;
  const plan = planEdition(
    paths,
    digests,
    typeof pinnedWasmBundleDir === "string" ? editionWasmPrefix(pinnedWasmBundleDir) : undefined,
  );

  const routeCount = checkRoutesAndReferences(outDir, paths, plan.included);
  const viewerUsers = pdfViewerReferences(plan.included, (path) =>
    readFileSync(join(outDir, path), "utf8"),
  );
  if (viewerUsers.length > 0) {
    throw new AppExportError(
      "pdf-viewer-referenced",
      `${viewerUsers.length} shipped file(s) name the PDF viewer that the unused-pdf-viewer rule leaves out of the app, so it is a real dependency: ${viewerUsers.slice(0, 10).join(", ")}. Bundle pdfjs/ by removing the rule, or remove the reference.`,
    );
  }

  const catalog = options.catalog ?? buildNativeCatalog(join(repo, "content"));
  const pages = new Set(plan.included);
  const missing = nativeCatalogRoutes(catalog).filter(
    (route) => !pages.has(`${route.slice(1)}index.html`),
  );
  if (missing.length > 0) {
    throw new AppExportError(
      "catalog-route-missing",
      `The app's native screens would open ${missing.length} page(s) this edition does not carry: ${missing.join(", ")}`,
    );
  }
  const catalogText = `${JSON.stringify(catalog, null, 2)}\n`;

  const files: EditionFile[] = plan.included.map((path) => {
    const bytes = readFileSync(join(outDir, path));
    return {
      path,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      size: bytes.byteLength,
      contentType: contentTypeFor(path),
    };
  });
  /*
    THE EDITION'S FRANKENSIM WASM MUST BE THE PINNED MODULE (am-rc1001-bridge-plan-pcjk.41).

    Checked here, after `files` carries every shipped path with its real digest and size, and before
    any budget or binding work, so an edition that cannot compute is refused rather than measured.
    The only exported edition carried the 154-byte placeholder and nothing looked.

    The pinned manifest is read from the repository rather than passed in: it is the one input this
    guard must not be able to receive a convenient version of.
  */
  const pinnedWasmPath = join(repo, "public/wasm/manifest.json");
  if (existsSync(pinnedWasmPath)) {
    const pinnedRaw = JSON.parse(readFileSync(pinnedWasmPath, "utf8")) as {
      bundleDir?: string;
      files?: Record<string, { sha256?: string; bytes?: number; size?: number }>;
    };
    const pinned = new Map<string, PinnedWasmFile>();
    // EVERY file the manifest names, not only the .wasm. The manifest pins all four of the bundle's
    // files with digests, and "served as pinned" is a claim about the bundle. Loading only the
    // .wasm left the bundle's own .js and .d.ts matching nothing, so the first end-to-end run
    // reported 7 problems where the real defect is 4: the three siblings of the pinned module were
    // flagged alongside the stale directory they were being compared against.
    for (const [name, entry] of Object.entries(pinnedRaw.files ?? {})) {
      if (typeof entry.sha256 !== "string") continue;
      pinned.set(name, { sha256: entry.sha256, size: entry.bytes ?? entry.size ?? -1 });
    }
    if (typeof pinnedRaw.bundleDir === "string" && pinned.size > 0) {
      assertFrankensimWasmPinned(files, pinnedRaw.bundleDir, pinned);
    }
  }

  const search = inspectNativeSearch(outDir, files);
  if (!search.ok) throw new AppExportError("native-search-invalid", search.message);
  let sourceAssets: ReturnType<typeof buildNativeFacsimiles>;
  try {
    sourceAssets = buildNativeFacsimiles(repo, outDir);
  } catch (error) {
    throw new AppExportError(
      "facsimile-source-invalid",
      `The app's source downloads could not be pinned: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  for (const asset of sourceAssets) {
    const route = asset.receiptHref.split("#")[0];
    if (!route || !pages.has(`${route.slice(1)}index.html`)) {
      throw new AppExportError(
        "facsimile-source-invalid",
        `${asset.key}: the source receipt is absent from the edition.`,
      );
    }
  }

  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  const untyped = files
    .filter((file) => file.contentType === OCTET_STREAM)
    .map((file) => file.path);

  if (totalBytes > budgetBytes) {
    throw new AppExportError(
      "edition-over-budget",
      `The app edition is ${totalBytes} bytes in ${files.length} files, over the ${budgetBytes}-byte budget (App plan §5.3). Change the budget only with a recorded measurement. Largest files: ${largestFiles(files, 10)}`,
    );
  }

  const outMtime = statSync(indexHtml).mtime;
  const sourceTree = git(outDir, ["rev-parse", "--show-toplevel"]);
  const sourceHead = sourceTree === null ? null : git(sourceTree, ["rev-parse", "HEAD"]);
  const sourceHeadDate =
    sourceTree === null ? null : git(sourceTree, ["log", "-1", "--format=%cI", "HEAD"]);
  const porcelain = sourceTree === null ? null : git(sourceTree, ["status", "--porcelain"]);
  const binding = siteBinding({
    head: sourceHead,
    clean: porcelain === null ? null : porcelain === "",
    headCommittedAt: sourceHeadDate,
    outBuiltAt: outMtime,
  });
  const release = options.release === undefined ? null : releaseBinding(options.release, binding);
  const digest = editionDigest(files);
  const exclusions = EXCLUSION_RULES.map((rule) => {
    const dropped = plan.excluded.get(rule.id) ?? [];
    return {
      rule: rule.id,
      files: dropped.length,
      bytes: dropped.reduce((sum, path) => sum + statSync(join(outDir, path)).size, 0),
    };
  });

  const manifest = {
    schemaVersion: EDITION_SCHEMA_VERSION,
    editionDigest: digest,
    source: {
      dir: relative(repo, outDir) || ".",
      nextBuildId: nextBuildId(outDir),
      indexHtmlModifiedAt: outMtime.toISOString(),
    },
    release,
    site: {
      ...binding,
      sourceTree,
      sourceHeadCommittedAt: sourceHeadDate,
    },
    budget: { maxBytes: budgetBytes, totalBytes, fileCount: files.length },
    exclusions: EXCLUSION_RULES.map((rule) => {
      const dropped = exclusions.find((entry) => entry.rule === rule.id);
      return {
        rule: rule.id,
        reason: rule.reason,
        files: dropped?.files ?? 0,
        bytes: dropped?.bytes ?? 0,
      };
    }),
    untypedFiles: untyped,
    userScripts: [
      {
        id: "bridge",
        file: BRIDGE_SCRIPT_FILE,
        sha256: createHash("sha256").update(BRIDGE_USER_SCRIPT_SOURCE).digest("hex"),
        bytes: Buffer.byteLength(BRIDGE_USER_SCRIPT_SOURCE),
      },
      {
        // Injected first. The app replaces the placeholder with the settings' JSON and nothing else.
        id: "settings-snapshot",
        file: SETTINGS_SNAPSHOT_FILE,
        sha256: createHash("sha256").update(SETTINGS_SNAPSHOT_TEMPLATE).digest("hex"),
        bytes: Buffer.byteLength(SETTINGS_SNAPSHOT_TEMPLATE),
        placeholder: SETTINGS_SNAPSHOT_PLACEHOLDER,
      },
      {
        // A UI test's evidence (bead am-app-test-harness-da6e): injected only by a DEBUG build.
        id: "test-console",
        file: TEST_CONSOLE_FILE,
        sha256: createHash("sha256").update(TEST_CONSOLE_USER_SCRIPT_SOURCE).digest("hex"),
        bytes: Buffer.byteLength(TEST_CONSOLE_USER_SCRIPT_SOURCE),
        debugOnly: true,
      },
    ],
    // The site's type-size steps, which the app maps the reader's system text size onto.
    settings: { typeSizes: SITE_TYPE_SIZES },
    // The site's registry, so the app lists and exports the reader's data with /your-data/'s labels.
    readerData: readerDataManifest(),
    // The same bounded query owner and index the web build serves, pinned in files below.
    nativeSearch: search.descriptor,
    // Download pins come from checked source receipts and actual exported PDF bytes. PDFs stay excluded.
    sourceAssets,
    // The library, outlines, Discover routes and lab catalogue the native screens show.
    nativeCatalog: {
      file: NATIVE_CATALOG_FILE,
      sha256: createHash("sha256").update(catalogText).digest("hex"),
      bytes: Buffer.byteLength(catalogText),
    },
    files,
  };

  const snapshot = snapshotEdition(outDir, dest, digest, files);
  const manifestPath = join(dest, "edition-manifest.json");
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(
    join(dest, "edition.sha256"),
    files.map((file) => `${file.sha256}  ${file.path}\n`).join(""),
  );
  writeFileSync(join(dest, "edition-files.txt"), files.map((file) => `${file.path}\n`).join(""));
  writeFileSync(join(dest, BRIDGE_SCRIPT_FILE), BRIDGE_USER_SCRIPT_SOURCE);
  writeFileSync(join(dest, SETTINGS_SNAPSHOT_FILE), SETTINGS_SNAPSHOT_TEMPLATE);
  writeFileSync(join(dest, TEST_CONSOLE_FILE), TEST_CONSOLE_USER_SCRIPT_SOURCE);
  writeFileSync(join(dest, NATIVE_CATALOG_FILE), catalogText);
  // The bundle phase and local preview consume the captured bytes. Web parity uses source.dir.
  writeFileSync(join(dest, "edition-source.txt"), `${snapshot}\n`);
  writeFileSync(
    join(dest, "edition-inputs.xcfilelist"),
    `${[
      "$(SRCROOT)/../generated/app-edition/edition-manifest.json",
      "$(SRCROOT)/../generated/app-edition/edition.sha256",
      "$(SRCROOT)/../generated/app-edition/edition-files.txt",
      `$(SRCROOT)/../generated/app-edition/${BRIDGE_SCRIPT_FILE}`,
      `$(SRCROOT)/../generated/app-edition/${SETTINGS_SNAPSHOT_FILE}`,
      `$(SRCROOT)/../generated/app-edition/${TEST_CONSOLE_FILE}`,
      `$(SRCROOT)/../generated/app-edition/${NATIVE_CATALOG_FILE}`,
      "$(SRCROOT)/../generated/app-edition/edition-source.txt",
      ...files.map((file) => `${snapshot}/${file.path}`),
    ].join("\n")}\n`,
  );
  const bundled = "$(TARGET_BUILD_DIR)/$(UNLOCALIZED_RESOURCES_FOLDER_PATH)";
  writeFileSync(
    join(dest, "edition-outputs.xcfilelist"),
    `${[
      `${bundled}/edition-manifest.json`,
      `${bundled}/${BRIDGE_SCRIPT_FILE}`,
      `${bundled}/${SETTINGS_SNAPSHOT_FILE}`,
      `${bundled}/${TEST_CONSOLE_FILE}`,
      `${bundled}/${NATIVE_CATALOG_FILE}`,
      `${bundled}/Edition`,
      // The script sandbox grants writes only to declared outputs, directories included.
      ...editionDirectories(files).map((directory) => `${bundled}/Edition/${directory}`),
      ...files.map((file) => `${bundled}/Edition/${file.path}`),
    ].join("\n")}\n`,
  );

  return {
    manifestPath,
    routeCount,
    fileCount: files.length,
    totalBytes,
    excludedCount: [...plan.excluded.values()].reduce((sum, list) => sum + list.length, 0),
    exclusions,
    editionDigest: digest,
    release,
    siteBinding: binding.binding,
  };
}

function main(argv: readonly string[]): number {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const flag = (name: string) => {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const outDir = resolve(repo, flag("--out") ?? "out");
  const dest = resolve(repo, flag("--dest") ?? "generated/app-edition");
  const releasePath = flag("--release");
  // A gate run passes its own id (quality-gates.ts sets AM_LOG_RUN_ID), so its steps share one run.
  const given = process.env.AM_LOG_RUN_ID;
  const logger = new TestLogger(
    EXPORT_LOG_SUITE,
    given !== undefined && RUN_IDENTITY_PATTERN.test(given) ? given : undefined,
    join(repo, "artifacts", "test-logs"),
  );
  try {
    const release = releasePath === undefined ? undefined : readReleaseRecord(resolve(releasePath));
    const result = exportEdition({ repo, outDir, dest, release });
    logger.log(exportLogEvent({ result }));
    process.stdout.write(
      `app edition: ${result.fileCount} files, ${result.totalBytes} bytes, ${result.routeCount} routes, ${result.excludedCount} excluded, digest ${result.editionDigest}\n${result.manifestPath}\n${logger.filePath}\n`,
    );
    return 0;
  } catch (error) {
    logger.log(exportLogEvent({ error }));
    const code = error instanceof AppExportError ? ` [${error.code}]` : "";
    process.stderr.write(
      `export-edition${code}: ${error instanceof Error ? error.message : String(error)}\n${logger.filePath}\n`,
    );
    return 1;
  } finally {
    logger.flushSync();
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
