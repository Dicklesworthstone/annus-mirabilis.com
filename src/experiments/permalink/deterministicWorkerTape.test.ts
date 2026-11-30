import { afterAll, afterEach, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { evaluatorSources as rodSources } from "../../../scripts/generate-sr03.mjs";
import { evaluatorSources as waveSources } from "../../../scripts/generate-wave-description.mjs";
import { TestLogger } from "../../testing/log/logger.ts";
import { createLq01Host } from "../../workers/host/lq01Host.ts";
import { createSr03Host } from "../../workers/host/sr03Host.ts";
import { evaluateLq01 } from "../../workers/operations/lq01.ts";
import { evaluateSr03 } from "../../workers/operations/sr03.ts";
import type { WorkerChannel } from "../../workers/scheduler/hostScheduler.ts";
import { LQ01_DEFAULTS, LQ01_OUTPUTS } from "../lq01/definition.ts";
import type { PreparedLq01Example } from "../lq01/session.ts";
import { createLq01TapeBinding } from "../lq01/tape.ts";
import { encodeResult } from "../results/codec.ts";
import type { ScientificResult } from "../results/types.ts";
import { SR03_DEFAULTS, SR03_OUTPUTS } from "../sr03/definition.ts";
import type { PreparedSr03Example } from "../sr03/session.ts";
import { createSr03TapeBinding } from "../sr03/tape.ts";
import { draftTapeForSettings } from "./draftTape.ts";
import { tapeStateDigestIn, tapeStateOf } from "./sessionTape.ts";
import type { TapeV2 } from "./types.ts";
import {
  applyWorkerSettings,
  restoreWorkerTape,
  type WorkerTapeBinding,
  type WorkerTapeSession,
} from "./workerSessionTape.ts";

// Match the generators' actual source closures without rewriting generated examples or tapes.
const waveHash = createHash("sha256");
for (const [path, source] of await waveSources())
  waveHash.update(`${path}\0${Buffer.byteLength(source)}\0`).update(source);
const rodHash = createHash("sha256");
for (const [path, source] of await rodSources())
  rodHash.update(`${path}\0${Buffer.byteLength(source)}\0`).update(source);
const waveDigest = `source:sha256:${waveHash.digest("hex")}`;
const rodDigest = `source:sha256:${rodHash.digest("hex")}`;
const wave = await evaluateLq01(LQ01_DEFAULTS);
const rod = await evaluateSr03(SR03_DEFAULTS);
assert(wave.kind === "accepted" && rod.kind === "accepted");
const waveExample: PreparedLq01Example = {
  sourceDigest: waveDigest,
  parameters: LQ01_DEFAULTS,
  stepIndex: wave.data.stepIndex,
  simulationTime: wave.data.simulationTime,
  results: wave.data.outputs.map(encodeResult),
};
const rodExample: PreparedSr03Example = {
  sourceDigest: rodDigest,
  parameters: SR03_DEFAULTS,
  stepIndex: rod.data.stepIndex,
  simulationTime: rod.data.simulationTime,
  results: rod.data.outputs.map(encodeResult),
};

type Host = ReturnType<typeof createLq01Host> | ReturnType<typeof createSr03Host>;
type Owner = Readonly<{
  id: string;
  sourceDigest: string;
  defaults: Readonly<Record<string, unknown>>;
  settings: Readonly<Record<string, unknown>>;
  outputIds: readonly string[];
  legacyKey: string;
  legacyValue: number;
  commandClass: "physical-intervention" | "setup-change";
  binding(factory: () => WorkerChannel): WorkerTapeBinding;
  host(send: (message: unknown) => void): Host;
  altered(outputs: readonly ScientificResult[]): ScientificResult[];
}>;

const owners: readonly Owner[] = [
  {
    id: "lq-01",
    sourceDigest: waveDigest,
    defaults: LQ01_DEFAULTS,
    settings: { ...LQ01_DEFAULTS, A2: 0.5, delta: Math.PI },
    outputIds: Object.keys(LQ01_OUTPUTS),
    legacyKey: "delta",
    legacyValue: Math.PI,
    commandClass: "physical-intervention",
    binding: (factory) => createLq01TapeBinding(waveExample, factory),
    host: (send) => createLq01Host(send, waveDigest),
    altered: (outputs) =>
      outputs.map((output) => {
        if (output.quantityId !== "screenIntensity") return output;
        assert(output.status === "value" && output.value instanceof Float64Array);
        const value = output.value.slice();
        assert(value.length > 1);
        // A noncentral array element changes while every displayed scalar remains identical.
        value[1] = (value[1] as number) + 0.125;
        return { ...output, value };
      }),
  },
  {
    id: "sr-03",
    sourceDigest: rodDigest,
    defaults: { ...SR03_DEFAULTS },
    settings: {
      ...SR03_DEFAULTS,
      v: 0.8,
      measuringFrame: "k",
      endpointPairId: "frame-simultaneous",
    },
    outputIds: Object.keys(SR03_OUTPUTS),
    legacyKey: "v",
    legacyValue: 0.8,
    commandClass: "setup-change",
    binding: (factory) => createSr03TapeBinding(rodExample, factory),
    host: (send) => createSr03Host(send, rodDigest),
    altered: (outputs) =>
      outputs.map((output) => {
        if (output.quantityId !== "measuredLength") return output;
        assert(output.status === "value");
        const { quantityId, unit, semanticKind, ownerId } = output;
        // Both statuses are admitted by this output contract; only scientific verification fails.
        return {
          quantityId,
          unit,
          semanticKind,
          ownerId,
          status: "not-applicable",
          reason: "Altered endpoint measurement.",
        };
      }),
  },
];

const active = new Set<WorkerTapeSession>();
const logger = new TestLogger("deterministic-worker-scientific-recordings");
let sequence = 0;
afterEach(() => {
  for (const session of active) session.disconnect();
  active.clear();
});
afterAll(() => logger.flush());

/** Every response is calculated by the production owner; selected deliveries can be corrupted. */
function laboratory(owner: Owner, corruptChannel?: number) {
  const channels: { requests: number; disposed: boolean }[] = [];
  const factory = (): WorkerChannel => {
    const index = channels.length;
    const channel = { requests: 0, disposed: false };
    channels.push(channel);
    let listener: ((message: unknown) => void) | null = null;
    let failed: (() => void) | null = null;
    const host = owner.host((message) => {
      const envelope = structuredClone(message) as {
        messageKind?: string;
        result?: { kind: string; data?: { outputs: readonly ScientificResult[] } };
      };
      if (
        index === corruptChannel &&
        envelope.messageKind === "result" &&
        envelope.result?.kind === "accepted" &&
        envelope.result.data
      ) {
        envelope.result.data = {
          ...envelope.result.data,
          outputs: owner.altered(envelope.result.data.outputs),
        };
      }
      listener?.(envelope);
    });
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
  const binding = owner.binding(factory);
  const session = binding.createSession(`scientific-${owner.id}-${++sequence}`);
  active.add(session);
  return { binding, session, channels };
}

async function recorded(owner: Owner) {
  const lab = laboratory(owner);
  expect(await applyWorkerSettings(lab.session, owner.settings)).toEqual({ kind: "restored" });
  const accepted = lab.session.getSnapshot().accepted;
  const publication = lab.session.acceptedPublication?.();
  assert(accepted && publication && lab.binding.capture);
  const captured = await lab.binding.capture(lab.session, accepted);
  assert(captured.kind === "captured", JSON.stringify(captured));
  return { ...lab, accepted, publication, tape: captured.tape };
}

for (const owner of owners) {
  describe(`${owner.id} complete deterministic scientific recordings`, () => {
    test("the prepared example cannot manufacture a recording or launch a worker", async () => {
      const lab = laboratory(owner);
      const before = lab.session.getSnapshot();
      assert(before.accepted && lab.binding.capture);
      expect(lab.session.acceptedPublication?.()).toBeNull();
      expect((await lab.binding.capture(lab.session, before.accepted)).kind).toBe("unavailable");
      expect(lab.session.getSnapshot()).toBe(before);
      expect(lab.channels).toEqual([]);
    });

    test("a self-contained scientific stop reproduces every complete output in a new owner", async () => {
      const source = await recorded(owner);
      const original = structuredClone(source.tape);
      expect(source.tape.acceptedCheckpoint.digest).toMatch(/^host:sha256:[a-f0-9]{64}$/);
      expect(source.tape.modelIdentity.artifactDigest).toBe(
        owner.sourceDigest.replace(/^source:/, "host:"),
      );
      expect(source.tape.events).toEqual([]);
      expect(source.tape.acceptedCheckpoint.acceptedActionIndex).toBe(0);
      expect(source.tape.acceptedCheckpoint.acceptedInputRevision).toBe(0);
      expect(source.tape.acceptedCheckpoint.scientificState).toBeUndefined();
      expect(source.tape.seed).toBe("0");
      expect(source.tape.streamVersion).toBe("deterministic");
      expect(source.tape.allocationId).toBe("deterministic");
      expect(source.tape.predictions).toBeUndefined();
      expect(source.channels.map((channel) => channel.requests)).toEqual([1]);
      expect(source.publication.outputs.map((output) => output.quantityId).sort()).toEqual(
        [...owner.outputIds].sort(),
      );
      const target = laboratory(owner);
      expect(target.channels).toEqual([]);
      expect(await restoreWorkerTape(target.binding, target.session, source.tape)).toEqual({
        kind: "restored",
      });
      const accepted = target.session.getSnapshot().accepted;
      const publication = target.session.acceptedPublication?.();
      assert(accepted && publication && target.binding.capture && target.binding.scientificReplay);
      expect(accepted.parameters).toEqual(source.accepted.parameters);
      expect(publication.outputs.map(encodeResult)).toEqual(
        source.publication.outputs.map(encodeResult),
      );
      expect(accepted.instanceId).not.toBe(source.accepted.instanceId);
      expect(accepted.runId).not.toBe(source.accepted.runId);
      expect(target.channels.map((channel) => channel.requests)).toEqual([1, 1]);
      expect(target.channels[0]?.disposed).toBe(true);
      expect(await target.binding.scientificReplay.verify(source.tape, publication)).toBeNull();
      const recaptured = await target.binding.capture(target.session, accepted);
      assert(recaptured.kind === "captured");
      expect(recaptured.tape.acceptedCheckpoint.digest).toBe(source.tape.acceptedCheckpoint.digest);
      expect(source.tape).toEqual(original);
      logger.log({
        testId: `${owner.id}-full-scientific-stop`,
        instrumentId: owner.id,
        outcome: "passed",
      });
    });

    test("all recognized legacy settings digests retain their event history and old replay path", async () => {
      const lab = laboratory(owner);
      const initial = draftTapeForSettings(lab.binding, owner.defaults);
      assert(initial && lab.binding.scientificReplay);
      const policy = lab.binding.scientificReplay;
      let scientificCalls = 0;
      const binding: WorkerTapeBinding = {
        ...lab.binding,
        scientificReplay: {
          ...policy,
          validate(tape, states) {
            scientificCalls++;
            return policy.validate(tape, states);
          },
          async verify(tape, publication) {
            scientificCalls++;
            return policy.verify(tape, publication);
          },
        },
      };
      const settings = { ...owner.defaults, [owner.legacyKey]: owner.legacyValue };
      const state = tapeStateOf(settings);
      const previousValue = owner.defaults[owner.legacyKey];
      assert(state && typeof previousValue === "number");
      for (const form of ["fnv1a64", "fnv1a", "lq08-legacy"] as const) {
        const tape: TapeV2 = {
          ...initial,
          events: [
            {
              actionIndex: 1,
              commandClass: owner.commandClass,
              paramId: owner.legacyKey,
              previousValue,
              value: owner.legacyValue,
            },
          ],
          acceptedCheckpoint: {
            acceptedActionIndex: 1,
            acceptedInputRevision: 1,
            digest: tapeStateDigestIn(form, state, 1),
          },
        };
        const original = structuredClone(tape);
        expect(await restoreWorkerTape(binding, lab.session, tape)).toEqual({ kind: "restored" });
        expect(lab.session.acceptedParameters()).toEqual(settings);
        expect(tape).toEqual(original);
      }
      expect(scientificCalls).toBe(0);
      logger.log({
        testId: `${owner.id}-legacy-settings-compatibility`,
        instrumentId: owner.id,
        outcome: "passed",
      });
    });

    for (const [phase, corruptChannel] of [
      ["preflight", 0],
      ["live publication", 1],
    ] as const) {
      test(`an altered array or quantity status at ${phase} cannot replace accepted work`, async () => {
        const source = await recorded(owner);
        assert(source.binding.scientificReplay);
        const expectedNotice = await source.binding.scientificReplay.verify(source.tape, {
          ...source.publication,
          outputs: owner.altered(source.publication.outputs),
        });
        assert(expectedNotice, "A changed scientific field must fail the complete output digest.");
        const lab = laboratory(owner, corruptChannel);
        const before = lab.session.getSnapshot();
        const original = structuredClone(source.tape);
        expect(await restoreWorkerTape(lab.binding, lab.session, source.tape)).toEqual({
          kind: "not-restored",
          notice: expectedNotice,
        });
        expect(lab.session.getSnapshot().accepted).toBe(before.accepted);
        expect(lab.session.acceptedPublication?.()).toBeNull();
        expect(source.tape).toEqual(original);
        expect(lab.channels).toHaveLength(corruptChannel + 1);
        if (corruptChannel === 0) expect(lab.session.getSnapshot()).toBe(before);
        else {
          expect(lab.session.getSnapshot().outcome?.outcome).toBe("invariant-violation");
          expect(lab.session.getSnapshot().outcome?.details?.checkpointNotice).toBe(expectedNotice);
        }
        logger.log({
          testId: `${owner.id}-${phase}-digest-refusal`,
          instrumentId: owner.id,
          outcome: "passed",
        });
      });
    }

    test("malformed scientific identities and invented history never become legacy settings replay", async () => {
      const source = await recorded(owner);
      const missing = { ...source.tape.initialConditions };
      const missingKey = Object.keys(owner.defaults)[0];
      assert(missingKey);
      delete missing[missingKey];
      const changed: TapeV2[] = [
        {
          ...source.tape,
          acceptedCheckpoint: {
            ...source.tape.acceptedCheckpoint,
            digest: `host:sha256:${"a".repeat(63)}`,
          },
        },
        {
          ...source.tape,
          acceptedCheckpoint: {
            ...source.tape.acceptedCheckpoint,
            digest: `host:sha256:${"A".repeat(64)}`,
          },
        },
        {
          ...source.tape,
          acceptedCheckpoint: {
            ...source.tape.acceptedCheckpoint,
            digest: `host:${"a".repeat(64)}`,
          },
        },
        { ...source.tape, seed: "1" as TapeV2["seed"] },
        { ...source.tape, initialConditions: missing },
        {
          ...source.tape,
          acceptedCheckpoint: { ...source.tape.acceptedCheckpoint, acceptedInputRevision: 1 },
        },
        {
          ...source.tape,
          modelIdentity: {
            ...source.tape.modelIdentity,
            artifactDigest: `host:sha256:${"f".repeat(64)}`,
          },
        },
        {
          ...source.tape,
          events: [
            {
              actionIndex: 1,
              commandClass: owner.commandClass,
              paramId: owner.legacyKey,
              value: owner.legacyValue,
            },
          ],
          acceptedCheckpoint: { ...source.tape.acceptedCheckpoint, acceptedActionIndex: 1 },
        },
      ];
      for (const tape of changed) {
        const lab = laboratory(owner);
        const before = lab.session.getSnapshot();
        const original = structuredClone(tape);
        expect((await restoreWorkerTape(lab.binding, lab.session, tape)).kind).toBe("not-restored");
        expect(lab.session.getSnapshot()).toBe(before);
        expect(lab.channels).toEqual([]);
        expect(tape).toEqual(original);
      }
    });

    test("a calculation superseded during asynchronous capture cannot become a saved checkpoint", async () => {
      const source = await recorded(owner);
      assert(source.binding.capture);
      const saving = source.binding.capture(source.session, source.accepted);
      const replacement = applyWorkerSettings(source.session, owner.defaults);
      expect((await saving).kind).toBe("unavailable");
      expect(await replacement).toEqual({ kind: "restored" });
      expect(source.session.acceptedParameters()).toEqual(owner.defaults);
    });
  });
}
