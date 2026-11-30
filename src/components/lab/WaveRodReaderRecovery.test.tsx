import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { act, type ReactElement, StrictMode, useCallback, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { evaluatorSources as rodSources } from "../../../scripts/generate-sr03.mjs";
import { evaluatorSources as waveSources } from "../../../scripts/generate-wave-description.mjs";
import { LQ01_DEFAULTS } from "../../experiments/lq01/definition.ts";
import { createLq01Session, type PreparedLq01Example } from "../../experiments/lq01/session.ts";
import { createLq01TapeBinding } from "../../experiments/lq01/tape.ts";
import { validateTapeV2 } from "../../experiments/permalink/schema.ts";
import {
  applyWorkerSettings,
  type WorkerTapeBinding,
  type WorkerTapeSession,
} from "../../experiments/permalink/workerSessionTape.ts";
import {
  installPredictPersistence,
  predictPersistence,
  REMEMBERS_NOTHING,
} from "../../experiments/predict/predictPersistence.ts";
import type { PredictionChoice } from "../../experiments/predict/predictState.ts";
import { encodeResult } from "../../experiments/results/codec.ts";
import { SR03_DEFAULTS } from "../../experiments/sr03/definition.ts";
import { createSr03Session, type PreparedSr03Example } from "../../experiments/sr03/session.ts";
import { createSr03TapeBinding } from "../../experiments/sr03/tape.ts";
import { checkpointJson } from "../../experiments/store/instanceCheckpoint.ts";
import { RetainedSessionProvider } from "../../experiments/store/retainedSession.tsx";
import {
  createSessionRetention,
  type SessionRetention,
} from "../../experiments/store/sessionRetention.ts";
import {
  type CompactWorkerReaderCheckpointArchive,
  createWorkerReaderCheckpointBinding,
  type WorkerReaderCheckpointArchive,
  workerReaderCheckpointDigest,
  workerReaderTapeJson,
} from "../../experiments/store/workerReaderCheckpoint.ts";
import type { LabReference } from "../../reader/stack/stackStore.ts";
import { TestLogger } from "../../testing/log/logger.ts";
import {
  createContainer,
  installDom,
  removeContainer,
  uninstallDom,
} from "../../testing/reactDom.ts";
import { createLq01Host } from "../../workers/host/lq01Host.ts";
import { createSr03Host } from "../../workers/host/sr03Host.ts";
import { evaluateLq01 } from "../../workers/operations/lq01.ts";
import { evaluateSr03 } from "../../workers/operations/sr03.ts";
import type { WorkerChannel } from "../../workers/scheduler/hostScheduler.ts";
import type { VerifiablePublication } from "../../workers/scheduler/verifiedChannel.ts";
import { RodSimultaneityLab } from "./RodSimultaneityLab.tsx";
import { WaveDescriptionLab } from "./WaveDescriptionLab.tsx";

type ExperimentId = "lq-01" | "sr-03";
type OwnerSession = ReturnType<typeof createLq01Session> | ReturnType<typeof createSr03Session>;
type LaboratoryCase = {
  id: ExperimentId;
  sourceDigest: string;
  settings: Readonly<Record<string, unknown>>;
  createSession(id: string, factory: () => WorkerChannel): OwnerSession;
  createTape(factory: () => WorkerChannel): WorkerTapeBinding;
  render(factory: () => WorkerChannel): ReactElement;
  outputId: string;
  expected: number;
  syncField: string;
  syncedValue: string;
  draftField: string;
  draftValue: string;
};
type RecordedTrial = Awaited<ReturnType<typeof record>>;
const instanceId = "reader-wave-rod-laboratory";
const cases = new Map<ExperimentId, LaboratoryCase>();
const originals = new Map<ExperimentId, RecordedTrial>();
const logger = new TestLogger("wave-rod-reader-recovery");
let root: Root;
let container: HTMLElement;
let cache: SessionRetention;
let reference: LabReference;
let reports: LabReference[];
let predictions: { labId: string; promptId: string; choice: PredictionChoice }[];
let previousPredictions: ReturnType<typeof predictPersistence>;
let frame = 0;

const placement = (id: ExperimentId) =>
  JSON.stringify(["/papers/reader-return/", "instrument-view", id, "s1-p1", "comparison"]);
const identity = (lab: LaboratoryCase) => ({
  experimentId: lab.id,
  instanceId,
  sourceDigest: lab.sourceDigest,
});

function selected(id: ExperimentId) {
  const lab = cases.get(id);
  const original = originals.get(id);
  assert(lab && original, "Both fixtures must come from completed production calculations.");
  return { lab, original };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** The actual owners and protocols run; this transport controls only result delivery timing. */
function laboratory(lab: LaboratoryCase, holdFirst = false) {
  const firstResult = deferred();
  const channels: { requests: number; disposed: boolean; release(): void }[] = [];
  const workerFactory = (): WorkerChannel => {
    let subscriber: ((message: unknown) => void) | null = null;
    let failed: (() => void) | null = null;
    let held = holdFirst && channels.length === 0;
    const waiting: (() => void)[] = [];
    const channel = {
      requests: 0,
      disposed: false,
      release() {
        held = false;
        for (const deliver of waiting.splice(0)) deliver();
      },
    };
    const send = (message: unknown) => {
      const listener = subscriber;
      const deliver = () => listener?.(structuredClone(message));
      if ((message as { messageKind?: string }).messageKind === "result") {
        firstResult.resolve();
        if (held) {
          waiting.push(deliver);
          return;
        }
      }
      deliver();
    };
    const host =
      lab.id === "lq-01"
        ? createLq01Host(send, lab.sourceDigest)
        : createSr03Host(send, lab.sourceDigest);
    channels.push(channel);
    return {
      send(message) {
        if ((message as { messageKind?: string }).messageKind === "request") channel.requests++;
        void host.receive(structuredClone(message)).catch(() => failed?.());
      },
      listen(onMessage, onError) {
        subscriber = onMessage;
        failed = onError;
        queueMicrotask(host.hello);
        return () => {
          subscriber = null;
          failed = null;
        };
      },
      dispose() {
        channel.disposed = true;
        host.dispose();
      },
    };
  };
  return { workerFactory, channels, firstResult: firstResult.promise };
}
type Laboratory = ReturnType<typeof laboratory>;

async function record(lab: LaboratoryCase) {
  const transport = laboratory(lab);
  const tape = lab.createTape(transport.workerFactory);
  const session = tape.createSession(`archived-${lab.id}`);
  try {
    const outcome = await applyWorkerSettings(session, lab.settings);
    assert(outcome.kind === "restored", JSON.stringify(outcome));
    const accepted = session.getSnapshot().accepted;
    const publication = session.acceptedPublication?.();
    assert(accepted && publication);
    const saved = await createWorkerReaderCheckpointBinding(tape).capture(
      session,
      identity(lab),
      placement(lab.id),
    );
    assert(saved, `${lab.id} must archive its actual completed scientific result.`);
    return {
      accepted,
      publication,
      reference: {
        experimentId: lab.id,
        instanceId: accepted.instanceId,
        runId: accepted.runId,
        modelIdentity: lab.sourceDigest,
        ...saved,
      } satisfies LabReference,
    };
  } finally {
    session.disconnect();
  }
}

beforeAll(async () => {
  const waveHash = createHash("sha256");
  for (const [path, source] of await waveSources())
    waveHash.update(`${path}\0${Buffer.byteLength(source)}\0`).update(source);
  const rodHash = createHash("sha256");
  for (const [path, source] of await rodSources())
    rodHash.update(`${path}\0${Buffer.byteLength(source)}\0`).update(source);
  // Custom endpoints expose a genuinely unapplied coordinate draft in the rod laboratory.
  const rodParameters = { ...SR03_DEFAULTS, endpointPairId: "custom" as const };
  const wave = await evaluateLq01(LQ01_DEFAULTS);
  const rod = await evaluateSr03(rodParameters);
  assert(wave.kind === "accepted" && rod.kind === "accepted");
  const waveExample: PreparedLq01Example = {
    sourceDigest: `source:sha256:${waveHash.digest("hex")}`,
    parameters: LQ01_DEFAULTS,
    results: wave.data.outputs.map(encodeResult),
    stepIndex: wave.data.stepIndex,
    simulationTime: wave.data.simulationTime,
  };
  const rodExample: PreparedSr03Example = {
    sourceDigest: `source:sha256:${rodHash.digest("hex")}`,
    parameters: rodParameters,
    results: rod.data.outputs.map(encodeResult),
    stepIndex: rod.data.stepIndex,
    simulationTime: rod.data.simulationTime,
  };
  cases.set("lq-01", {
    id: "lq-01",
    sourceDigest: waveExample.sourceDigest,
    settings: { ...LQ01_DEFAULTS, A2: 0.5, delta: Math.PI },
    createSession: (id, factory) => createLq01Session(id, waveExample, factory),
    createTape: (factory) => createLq01TapeBinding(waveExample, factory),
    render: (factory) => (
      <WaveDescriptionLab
        instanceId={instanceId}
        example={waveExample}
        workerFactory={factory}
        restoreFromLocation={false}
      />
    ),
    outputId: "centerIntensity",
    expected: 0.25,
    syncField: "a2",
    syncedValue: "0.5",
    draftField: "delta",
    draftValue: "0.9",
  });
  cases.set("sr-03", {
    id: "sr-03",
    sourceDigest: rodExample.sourceDigest,
    settings: { ...rodParameters, v: 0.8, customX2: 6 },
    createSession: (id, factory) => createSr03Session(id, rodExample, factory),
    createTape: (factory) => createSr03TapeBinding(rodExample, factory),
    render: (factory) => (
      <RodSimultaneityLab
        instanceId={instanceId}
        example={rodExample}
        workerFactory={factory}
        restoreFromLocation={false}
      />
    ),
    outputId: "rodLengthK",
    expected: 6,
    syncField: "v",
    syncedValue: "0.8",
    draftField: "x2",
    draftValue: "17",
  });
  for (const lab of cases.values()) originals.set(lab.id, await record(lab));
}, 30_000);

beforeEach(async () => {
  await installDom({ intersections: "visible" });
  previousPredictions = predictPersistence();
  predictions = [];
  installPredictPersistence({
    ...REMEMBERS_NOTHING,
    record: (labId, promptId, choice) => predictions.push({ labId, promptId, choice }),
  });
  container = createContainer();
  root = createRoot(container);
  cache = createSessionRetention({ maxIdleSessions: 0 });
  reports = [];
});
afterEach(async () => {
  await act(async () => root.unmount());
  cache.dispose();
  removeContainer(container);
  installPredictPersistence(previousPredictions);
  await uninstallDom();
});
afterAll(() => logger.flush());

function ReaderFrame({
  lab,
  transport,
  incoming,
}: {
  lab: LaboratoryCase;
  transport: Laboratory;
  incoming: LabReference;
}) {
  const [previous, setPrevious] = useState(incoming);
  const report = useCallback((value: LabReference) => {
    reference = value;
    reports.push(value);
    setPrevious(value);
  }, []);
  return (
    <RetainedSessionProvider
      cache={cache}
      placementKey={placement(lab.id)}
      instanceId={instanceId}
      previous={previous}
      onReference={report}
    >
      {lab.render(transport.workerFactory)}
    </RetainedSessionProvider>
  );
}

async function mount(lab: LaboratoryCase, transport: Laboratory, incoming: LabReference) {
  reference = incoming;
  window.history.replaceState({}, "", "/papers/reader-return/");
  await act(async () => {
    root.render(
      <StrictMode>
        <ReaderFrame key={++frame} lab={lab} transport={transport} incoming={incoming} />
      </StrictMode>,
    );
  });
}

function owner(lab: LaboratoryCase, transport: Laboratory) {
  const prepared = cache.prepare(placement(lab.id), identity(lab), (id) =>
    lab.createSession(id, transport.workerFactory),
  );
  assert(prepared.reused, "The page must retain its actual mounted scientific owner.");
  return prepared.session;
}

function page(lab: LaboratoryCase) {
  const element = container.querySelector<HTMLElement>(
    `.laboratory[data-instrument-id="${lab.id}"]`,
  );
  assert(element);
  return element;
}

function recovery(lab: LaboratoryCase) {
  const element = page(lab).querySelector<HTMLElement>("[data-worker-reader-recovery]");
  assert(element, "The saved comparison must have a visible recovery control.");
  return element;
}

function button(label: string) {
  const element = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  assert(element, `Missing mounted button: ${label}`);
  return element;
}

function field(lab: LaboratoryCase, suffix: string) {
  const element = page(lab).querySelector<HTMLInputElement>(`input[id$="-${suffix}"]`);
  assert(element, `Missing laboratory field: ${suffix}`);
  return element;
}

function output(lab: LaboratoryCase) {
  const element = page(lab).querySelector<HTMLElement>(`[data-output="${lab.outputId}"]`);
  assert(element, `Missing accepted output: ${lab.outputId}`);
  return element.textContent;
}

async function click(label: string) {
  await act(async () => button(label).click());
}

async function edit(lab: LaboratoryCase) {
  const input = field(lab, lab.draftField);
  // happy-dom has no trusted input events; invoke the actual mounted React change handler.
  const key = Object.keys(input).find((candidate) => candidate.startsWith("__reactProps$"));
  assert(key);
  const props = (input as unknown as Record<string, { onChange(event: unknown): void }>)[key];
  assert(props?.onChange);
  await act(async () => props.onChange({ target: { value: lab.draftValue } }));
}

async function until(ready: () => boolean) {
  const deadline = Date.now() + 10_000;
  while (!ready()) {
    assert(Date.now() < deadline, "The actual laboratory recovery did not finish.");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 2)));
  }
}

