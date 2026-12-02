import { afterEach, expect, test } from "bun:test";
import assert from "node:assert/strict";
import prepared from "../../generated/bm04-example.json";
import type { LabReference } from "../../reader/stack/stackStore.ts";
import { createBm04Host } from "../../workers/host/bm04Host.ts";
import type { WorkerChannel } from "../../workers/scheduler/hostScheduler.ts";
import type { VerifiablePublication } from "../../workers/scheduler/verifiedChannel.ts";
import { draftTapeForSettings } from "../permalink/draftTape.ts";
import type { TapeV2 } from "../permalink/types.ts";
import {
  applyWorkerSettings,
  restoreWorkerTape,
  type WorkerTapeSession,
} from "../permalink/workerSessionTape.ts";
import { encodeResult } from "../results/codec.ts";
import type { ScientificResult } from "../results/types.ts";
import { createWorkerReaderCheckpointBinding } from "../store/workerReaderCheckpoint.ts";
import { BM04_DEFAULTS, BM04_OUTPUTS, type Bm04Parameters } from "./definition.ts";
import type { PreparedBm04Example } from "./session.ts";
import { createBm04TapeBinding } from "./tape.ts";

const example = prepared as PreparedBm04Example;
const settings: Bm04Parameters = {
  ...BM04_DEFAULTS,
  cells: 32,
  steps: 12,
  dt: 0.001,
  F: 0,
  m: 0,
  profile: "step",
};
let sequence = 0;
const sessions = new Set<WorkerTapeSession>();
afterEach(() => {
  for (const session of sessions) session.disconnect();
  sessions.clear();
});

function changeDensity(outputs: readonly ScientificResult[]): ScientificResult[] {
  return outputs.map((output) => {
    if (output.quantityId !== "densityProfile") return output;
    assert(output.status === "value" && output.value instanceof Float64Array);
    const value = output.value.slice();
    const first = value[1];
    assert(first !== undefined);
    // All scalar summaries remain identical; verification must include the spatial profile.
    value[1] = first + 0.125;
    return { ...output, value };
  });
}

/** Delivery can be held or altered; every calculation still uses the real BM-04 worker owner. */
function laboratory(options: { corruptChannel?: number; holdChannel?: number } = {}) {
  const channels: {
    requests: number;
    disposed: boolean;
    waiting: boolean;
    release(): void;
  }[] = [];
  const factory = (): WorkerChannel => {
    const index = channels.length;
    let listener: ((message: unknown) => void) | null = null;
    let failed: (() => void) | null = null;
    let held: unknown;
    const channel = {
      requests: 0,
      disposed: false,
      waiting: false,
      release() {
        const message = held;
        held = undefined;
        channel.waiting = false;
        if (message) listener?.(message);
      },
    };
    channels.push(channel);
    const host = createBm04Host((message) => {
      let envelope = structuredClone(message);
      if (envelope.messageKind === "result" && envelope.result.kind === "accepted") {
        if (index === options.corruptChannel) {
          envelope = {
            ...envelope,
            result: {
              kind: "accepted",
              data: {
                ...envelope.result.data,
                outputs: changeDensity(envelope.result.data.outputs),
              },
            },
          };
        }
        if (index === options.holdChannel) {
          held = envelope;
          channel.waiting = true;
          return;
        }
      }
      listener?.(envelope);
    }, example.sourceDigest);
    return {
      send(message) {
        if ((message as { messageKind?: string }).messageKind === "request") channel.requests++;
        void host.receive(structuredClone(message)).catch(() => failed?.());
      },
      listen(onMessage, onError) {
        listener = onMessage;
        failed = onError;
        queueMicrotask(host.hello);
        return () => {
          listener = null;
          failed = null;
        };
      },
      dispose() {
        channel.disposed = true;
        host.dispose();
      },
    };
  };
  const binding = createBm04TapeBinding(example, factory);
  const session = binding.createSession(`bm04-recording-${++sequence}`);
  sessions.add(session);
  return { binding, session, channels };
}

async function recorded(parameters: Bm04Parameters = settings) {
  const lab = laboratory();
  expect(await applyWorkerSettings(lab.session, parameters)).toEqual({ kind: "restored" });
  const accepted = lab.session.getSnapshot().accepted;
  const publication = lab.session.acceptedPublication?.();
  assert(accepted && publication && lab.binding.capture);
  const captured = await lab.binding.capture(lab.session, accepted);
  assert(captured.kind === "captured", JSON.stringify(captured));
  return { ...lab, accepted, publication, tape: captured.tape };
}

