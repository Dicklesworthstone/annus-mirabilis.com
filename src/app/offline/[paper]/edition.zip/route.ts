import { packageOfflinePaper } from "../../../../platform/offline/paperEdition.ts";
import {
  loadOfflineEdition,
  loadOfflineManifest,
  offlineEditionSelection,
} from "../../../../platform/offline/server.ts";

export const dynamic = "force-static";
export const dynamicParams = false;

export async function generateStaticParams() {
  const manifest = await loadOfflineManifest();
  const chapters = manifest?.chapters ?? [];
  const params: { paper: string }[] = [];
  for (const paper of new Set(chapters.map((chapter) => chapter.paper))) {
    if (await offlineEditionSelection(paper, chapters)) params.push({ paper });
  }
  return params;
}

export async function GET(_request: Request, context: { params: Promise<{ paper: string }> }) {
  const { paper } = await context.params;
  const edition = await loadOfflineEdition(paper);
  if (!edition)
    return new Response("This paper has no complete offline edition in this build.", {
      status: 404,
    });
  const bytes = packageOfflinePaper(edition.title, edition.chapters);
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Length": String(bytes.byteLength),
      "Content-Disposition": `attachment; filename="${paper}.zip"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
