import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { GET, generateStaticParams } from "../../app/offline/[paper]/edition.zip/route.ts";
import { offlineDigest } from "./chapter.ts";
import { publishOfflineChapters } from "./server.ts";

test("one download preserves the whole paper, in editorial order, with local chapter navigation", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "offline-edition-"));
  const originalCwd = process.cwd();
  const originalProfile = process.env.AM_RELEASE_PROFILE;
  const paper = "light-quanta";
  const buildDigest = "a".repeat(64);
  const sections = [
    { id: "s0", title: "Opening & overview" },
    { id: "s2", title: "Energy $& light" },
    { id: "s10", title: "Final <chapter>" },
  ];
  const payload = JSON.stringify({ paper: { id: paper, title: "Light & energy", sections } });
  const file = `${buildDigest}/${paper}.json`;
  const math = "<math><mi>λ</mi></math>";
  const files = sections.map(({ id, title }) => {
    const html = `<!doctype html><html lang="en"><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'"></head><body><main>${math} ${id}</main></body></html>`;
    const sha256 = offlineDigest(html);
    return {
      html,
      entry: {
        paper,
        section: id,
        title,
        sha256,
        contentRevision: buildDigest,
        bytes: Buffer.byteLength(html),
        gzipBytes: 70,
        path: `/offline/${paper}/${id}-${sha256}.html`,
      },
    };
  });
  const publish = (admitted, profile = "scaffold") =>
    publishOfflineChapters(
      root,
      { schemaVersion: 1, buildDigest, profile, chapters: admitted.map(({ entry }) => entry) },
      admitted,
    );
  const get = (id = paper) =>
    GET(new Request(`https://example.test/offline/${id}/edition.zip`), {
      params: Promise.resolve({ paper: id }),
    });
  try {
    process.chdir(root);
    process.env.AM_RELEASE_PROFILE = "scaffold";
    await mkdir(resolve(root, "generated/content", buildDigest), { recursive: true });
    await writeFile(resolve(root, "generated/content", file), payload);
    await writeFile(
      resolve(root, "generated/content/index.json"),
      JSON.stringify({
        buildDigest,
        payloads: [
          {
            kind: "paper",
            id: paper,
            file,
            sha256: offlineDigest(payload),
            bytes: Buffer.byteLength(payload),
          },
        ],
      }),
    );
    await publish([files[2], files[0], files[1]]);
    assert.deepEqual(await generateStaticParams(), [{ paper }]);
    assert.equal((await get("unlisted")).status, 404);
    const response = await get();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Content-Type"), "application/zip");
    assert.equal(
      response.headers.get("Content-Disposition"),
      `attachment; filename="${paper}.zip"`,
    );
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.equal(Number(response.headers.get("Content-Length")), bytes.length);
    assert.deepEqual(new Uint8Array(await (await get()).arrayBuffer()), bytes);
    const entries = unzipSync(bytes);
    const names = sections.map(({ id }) => `chapter-${id}.html`);
    assert.deepEqual(Object.keys(entries), ["index.html", ...names]);
    const contents = strFromU8(entries["index.html"]);
    assert.deepEqual(
      [...contents.matchAll(/href="([^"]+)"/g)].map((m) => m[1]),
      names,
    );
    assert.match(contents, /Light &amp; energy/);
    assert.match(contents, /Final &lt;chapter&gt;/);
    for (const [i, name] of names.entries()) {
      const html = strFromU8(entries[name]);
      assert.ok(html.includes(math));
      assert.ok(html.includes("default-src 'none'"));
      const targets = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
      const local = ["index.html", names[i - 1], names[i + 1]].filter(Boolean);
      assert.deepEqual(targets, [...local, ...local]);
    }
    assert.match(strFromU8(entries[names[0]]), /Next: Energy \$&amp; light/);
    await publish(files.slice(1));
    assert.deepEqual(await generateStaticParams(), []);
    assert.equal((await get()).status, 404);
    await publish(files);
    await writeFile(
      resolve(root, "generated/offline", files[0].entry.path.slice("/offline/".length)),
      "corrupted",
    );
    await assert.rejects(get(), /integrity/);
    process.env.AM_RELEASE_PROFILE = "preview";
    await publish([], "preview");
    assert.deepEqual(await generateStaticParams(), []);
    assert.equal((await get()).status, 404);
  } finally {
    process.chdir(originalCwd);
    if (originalProfile === undefined) delete process.env.AM_RELEASE_PROFILE;
    else process.env.AM_RELEASE_PROFILE = originalProfile;
    await rm(root, { recursive: true, force: true });
  }
});
