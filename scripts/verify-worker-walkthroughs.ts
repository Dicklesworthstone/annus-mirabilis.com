/** Build-time reproduction of scientific recordings through the laboratories' publication verifiers. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadWalkthroughCatalogue } from "../src/content/walkthroughs.ts";
import { createBm01TapeBinding } from "../src/experiments/bm01/tape.ts";
import { createBm05TapeBinding } from "../src/experiments/bm05/tape.ts";
import { createBm07TapeBinding } from "../src/experiments/bm07/tape.ts";
import { createBm08TapeBinding } from "../src/experiments/bm08/tape.ts";
import { createLq01TapeBinding } from "../src/experiments/lq01/tape.ts";
import {
  compareRecordedReading,
  currentCheckpointReadings,
} from "../src/experiments/permalink/checkpointReadings.ts";
import type { CheckpointWalkthrough } from "../src/experiments/permalink/walkthroughCheckpoints.ts";
import {
  restoreWorkerTape,
  type WorkerTapeBinding,
} from "../src/experiments/permalink/workerSessionTape.ts";
import { createSr03TapeBinding } from "../src/experiments/sr03/tape.ts";
import { BM01_SOURCE_DIGEST } from "../src/generated/bm01-provenance.ts";
import { BM05_SOURCE_DIGEST } from "../src/generated/bm05-provenance.ts";
import { BM07_SOURCE_DIGEST } from "../src/generated/bm07-provenance.ts";
import { BM08_SOURCE_DIGEST } from "../src/generated/bm08-provenance.ts";
import { LQ01_SOURCE_DIGEST } from "../src/generated/lq01-provenance.ts";
import { SR03_SOURCE_DIGEST } from "../src/generated/sr03-provenance.ts";
import { createBm01Host } from "../src/workers/host/bm01Host.ts";
import { createBm05Host } from "../src/workers/host/bm05Host.ts";
import { createBm07Host } from "../src/workers/host/bm07Host.ts";
import { createBm08Host } from "../src/workers/host/bm08Host.ts";
import { createLq01Host } from "../src/workers/host/lq01Host.ts";
import { createSr03Host } from "../src/workers/host/sr03Host.ts";
import { frankensimTracerRecorder } from "../src/workers/wasm/frankensimTracerRecorder.ts";
import { frankensimWalkNormals } from "../src/workers/wasm/frankensimWalkNormals.ts";
import { PINNED_ARTIFACT } from "../src/workers/wasm/pinnedArtifact.ts";
import { loadPinnedBundle } from "../src/workers/wasm/pinnedBundle.ts";
import { createWalkthroughWorkerChannel } from "./lib/walkthroughWorkerChannel.ts";

export type WorkerReplayReceipt = Readonly<{ verified: boolean; runtime: string }>;

async function wasmForWalkthrough(root: string) {
  const artifact = PINNED_ARTIFACT;
  const bundle = await loadPinnedBundle({
    wasmUrl: resolve(
      root,
      "public/wasm",
      artifact.bundleId,
      artifact.hashPrefix,
      artifact.wasmFile,
    ),
    readBytes: (path) => readFile(path),
  });
  assert(
    bundle.kind === "loaded",
    "The pinned numerical worker bundle must be available to verify recordings.",
  );
  return bundle.exports;
}

async function bindingFor(root: string, id: string): Promise<WorkerTapeBinding> {
  const stem = id.replace("-", "");
  const example = JSON.parse(
    await readFile(resolve(root, "src/generated", stem + "-example.json"), "utf8"),
  );
  switch (id) {
    case "bm-01": {
      const recorder = frankensimTracerRecorder(await wasmForWalkthrough(root));
      return createBm01TapeBinding(example, () =>
        createWalkthroughWorkerChannel((send) =>
          createBm01Host(send, BM01_SOURCE_DIGEST, recorder),
        ),
      );
    }
    case "bm-05": {
      const normals = frankensimWalkNormals(await wasmForWalkthrough(root));
      return createBm05TapeBinding(example, () =>
        createWalkthroughWorkerChannel((send) => createBm05Host(send, BM05_SOURCE_DIGEST, normals)),
      );
    }
    case "bm-07": {
      return createBm07TapeBinding(example, () =>
        createWalkthroughWorkerChannel((send) => createBm07Host(send, BM07_SOURCE_DIGEST)),
      );
    }
    case "bm-08": {
      return createBm08TapeBinding(example, () =>
        createWalkthroughWorkerChannel((send) => createBm08Host(send, BM08_SOURCE_DIGEST)),
      );
    }
    case "lq-01": {
      return createLq01TapeBinding(example, () =>
        createWalkthroughWorkerChannel((send) => createLq01Host(send, LQ01_SOURCE_DIGEST)),
      );
    }
    case "sr-03": {
      return createSr03TapeBinding(example, () =>
        createWalkthroughWorkerChannel((send) => createSr03Host(send, SR03_SOURCE_DIGEST)),
      );
    }
    default:
      return assert.fail("Unknown worker laboratory " + id);
  }
}

/** A settings checksum alone cannot certify a scientific recording. */
export async function reproduceWorkerWalkthrough(
  binding: WorkerTapeBinding,
  record: CheckpointWalkthrough,
): Promise<boolean> {
  if (!record.checkpoints.length) return false;
  for (const stop of record.checkpoints) {
    const tape = stop.tape;
    if (!tape || !/^host:sha256:[0-9a-f]{64}$/.test(tape.acceptedCheckpoint.digest)) return false;
    const session = binding.createSession(`catalogue-${record.tapeId}-${stop.actionIndex}`);
    try {
      if (
        (await restoreWorkerTape(binding, session, tape, { timeoutMs: 30000 })).kind !== "restored"
      )
        return false;
      const accepted = currentCheckpointReadings(
        session.getSnapshot(),
        binding,
        record.experimentId,
        stop.settings,
      );
      if (!accepted) return false;
      for (const expected of stop.expectedDisplayValues ?? []) {
        const reading = compareRecordedReading(expected, accepted);
        if (reading.kind !== "value" || !Object.is(reading.value, expected.value)) return false;
      }
    } finally {
      session.disconnect();
    }
  }
  return true;
}

export async function verifyWorkerWalkthroughs(
  root: string,
  walkthroughs: readonly CheckpointWalkthrough[],
) {
  const bun = process.versions.bun;
  const experiments = bun ? ["bm-01"] : ["bm-05", "bm-07", "bm-08", "lq-01", "sr-03"];
  const runtime = bun ? `Bun ${bun} (JavaScriptCore)` : `Node ${process.versions.node} (V8)`;
  const receipts: Record<string, WorkerReplayReceipt> = {};
  for (const id of experiments) {
    const records = walkthroughs.filter((record) => record.experimentId === id);
    if (!records.length) continue;
    const binding = await bindingFor(root, id);
    for (const record of records)
      receipts[record.tapeId] = {
        verified: await reproduceWorkerWalkthrough(binding, record),
        runtime,
      };
  }
  return receipts;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(process.argv[2] ?? ".");
  console.log(
    JSON.stringify(
      await verifyWorkerWalkthroughs(root, loadWalkthroughCatalogue(root).walkthroughs),
    ),
  );
}