async function until(predicate: () => boolean) {
  const deadline = performance.now() + 5000;
  while (!predicate()) {
    assert(performance.now() < deadline, "The small BM-04 calculation must finish.");
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

test("the worked example cannot manufacture a scientific checkpoint or launch a worker", async () => {
  const lab = laboratory();
  const before = lab.session.getSnapshot();
  assert(before.accepted && lab.binding.capture);
  expect(lab.session.acceptedPublication?.()).toBeNull();
  expect((await lab.binding.capture(lab.session, before.accepted)).kind).toBe("unavailable");
  expect(lab.session.getSnapshot()).toBe(before);
  expect(lab.channels).toEqual([]);
});

test("a fresh owner reproduces every density value, flux, scalar and scientific status", async () => {
  const source = await recorded();
  expect(source.publication.outputs.map((output) => output.quantityId).sort()).toEqual(
    Object.keys(BM04_OUTPUTS).sort(),
  );
  expect(source.publication.outputs.some((output) => output.status !== "value")).toBe(true);
  const density = source.publication.outputs.find(
    (output) => output.quantityId === "densityProfile",
  );
  assert(density?.status === "value" && density.value instanceof Float64Array);
  expect(density.value).toHaveLength(settings.cells);
  expect(new Set(density.value).size).toBeGreaterThan(1);
  expect(source.tape.acceptedCheckpoint.digest).toMatch(/^host:sha256:[a-f0-9]{64}$/);
  expect(source.tape.events).toEqual([]);
  expect(source.tape.initialConditions).toEqual(settings);
  const original = structuredClone(source.tape);
  const target = laboratory();
  expect(await restoreWorkerTape(target.binding, target.session, source.tape)).toEqual({
    kind: "restored",
  });
  const accepted = target.session.getSnapshot().accepted;
  const publication = target.session.acceptedPublication?.();
  assert(accepted && publication && target.binding.capture);
  expect(publication.outputs.map(encodeResult)).toEqual(
    source.publication.outputs.map(encodeResult),
  );
  expect(publication.stepIndex).toBe(source.publication.stepIndex);
  expect(publication.simulationTime).toBe(source.publication.simulationTime);
  expect(accepted.parameters).toEqual(source.accepted.parameters);
  expect(accepted.runId).not.toBe(source.accepted.runId);
  const recaptured = await target.binding.capture(target.session, accepted);
  assert(recaptured.kind === "captured");
  expect(recaptured.tape.acceptedCheckpoint.digest).toBe(source.tape.acceptedCheckpoint.digest);
  expect(source.tape).toEqual(original);
  expect(target.channels.map((channel) => channel.requests)).toEqual([1, 1]);
  expect(target.channels[0]?.disposed).toBe(true);
  console.log(
    "[bm04 scientific replay] verified " +
      publication.outputs.length +
      " complete declared outputs, including " +
      density.value.length +
      " density cells",
  );
});

for (const [phase, channel] of [
  ["preflight", 0],
  ["live publication", 1],
] as const) {
  test(`an altered spatial profile at ${phase} cannot replace accepted results`, async () => {
    const source = await recorded();
    const target = laboratory({ corruptChannel: channel });
    const before = target.session.getSnapshot();
    const outcome = await restoreWorkerTape(target.binding, target.session, source.tape);
    expect(outcome.kind).toBe("not-restored");
    expect(target.session.getSnapshot().accepted).toBe(before.accepted);
    expect(target.session.acceptedPublication?.()).toBeNull();
    if (channel === 0) expect(target.session.getSnapshot()).toBe(before);
    else expect(target.session.getSnapshot().outcome?.outcome).toBe("invariant-violation");
  });
}

test("the checkpoint binds nonnumeric scientific statuses as well as numeric values", async () => {
  const source = await recorded();
  assert(source.binding.scientificReplay);
  const changed: VerifiablePublication = {
    ...source.publication,
    outputs: source.publication.outputs.map((output) => {
      if (output.quantityId !== "steadyState") return output;
      const { quantityId, unit, semanticKind, ownerId } = output;
      return {
        quantityId,
        unit,
        semanticKind,
        ownerId,
        status: "not-applicable",
        reason: "A deliberately changed scientific status.",
      };
    }),
  };
  expect(await source.binding.scientificReplay.verify(source.tape, source.publication)).toBeNull();
  expect(await source.binding.scientificReplay.verify(source.tape, changed)).not.toBeNull();
});

test("stale source, missing settings and a damaged digest are refused without changing the live result", async () => {
  const source = await recorded();
  const { cells: _cells, ...incomplete } = source.tape.initialConditions;
  const changed: TapeV2[] = [
    {
      ...source.tape,
      modelIdentity: {
        ...source.tape.modelIdentity,
        artifactDigest: `host:sha256:${"f".repeat(64)}`,
      },
    },
    { ...source.tape, initialConditions: incomplete },
    {
      ...source.tape,
      acceptedCheckpoint: {
        ...source.tape.acceptedCheckpoint,
        digest: `host:sha256:${"0".repeat(64)}`,
      },
    },
  ];
  for (const [index, tape] of changed.entries()) {
    const target = laboratory();
    const before = target.session.getSnapshot();
    expect((await restoreWorkerTape(target.binding, target.session, tape)).kind).toBe(
      "not-restored",
    );
    expect(target.session.getSnapshot()).toBe(before);
    expect(target.channels).toHaveLength(index === 2 ? 1 : 0);
    expect(target.channels.every((channel) => channel.disposed)).toBe(true);
  }
});

test("backdated force changes preserve lineage and an explicit calculation starts a fresh run", async () => {
  const source = await recorded({ ...settings, m: 1, F: BM04_DEFAULTS.F });
  const initialRun = source.accepted.runId;
  const forceChange = { ...source.session.acceptedParameters(), F: -BM04_DEFAULTS.F };
  expect(await applyWorkerSettings(source.session, forceChange)).toEqual({ kind: "restored" });
  const forceRun = source.session.getSnapshot().accepted?.runId;
  expect(forceRun).not.toBe(initialRun);
  expect(source.session.getSnapshot().accepted?.parentRunId).toBe(initialRun);
  expect(await applyWorkerSettings(source.session, forceChange)).toEqual({ kind: "restored" });
  expect(source.session.getSnapshot().accepted?.runId).toBe(forceRun);
  expect(await applyWorkerSettings(source.session, forceChange, { newRun: true })).toEqual({
    kind: "restored",
  });
  expect(source.session.getSnapshot().accepted?.runId).not.toBe(forceRun);
  expect(source.session.getSnapshot().accepted?.parentRunId).toBe(forceRun);
});

test("cancelling preflight preserves accepted work and discards a late worker response", async () => {
  const source = await recorded();
  const target = laboratory({ holdChannel: 0 });
  const before = target.session.getSnapshot();
  const controller = new AbortController();
  const restoring = restoreWorkerTape(target.binding, target.session, source.tape, {
    signal: controller.signal,
  });
  await until(() => target.channels[0]?.waiting === true);
  controller.abort();
  expect((await restoring).kind).toBe("not-restored");
  expect(target.session.getSnapshot()).toBe(before);
  expect(target.channels[0]?.disposed).toBe(true);
  target.channels[0]?.release();
  expect(target.session.getSnapshot()).toBe(before);
});

test("a result replaced during asynchronous capture cannot be saved as the current stop", async () => {
  const source = await recorded();
  assert(source.binding.capture);
  const saving = source.binding.capture(source.session, source.accepted);
  const replacement = applyWorkerSettings(source.session, { ...settings, m: 1 });
  expect((await saving).kind).toBe("unavailable");
  expect(await replacement).toEqual({ kind: "restored" });
});

test("reader archive inspection is inert and explicit recovery reproduces the scientific checkpoint", async () => {
  const source = await recorded();
  const identity = {
    experimentId: "bm-04",
    instanceId: "reader-drift-diffusion",
    sourceDigest: example.sourceDigest,
  };
  const placement = "/papers/brownian-motion/s3/force-balance";
  const archiveBinding = createWorkerReaderCheckpointBinding(source.binding);
  const saved = await archiveBinding.capture(source.session, identity, placement);
  assert(saved);
  const reference: LabReference = {
    experimentId: "bm-04",
    instanceId: source.accepted.instanceId,
    runId: source.accepted.runId,
    modelIdentity: example.sourceDigest,
    ...saved,
  };
  const target = laboratory();
  const reader = createWorkerReaderCheckpointBinding(target.binding);
  const before = target.session.getSnapshot();
  const inspected = reader.inspect(reference, identity, placement);
  assert(inspected.kind === "checkpoint");
  expect(target.channels).toEqual([]);
  expect(target.session.getSnapshot()).toBe(before);
  expect(reader.inspect(reference, identity, `${placement}/elsewhere`).kind).toBe("not-restored");
  expect(await restoreWorkerTape(target.binding, target.session, inspected.tape)).toEqual({
    kind: "restored",
  });
  expect(target.session.acceptedPublication?.()?.outputs.map(encodeResult)).toEqual(
    source.publication.outputs.map(encodeResult),
  );
});

test("ordinary legacy settings remain settings and may be explicitly calculated", async () => {
  const lab = laboratory();
  const draft = draftTapeForSettings(lab.binding, settings);
  assert(draft);
  expect(draft.acceptedCheckpoint.digest).toMatch(/^host:[a-f0-9]{16}$/);
  expect(await restoreWorkerTape(lab.binding, lab.session, draft)).toEqual({ kind: "restored" });
  expect(lab.session.acceptedParameters()).toEqual(settings);
});
