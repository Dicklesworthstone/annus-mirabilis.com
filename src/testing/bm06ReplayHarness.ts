/** The production probability owner; only delivery timing is controlled by tests. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { evaluatorSources } from "../../scripts/generate-lab.mjs";
import { BM06_DEFAULTS } from "../experiments/bm06/definition.ts";
import type { PreparedBm06Example } from "../experiments/bm06/session.ts";
import { encodeResult } from "../experiments/results/codec.ts";
import { createBm06Host } from "../workers/host/bm06Host.ts";
import { evaluateBm06 } from "../workers/operations/bm06.ts";
import { createWorkerAdmission } from "../workers/scheduler/admission.ts";
import type { WorkerChannel } from "../workers/scheduler/hostScheduler.ts";

export async function bm06ReplayFixture(): Promise<PreparedBm06Example> {
  const hash = createHash("sha256");
  for (const [path, source] of await evaluatorSources())
    hash.update(`${path}\0${Buffer.byteLength(source)}\0`).update(source);
  const evaluated = await evaluateBm06(BM06_DEFAULTS, { yieldControl: async () => {} });
  assert(evaluated.kind === "accepted", "The real probability fixture must evaluate.");
  return {
    sourceDigest: `source:sha256:${hash.digest("hex")}`,
    snapshotFunctionName: "gaussianPropagator",
    snapshotFunctionHash: "test-fixture",
    parameters: BM06_DEFAULTS,
    results: evaluated.data.outputs.map(encodeResult),
    stepIndex: evaluated.data.stepIndex,
    simulationTime: evaluated.data.simulationTime,
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

export type Bm06ReplayChannel = {
  disposed: boolean;
  requests: number;
  result: Promise<void>;
  release(): void;
};

export function bm06ReplayLaboratory(
  example: PreparedBm06Example,
  options: { hold?: (channel: number) => boolean } = {},
) {
  const channels: Bm06ReplayChannel[] = [];
  const firstResult = deferred();
  const workerFactory = (): WorkerChannel => {
    const index = channels.length;
    const result = deferred();
    let listener: ((message: unknown) => void) | null = null;
    let onError: (() => void) | null = null;
    let held = options.hold?.(index) ?? false;
    const deliveries: (() => void)[] = [];
    const channel: Bm06ReplayChannel = {
      disposed: false,
      requests: 0,
      result: result.promise,
      release() {
        held = false;
        for (const deliver of deliveries.splice(0)) deliver();
      },
    };
    const host = createBm06Host((message) => {
      const subscriber = listener;
      if (message.messageKind === "result") {
        const deliver = () => subscriber?.(structuredClone(message));
        result.resolve();
        firstResult.resolve();
        if (held) {
          deliveries.push(deliver);
          return;
        }
        deliver();
      } else subscriber?.(structuredClone(message));
    }, example.sourceDigest);
    channels.push(channel);
    return {
      send(message) {
        if (
          message &&
          typeof message === "object" &&
          "messageKind" in message &&
          message.messageKind === "request"
        )
          channel.requests++;
        void host.receive(structuredClone(message)).catch(() => onError?.());
      },
      listen(onMessage, failed) {
        listener = onMessage;
        onError = failed;
        queueMicrotask(() => host.hello());
        return () => {
          listener = null;
          onError = null;
        };
      },
      dispose() {
        channel.disposed = true;
        host.dispose();
      },
    };
  };
  return {
    workerFactory,
    channels,
    resources: { admission: createWorkerAdmission(2), retention: null },
    firstResult: firstResult.promise,
    requests: () => channels.reduce((sum, channel) => sum + channel.requests, 0),
  };
}