function scalar(publication: VerifiablePublication, id: string) {
  const result = publication.outputs.find((item) => item.quantityId === id);
  assert(result?.status === "value" && typeof result.value === "number");
  return result.value;
}

for (const id of ["lq-01", "sr-03"] as const) {
  describe(`${id} mounted scientific reader recovery`, () => {
    test("cold opening keeps the archive and shows only the inert worked example", async () => {
      const { lab, original } = selected(id);
      const transport = laboratory(lab);
      await mount(lab, transport, original.reference);
      const session = owner(lab, transport);
      expect(transport.channels).toHaveLength(0);
      expect(reports).toEqual([]);
      expect(reference).toBe(original.reference);
      expect(session.getSnapshot().accepted).toBe(session.getServerSnapshot().accepted);
      expect(session.acceptedPublication()).toBeNull();
      expect(page(lab).getAttribute("data-run-id")).not.toBe(original.accepted.runId);
      expect(recovery(lab).getAttribute("data-worker-reader-recovery")).toBe("ready");
      expect(button("Recalculate saved comparison").disabled).toBe(false);
    });

    test("explicit recovery verifies every output, updates the form, and survives owner eviction", async () => {
      const { lab, original } = selected(id);
      const transport = laboratory(lab);
      await mount(lab, transport, original.reference);
      const initialOutput = output(lab);
      await click("Recalculate saved comparison");
      await until(
        () =>
          recovery(lab).getAttribute("data-worker-reader-recovery") === "restored" &&
          reports.length > 0,
      );
      const session = owner(lab, transport);
      const accepted = session.getSnapshot().accepted;
      const publication = session.acceptedPublication();
      assert(accepted && publication);
      expect(scalar(publication, lab.outputId)).toBeCloseTo(lab.expected, 12);
      expect(publication.outputs.map(encodeResult)).toEqual(
        original.publication.outputs.map(encodeResult),
      );
      expect(accepted.parameters).toEqual(original.accepted.parameters);
      expect(accepted.instanceId).not.toBe(original.accepted.instanceId);
      expect(accepted.runId).not.toBe(original.accepted.runId);
      expect(page(lab).getAttribute("data-run-id")).toBe(accepted.runId);
      expect(field(lab, lab.syncField).value).toBe(lab.syncedValue);
      expect(output(lab)).not.toBe(initialOutput);
      expect(reference.instanceId).toBe(accepted.instanceId);
      expect(reference.runId).toBe(accepted.runId);
      const inspection = createWorkerReaderCheckpointBinding(
        lab.createTape(transport.workerFactory),
      ).inspect(reference, identity(lab), placement(id));
      expect(inspection.kind).toBe("checkpoint");
      expect(transport.channels.map((channel) => channel.requests)).toEqual([1, 1]);
      expect(transport.channels[0]?.disposed).toBe(true);
      const saved = reference;
      await act(async () => root.render(null));
      expect(cache.size()).toBe(0);
      const reportedBefore = reports.length;
      await mount(lab, transport, saved);
      expect(owner(lab, transport)).not.toBe(session);
      expect(owner(lab, transport).acceptedPublication()).toBeNull();
      expect(transport.channels).toHaveLength(2);
      expect(reports).toHaveLength(reportedBefore);
      expect(reference).toBe(saved);
      expect(recovery(lab).getAttribute("data-worker-reader-recovery")).toBe("ready");
      logger.log({
        testId: `${id}-verified-reader-recovery-and-eviction`,
        instrumentId: id,
        outcome: "passed",
        message:
          "Real numerical results survive explicit verification and a second cold reader opening.",
      });
    });

    test("newer unapplied entries and a private prediction survive recovery", async () => {
      const { lab, original } = selected(id);
      const transport = laboratory(lab, true);
      await mount(lab, transport, original.reference);
      const candidate = page(lab).querySelector<HTMLInputElement>(
        '[data-predict-prompt] input[type="radio"]',
      );
      assert(candidate, "The laboratory must offer its real prediction prompt.");
      await act(async () => candidate.click());
      const predicted = page(lab).querySelector("[data-predict-original]")?.textContent;
      assert(predicted);
      expect(predictions).toHaveLength(1);
      const savedPrediction = predictions[0];
      const session = owner(lab, transport);
      const before = session.getSnapshot().accepted;
      const initialOutput = output(lab);
      const originalField = field(lab, lab.syncField).value;
      await click("Recalculate saved comparison");
      await act(async () => transport.firstResult);
      await edit(lab);
      expect(session.getSnapshot().accepted).toBe(before);
      expect(output(lab)).toBe(initialOutput);
      expect(reference).toBe(original.reference);
      expect(reports).toEqual([]);
      await act(async () => transport.channels[0]?.release());
      await until(
        () =>
          recovery(lab).getAttribute("data-worker-reader-recovery") === "restored" &&
          reports.length > 0,
      );
      expect(session.getSnapshot().accepted?.parameters).toEqual(original.accepted.parameters);
      expect(session.acceptedPublication()?.outputs.map(encodeResult)).toEqual(
        original.publication.outputs.map(encodeResult),
      );
      expect(field(lab, lab.draftField).value).toBe(lab.draftValue);
      expect(field(lab, lab.syncField).value).toBe(originalField);
      expect(page(lab).textContent).toContain("Your newer entries are still in the form");
      expect(page(lab).querySelector("[data-predict-original]")?.textContent).toBe(predicted);
      expect(predictions).toEqual([savedPrediction]);
      expect(reference.compactTape).not.toContain('"predictions"');
      expect(reference.compactTape).not.toContain(savedPrediction?.promptId ?? "missing-prompt");
    });

    test("cancelling a private replay keeps the owner intact and permits a clean retry", async () => {
      const { lab, original } = selected(id);
      const transport = laboratory(lab, true);
      await mount(lab, transport, original.reference);
      const session = owner(lab, transport);
      const before = session.getSnapshot();
      await click("Recalculate saved comparison");
      await act(async () => transport.firstResult);
      expect(recovery(lab).getAttribute("data-worker-reader-recovery")).toBe("restoring");
      await click("Cancel recovery");
      expect(session.getSnapshot()).toBe(before);
      expect(reference).toBe(original.reference);
      expect(reports).toEqual([]);
      expect(transport.channels[0]?.disposed).toBe(true);
      await act(async () => transport.channels[0]?.release());
      expect(session.getSnapshot()).toBe(before);
      await click("Recalculate saved comparison");
      await until(() => recovery(lab).getAttribute("data-worker-reader-recovery") === "restored");
      expect(session.acceptedPublication()?.outputs.map(encodeResult)).toEqual(
        original.publication.outputs.map(encodeResult),
      );
      expect(transport.channels.map((channel) => channel.requests)).toEqual([1, 1, 1]);
      expect(transport.channels[1]?.disposed).toBe(true);
    });

    test("a forged scientific result is refused even with a valid outer archive checksum", async () => {
      const { lab, original } = selected(id);
      const archive = JSON.parse(original.reference.compactTape) as
        | WorkerReaderCheckpointArchive
        | CompactWorkerReaderCheckpointArchive;
      const tape =
        archive.workerReaderCheckpointVersion === 2
          ? validateTapeV2(JSON.parse(archive.tape))
          : archive.tape;
      const changed = {
        ...tape,
        acceptedCheckpoint: {
          ...tape.acceptedCheckpoint,
          digest: `host:sha256:${"0".repeat(64)}`,
        },
      };
      const forgedArchive =
        archive.workerReaderCheckpointVersion === 2
          ? { ...archive, tape: workerReaderTapeJson(changed) }
          : { ...archive, tape: changed };
      const forged = {
        ...original.reference,
        compactTape: checkpointJson(forgedArchive),
        checkpointDigest: workerReaderCheckpointDigest(forgedArchive),
      };
      const transport = laboratory(lab);
      await mount(lab, transport, forged);
      const session: WorkerTapeSession = owner(lab, transport);
      const before = session.getSnapshot();
      expect(recovery(lab).getAttribute("data-worker-reader-recovery")).toBe("ready");
      await click("Recalculate saved comparison");
      await until(
        () => recovery(lab).getAttribute("data-worker-reader-recovery") === "not-restored",
      );
      expect(session.getSnapshot()).toBe(before);
      expect(session.acceptedPublication?.()).toBeNull();
      expect(reference).toBe(forged);
      expect(reports).toEqual([]);
      expect(transport.channels).toHaveLength(1);
      expect(transport.channels[0]?.disposed).toBe(true);
      expect(button("Recalculate saved comparison").disabled).toBe(false);
    });

    test("a changed source refuses recovery before any worker is created", async () => {
      const { lab, original } = selected(id);
      const incompatible = {
        ...original.reference,
        modelIdentity: `source:sha256:${"0".repeat(64)}`,
      };
      const transport = laboratory(lab);
      await mount(lab, transport, incompatible);
      const before = owner(lab, transport).getSnapshot();
      expect(recovery(lab).getAttribute("data-worker-reader-recovery")).toBe("not-restored");
      expect(recovery(lab).textContent).toContain("source has changed");
      expect(button("Recalculate saved comparison").disabled).toBe(true);
      await click("Recalculate saved comparison");
      expect(transport.channels).toHaveLength(0);
      expect(owner(lab, transport).getSnapshot()).toBe(before);
      expect(reference).toBe(incompatible);
      expect(reports).toEqual([]);
    });
  });
}
