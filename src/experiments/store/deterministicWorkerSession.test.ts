import { afterAll, afterEach, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { TestLogger } from "../../testing/log/logger.ts";
import { createLq01Host } from "../../workers/host/lq01Host.ts";
import { createSr03Host } from "../../workers/host/sr03Host.ts";
import { evaluateLq01 } from "../../workers/operations/lq01.ts";
import { evaluateSr03 } from "../../workers/operations/sr03.ts";
import type { WorkerChannel } from "../../workers/scheduler/hostScheduler.ts";
import type { VerifiablePublication } from "../../workers/scheduler/verifiedChannel.ts";
import { LQ01_DEFAULTS, LQ01_OUTPUTS } from "../lq01/definition.ts";
import { createLq01Session, type PreparedLq01Example } from "../lq01/session.ts";
import { applyWorkerSettings, type WorkerTapeSession } from "../permalink/workerSessionTape.ts";
import { encodeResult } from "../results/codec.ts";
import { SR03_DEFAULTS, SR03_OUTPUTS } from "../sr03/definition.ts";
import { createSr03Session, type PreparedSr03Example } from "../sr03/session.ts";

// A protocol fixture identity, not a compiled source receipt. Both initial examples and every
// subsequent request are calculated by the real owners through their real worker host protocols.
const sourceDigest = `source:sha256:${"b".repeat(64)}`;
const wave = await evaluateLq01(LQ01_DEFAULTS);
const rod = await evaluateSr03(SR03_DEFAULTS);
assert(wave.kind === "accepted" && rod.kind === "accepted");
const waveExample: PreparedLq01Example = {
  sourceDigest,
  parameters: LQ01_DEFAULTS,
  stepIndex: wave.data.stepIndex,
  simulationTime: wave.data.simulationTime,
  results: wave.data.outputs.map(encodeResult),
};
const rodExample: PreparedSr03Example = {
  sourceDigest,
  parameters: SR03_DEFAULTS,
  stepIndex: rod.data.stepIndex,
  simulationTime: rod.data.simulationTime,
  results: rod.data.outputs.map(encodeResult),
};
type OwnerSession = ReturnType<typeof createLq01Session> | ReturnType<typeof createSr03Session>;
type Host = ReturnType<typeof createLq01Host> | ReturnType<typeof createSr03Host>;
const cases = [
  {
    id: "lq-01",
    defaults: LQ01_DEFAULTS,
    changed: { ...LQ01_DEFAULTS, A2: 0.5, delta: Math.PI },
    newer: { ...LQ01_DEFAULTS, A1: 2, delta: Math.PI / 2 },
    invalid: { ...LQ01_DEFAULTS, wavelength: -1 },
    outputs: LQ01_OUTPUTS,
    quantity: "centerIntensity",
    // Equal path lengths and opposite phases: (1 - 1/2)^2 = 1/4.
    expected: 0.25,
    create: (id: string, factory: () => WorkerChannel) =>
      createLq01Session(id, waveExample, factory),
    host: (send: (message: unknown) => void) => createLq01Host(send, sourceDigest),
  },
  {
    id: "sr-03",
    defaults: SR03_DEFAULTS,
    changed: {
      ...SR03_DEFAULTS,
      v: 0.8,
      measuringFrame: "k" as const,
      endpointPairId: "frame-simultaneous" as const,
    },
    newer: { ...SR03_DEFAULTS, v: 0.4, L0: 20 },
    invalid: { ...SR03_DEFAULTS, v: 1 },
    outputs: SR03_OUTPUTS,
    quantity: "rodLengthK",
    // A 10 light-second rod moving at 4c/5 has platform length 10 × 3/5 = 6.
    expected: 6,
    create: (id: string, factory: () => WorkerChannel) =>
      createSr03Session(id, rodExample, factory),
    host: (send: (message: unknown) => void) => createSr03Host(send, sourceDigest),
  },
];
const active = new Set<WorkerTapeSession>();
const logger = new TestLogger("deterministic-worker-publication-verification");
let sequence = 0;
afterEach(() => {
  for (const session of active) session.disconnect();
  active.clear();
});
afterAll(() => logger.flush());

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function laboratory(owner: (typeof cases)[number]) {
  let creations = 0;
  let requests = 0;
  const factory = (): WorkerChannel => {
    creations++;
    let listener: ((message: unknown) => void) | null = null;
    let error: (() => void) | null = null;
    const host: Host = owner.host((message) => listener?.(structuredClone(message)));
    return {
      send(message) {
        if ((message as { messageKind?: string }).messageKind === "request") requests++;
        void host.receive(structuredClone(message)).catch(() => error?.());
      },
      listen(onMessage, onError) {
        listener = onMessage;
        error = onError;
        queueMicrotask(host.hello);
        return () => {
          listener = null;
          error = null;
        };
      },
      dispose: host.dispose,
    };
  };
  const session: OwnerSession = owner.create(`verified-${owner.id}-${++sequence}`, factory);
  active.add(session);
  return { session, counts: () => ({ creations, requests }) };
}

function scalar(publication: VerifiablePublication, id: string): number {
  const result = publication.outputs.find((output) => output.quantityId === id);
  assert(result?.status === "value" && typeof result.value === "number");
  return result.value;
}

for (const owner of cases) {
  describe(`${owner.id} verified accepted worker publication`, () => {
    test("construction and refused settings cannot manufacture a live publication", () => {
      const { session, counts } = laboratory(owner);
      const before = session.getSnapshot();
      expect(before.accepted).not.toBeNull();
      expect(session.acceptedPublication()).toBeNull();
      expect(session.applyVerified(owner.invalid, async () => null).kind).toBe("refused");
      expect(session.getSnapshot()).toBe(before);
      expect(session.acceptedPublication()).toBeNull();
      expect(counts()).toEqual({ creations: 0, requests: 0 });
    });

    test("complete real outputs remain private until verification accepts them", async () => {
      const { session, counts } = laboratory(owner);
      const before = session.getSnapshot().accepted;
      const candidate = deferred<VerifiablePublication>();
      const decision = deferred<string | null>();
      const pending = applyWorkerSettings(session, owner.changed, {
        verifyPublication: async (publication) => {
          candidate.resolve(publication);
          return decision.promise;
        },
      });
      const calculated = await candidate.promise;
      expect(scalar(calculated, owner.quantity)).toBeCloseTo(owner.expected, 12);
      expect(calculated.outputs.map((output) => output.quantityId).sort()).toEqual(
        Object.keys(owner.outputs).sort(),
      );
      expect(session.getSnapshot().pending).toBe(true);
      expect(session.getSnapshot().accepted).toBe(before);
      expect(session.acceptedPublication()).toBeNull();
      decision.resolve(null);
      expect(await pending).toEqual({ kind: "restored" });
      const publication = session.acceptedPublication();
      assert(publication);
      expect(publication.outputs.map(encodeResult)).toEqual(calculated.outputs.map(encodeResult));
      expect(publication.parameters).toEqual(owner.changed);
      expect(counts()).toEqual({ creations: 1, requests: 1 });

      // A consumer receives private data, never writable buffers or metadata from the live store.
      const original = publication.outputs.map(encodeResult);
      const output = publication.outputs.find((item) => item.quantityId === owner.quantity);
      assert(output?.status === "value");
      (output as { value: number }).value = -12345;
      const fresh = session.acceptedPublication();
      assert(fresh);
      expect(fresh.outputs.map(encodeResult)).toEqual(original);
      logger.log({
        testId: `${owner.id}-complete-publication-after-verification`,
        instrumentId: owner.id,
        outcome: "passed",
        message: "Real owner outputs become readable only after the requested verification passes.",
      });
    });

    test("a rejected scientific comparison keeps accepted work and cannot poison the next request", async () => {
      const { session } = laboratory(owner);
      expect(await applyWorkerSettings(session, owner.defaults)).toEqual({ kind: "restored" });
      const before = session.getSnapshot().accepted;
      assert(before);
      let verifications = 0;
      const notice = "The complete owner result does not match the recorded comparison.";
      const rejected = await applyWorkerSettings(session, owner.changed, {
        verifyPublication: async (publication) => {
          verifications++;
          expect(scalar(publication, owner.quantity)).toBeCloseTo(owner.expected, 12);
          return notice;
        },
      });
      expect(rejected).toEqual({ kind: "not-restored", notice });
      expect(session.getSnapshot().accepted).toBe(before);
      expect(session.getSnapshot().outcome?.outcome).toBe("invariant-violation");
      expect(session.acceptedPublication()).toBeNull();
      expect(await applyWorkerSettings(session, owner.changed)).toEqual({ kind: "restored" });
      expect(verifications).toBe(1);
      expect(session.acceptedParameters()).toEqual(owner.changed);
      expect(session.acceptedPublication()).not.toBeNull();
    });

    test("cancelling during verification preserves the old snapshot and ignores late completion", async () => {
      const { session } = laboratory(owner);
      const before = session.getSnapshot().accepted;
      const entered = deferred<void>();
      const decision = deferred<string | null>();
      const controller = new AbortController();
      const pending = applyWorkerSettings(session, owner.changed, {
        signal: controller.signal,
        verifyPublication: async () => {
          entered.resolve();
          return decision.promise;
        },
      });
      await entered.promise;
      controller.abort();
      expect((await pending).kind).toBe("not-restored");
      expect(session.getSnapshot().accepted).toBe(before);
      expect(session.acceptedPublication()).toBeNull();
      expect(await applyWorkerSettings(session, owner.newer)).toEqual({ kind: "restored" });
      const newer = session.getSnapshot().accepted;
      decision.resolve(null);
      await Promise.resolve();
      await Promise.resolve();
      expect(session.getSnapshot().accepted).toBe(newer);
      expect(session.acceptedParameters()).toEqual(owner.newer);
      expect(session.acceptedPublication()?.parameters).toEqual(owner.newer);
    });

    test("a subscriber's newer edit supersedes every remaining command of an interrupted apply", async () => {
      const { session, counts } = laboratory(owner);
      let replaced = false;
      let newer: ReturnType<typeof applyWorkerSettings> | undefined;
      const unsubscribe = session.subscribe(() => {
        if (!replaced && session.getSnapshot().pending) {
          replaced = true;
          newer = applyWorkerSettings(session, owner.newer);
        }
      });
      let verifications = 0;
      const interrupted = session.applyVerified(owner.changed, async () => {
        verifications++;
        return null;
      });
      unsubscribe();
      expect(interrupted.kind).toBe("outcome");
      if (interrupted.kind === "outcome") expect(interrupted.outcome.outcome).toBe("superseded");
      assert(newer);
      expect(await newer).toEqual({ kind: "restored" });
      expect(session.acceptedParameters()).toEqual(owner.newer);
      expect(session.acceptedPublication()?.parameters).toEqual(owner.newer);
      expect(verifications).toBe(0);
      expect(counts()).toEqual({ creations: 1, requests: 1 });
    });
  });
}
