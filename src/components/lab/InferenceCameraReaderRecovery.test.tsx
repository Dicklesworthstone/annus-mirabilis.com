import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { act, type ReactElement, StrictMode, useCallback, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { evaluatorSources } from "../../../scripts/generate-lab.mjs";
import { BM07_DEFAULTS } from "../../experiments/bm07/definition.ts";
import { createBm07Session, type PreparedBm07Example } from "../../experiments/bm07/session.ts";
import { createBm07TapeBinding } from "../../experiments/bm07/tape.ts";
import { BM08_DEFAULTS } from "../../experiments/bm08/definition.ts";
import { createBm08Session, type PreparedBm08Example } from "../../experiments/bm08/session.ts";
import { createBm08TapeBinding } from "../../experiments/bm08/tape.ts";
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
import { encodeResult } from "../../experiments/results/codec.ts";
import { MAX_READER_CHECKPOINT_BYTES } from "../../experiments/store/checkpointLimits.ts";
import type { AcceptedSnapshot, ExperimentView } from "../../experiments/store/instanceStore.ts";
import { RetainedSessionProvider } from "../../experiments/store/retainedSession.tsx";
import {
  createSessionRetention,
  type SessionRetention,
} from "../../experiments/store/sessionRetention.ts";
import { createWorkerReaderCheckpointBinding } from "../../experiments/store/workerReaderCheckpoint.ts";
import type { LabReference } from "../../reader/stack/stackStore.ts";
import {
  createContainer,
  installDom,
  removeContainer,
  uninstallDom,
} from "../../testing/reactDom.ts";
import { createBm07Host } from "../../workers/host/bm07Host.ts";
import { createBm08Host } from "../../workers/host/bm08Host.ts";
import { createBm07Recording, measureBm07 } from "../../workers/operations/bm07.ts";
import { createBm08Recording, measureBm08 } from "../../workers/operations/bm08.ts";
import type { WorkerChannel } from "../../workers/scheduler/hostScheduler.ts";
import type { VerifiablePublication } from "../../workers/scheduler/verifiedChannel.ts";
import { CameraLab } from "./CameraLab.tsx";
import { InferenceLab } from "./InferenceLab.tsx";

type ExperimentId = "bm-07" | "bm-08";
type Session = WorkerTapeSession & { getServerSnapshot(): ExperimentView };
type LaboratoryCase = {
  id: ExperimentId;
  sourceDigest: string;
  settings: Readonly<Record<string, unknown>>;
  createSession(id: string, factory: () => WorkerChannel): Session;
  createTape(factory: () => WorkerChannel): WorkerTapeBinding;
  render(factory: () => WorkerChannel): ReactElement;
  outputId: string;
  submitLabel: string;
};
type RecordedTrial = {
  reference: LabReference;
  accepted: AcceptedSnapshot;
  publication: VerifiablePublication;
};

const instanceId = "reader-observation-laboratory";
const cases = new Map<ExperimentId, LaboratoryCase>();
const originals = new Map<ExperimentId, RecordedTrial>();
let root: Root;
let container: HTMLElement;
let cache: SessionRetention;
let previousPredictions: ReturnType<typeof predictPersistence>;
let reference: LabReference;
let reports: LabReference[];

const placement = (id: ExperimentId) =>
  JSON.stringify(["/papers/brownian-motion/", "instrument-view", id, "s5-p2", "infer"]);
const identity = (lab: LaboratoryCase) => ({
  experimentId: lab.id,
  instanceId,
  sourceDigest: lab.sourceDigest,
});

function selected(id: ExperimentId) {
  const lab = cases.get(id);
  const original = originals.get(id);
  assert(lab && original, "Both laboratory fixtures must use completed production calculations.");
  return { lab, original };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Real protocol and numerical owners; only delivery timing is controlled by this test. */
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
      lab.id === "bm-07"
        ? createBm07Host(send, lab.sourceDigest)
        : createBm08Host(send, lab.sourceDigest);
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

async function record(lab: LaboratoryCase): Promise<RecordedTrial> {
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
    assert(saved, `${lab.id} must archive its entire random-stream recording within the budget.`);
    return {
      accepted,
      publication,
      reference: {
        experimentId: lab.id,
        instanceId: accepted.instanceId,
        runId: accepted.runId,
        modelIdentity: lab.sourceDigest,
        ...saved,
      },
    };
  } finally {
    session.disconnect();
  }
}

beforeAll(async () => {
  const hash = createHash("sha256");
  for (const [path, source] of await evaluatorSources())
    hash.update(`${path}\0${Buffer.byteLength(source)}\0`).update(source);
  const sourceDigest = `source:sha256:${hash.digest("hex")}`;
  const options = { yieldControl: async () => {} };
  const inferenceRecording = await createBm07Recording(BM07_DEFAULTS, options);
  const cameraRecording = await createBm08Recording(BM08_DEFAULTS, options);
  assert(inferenceRecording.kind === "accepted" && cameraRecording.kind === "accepted");
  const inference = await measureBm07(inferenceRecording.data, BM07_DEFAULTS, false, options);
  const camera = await measureBm08(cameraRecording.data, BM08_DEFAULTS, false, options);
  assert(inference.kind === "accepted" && camera.kind === "accepted");
  const inferenceExample: PreparedBm07Example = {
    sourceDigest,
    parameters: BM07_DEFAULTS,
    results: inference.data.outputs.map(encodeResult),
    stepIndex: inference.data.stepIndex,
    simulationTime: inference.data.simulationTime,
  };
  const cameraExample: PreparedBm08Example = {
    sourceDigest,
    parameters: BM08_DEFAULTS,
    results: camera.data.outputs.map(encodeResult),
    stepIndex: camera.data.stepIndex,
    simulationTime: camera.data.simulationTime,
  };
  cases.set("bm-07", {
    id: "bm-07",
    sourceDigest,
    settings: { ...BM07_DEFAULTS, seed: "9007199254740993", M: 24, radiusKnown: true },
    createSession: (id, factory) => createBm07Session(id, inferenceExample, factory),
    createTape: (factory) => createBm07TapeBinding(inferenceExample, factory),
    render: (factory) => (
      <InferenceLab
        instanceId={instanceId}
        example={inferenceExample}
        workerFactory={factory}
        restoreFromLocation={false}
        readings={false}
      />
    ),
    outputId: "diffusionCoefficientEstimate",
    submitLabel: "Apply inference settings",
  });
  cases.set("bm-08", {
    id: "bm-08",
    sourceDigest,
    settings: {
      ...BM08_DEFAULTS,
      seed: "9007199254740993",
      noiseSeed: "9007199254740995",
      clickSeed: "18446744073709551615",
      M: 24,
      exposure: 0.25,
      sigma: 0.3e-6,
    },
    createSession: (id, factory) => createBm08Session(id, cameraExample, factory),
    createTape: (factory) => createBm08TapeBinding(cameraExample, factory),
    render: (factory) => (
      <CameraLab
        instanceId={instanceId}
        example={cameraExample}
        workerFactory={factory}
        restoreFromLocation={false}
        readings={false}
      />
    ),
    outputId: "naiveD",
    submitLabel: "Apply camera settings",
  });
  for (const lab of cases.values()) originals.set(lab.id, await record(lab));
}, 30_000);

beforeEach(async () => {
  await installDom({ intersections: "visible" });
  previousPredictions = predictPersistence();
  installPredictPersistence(REMEMBERS_NOTHING);
  container = createContainer();
  root = createRoot(container);
  cache = createSessionRetention({ maxIdleSessions: 0 });
  reports = [];
  window.history.replaceState({}, "", "/papers/brownian-motion/");
});
afterEach(async () => {
  await act(async () => root.unmount());
  cache.dispose();
  removeContainer(container);
  installPredictPersistence(previousPredictions);
  await uninstallDom();
});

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
  const report = useCallback((next: LabReference) => {
    reference = next;
    reports.push(next);
    setPrevious(next);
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
  await act(async () => {
    root.render(
      <StrictMode>
        <ReaderFrame lab={lab} transport={transport} incoming={incoming} />
      </StrictMode>,
    );
  });
  const prepared = cache.prepare(placement(lab.id), identity(lab), (id) =>
    lab.createSession(id, transport.workerFactory),
  );
  assert(prepared.reused, "The test must inspect the actual mounted laboratory owner.");
  return prepared.session;
}

function recovery() {
  const element = container.querySelector<HTMLElement>("[data-worker-reader-recovery]");
  assert(element, "The actual laboratory must expose its saved comparison.");
  return element;
}
function button(label: string) {
  const element = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  assert(element, `Missing mounted button: ${label}`);
  return element;
}
function field(name: string) {
  const input = container.querySelector<HTMLInputElement>(`form input[name="${name}"]`);
  assert(input, `Missing real laboratory field: ${name}`);
  return input;
}
function output(lab: LaboratoryCase) {
  const element = container.querySelector<HTMLElement>(`[data-output="${lab.outputId}"]`);
  assert(element, `The mounted laboratory must display ${lab.outputId}.`);
  return element.textContent;
}
async function click(label: string) {
  await act(async () => button(label).click());
}
async function change(input: HTMLInputElement, value: string) {
  // happy-dom has no trusted input events; drive the actual mounted React handler.
  const key = Object.keys(input).find((candidate) => candidate.startsWith("__reactProps$"));
  assert(key);
  const props = (input as unknown as Record<string, { onChange(event: unknown): void }>)[key];
  assert(props?.onChange);
  await act(async () => props.onChange({ target: { value } }));
}
async function until(ready: () => boolean) {
  const deadline = Date.now() + 10_000;
  while (!ready()) {
    assert(Date.now() < deadline, "The real laboratory recovery must finish within its budget.");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 2)));
  }
}

for (const id of ["bm-07", "bm-08"] as const) {
  describe(`${id} reader comparison recovery with the production observation owner`, () => {
    test("cold open keeps every stream position in a bounded archive and starts no worker", async () => {
      const { lab, original } = selected(id);
      const transport = laboratory(lab);
      const session = await mount(lab, transport, original.reference);
      const binding = createWorkerReaderCheckpointBinding(lab.createTape(transport.workerFactory));
      const inspected = binding.inspect(original.reference, identity(lab), placement(id));
      assert(inspected.kind === "checkpoint");
      const positions = inspected.tape.acceptedCheckpoint.scientificState?.streamPositions;
      assert(positions?.length, "The recovered tape must retain its scientific stream positions.");
      if (id === "bm-07") expect(positions.length).toBeGreaterThan(4096);
      else {
        expect(positions.some((position) => BigInt(position.index) > 4096n)).toBe(true);
        expect(
          new Set(positions.map((position) => position.allocationId)).size,
        ).toBeGreaterThanOrEqual(3);
      }
      expect(inspected.tape.predictions).toBeUndefined();
      expect(original.reference.compactTape.length).toBeLessThan(MAX_READER_CHECKPOINT_BYTES);
      expect(transport.channels).toEqual([]);
      expect(session.getSnapshot().accepted).toBe(session.getServerSnapshot().accepted);
      expect(session.acceptedPublication?.()).toBeNull();
      expect(reference).toBe(original.reference);
      expect(reports).toEqual([]);
      expect(field("M").value).not.toBe("24");
      expect(recovery().getAttribute("data-worker-reader-recovery")).toBe("ready");
      expect(button("Recalculate saved comparison").disabled).toBe(false);
      expect(recovery().closest("[data-predict-response]")).toBeNull();
    });

    test("explicit recovery reproduces observations, estimates and full-width seeds in a new run", async () => {
      const { lab, original } = selected(id);
      const transport = laboratory(lab);
      const session = await mount(lab, transport, original.reference);
      const initialOutput = output(lab);
      await click("Recalculate saved comparison");
      await until(
        () =>
          recovery().getAttribute("data-worker-reader-recovery") === "restored" &&
          reports.length > 0,
      );
      const accepted = session.getSnapshot().accepted;
      const publication = session.acceptedPublication?.();
      assert(accepted && publication);
      expect(accepted.parameters).toEqual(original.accepted.parameters);
      expect(publication.outputs.map(encodeResult)).toEqual(
        original.publication.outputs.map(encodeResult),
      );
      expect(publication.recordingCheckpoint).toEqual(original.publication.recordingCheckpoint);
      expect(accepted.instanceId).not.toBe(original.accepted.instanceId);
      expect(accepted.runId).not.toBe(original.accepted.runId);
      expect(reference.instanceId).toBe(accepted.instanceId);
      expect(reference.runId).toBe(accepted.runId);
      expect(field("M").value).toBe("24");
      expect(field("seed").value).toBe("9007199254740993");
      if (id === "bm-08") {
        expect(field("noiseSeed").value).toBe("9007199254740995");
        expect(field("clickSeed").value).toBe("18446744073709551615");
      }
      expect(output(lab)).not.toBe(initialOutput);
      expect(transport.channels.map((channel) => channel.requests)).toEqual([1, 1]);
      expect(transport.channels[0]?.disposed).toBe(true);
      const binding = createWorkerReaderCheckpointBinding(lab.createTape(transport.workerFactory));
      const inspected = binding.inspect(reference, identity(lab), placement(id));
      assert(inspected.kind === "checkpoint");
      expect(await binding.tape.scientificReplay?.verify(inspected.tape, publication)).toBeNull();
    });

    test("newer form entries and private prediction survive verification of the saved result", async () => {
      const { lab, original } = selected(id);
      const transport = laboratory(lab, true);
      const session = await mount(lab, transport, original.reference);
      const before = session.getSnapshot().accepted;
      const initialOutput = output(lab);
      await click("Recalculate saved comparison");
      await act(async () => transport.firstResult);
      await change(field("M"), "16");
      const choice = container.querySelector<HTMLInputElement>(
        '[data-predict-prompt] input[type="radio"][name$="-candidate"]',
      );
      assert(choice, "The actual prediction panel must offer a private reader choice.");
      await change(choice, choice.value);
      const prediction = container.querySelector("[data-predict-original]")?.textContent;
      assert(prediction, "The private prediction must be recorded before recovery finishes.");
      expect(recovery().getAttribute("data-worker-reader-recovery")).toBe("restoring");
      expect(session.getSnapshot().accepted).toBe(before);
      expect(output(lab)).toBe(initialOutput);
      expect(reports).toEqual([]);
      expect(reference).toBe(original.reference);
      await act(async () => transport.channels[0]?.release());
      await until(() => recovery().getAttribute("data-worker-reader-recovery") === "restored");
      expect(session.getSnapshot().accepted?.parameters).toEqual(original.accepted.parameters);
      expect(field("M").value).toBe("16");
      expect(container.querySelector("[data-predict-original]")?.textContent).toBe(prediction);
      expect(container.textContent).toContain("Your newer entries are still in the form");
      expect(output(lab)).not.toBe(initialOutput);
      await click(lab.submitLabel);
      await until(() => session.getSnapshot().accepted?.parameters.M === 16);
      expect(field("M").value).toBe("16");
      expect(session.getSnapshot().accepted?.parameters.seed).toBe("1905");
      expect(container.querySelector("[data-predict-original]")?.textContent).toBe(prediction);
    });

    test("cancelling verification preserves the current result and permits an explicit retry", async () => {
      const { lab, original } = selected(id);
      const transport = laboratory(lab, true);
      const session = await mount(lab, transport, original.reference);
      const before = session.getSnapshot().accepted;
      await click("Recalculate saved comparison");
      await act(async () => transport.firstResult);
      await click("Cancel recovery");
      await act(async () => transport.channels[0]?.release());
      expect(session.getSnapshot().accepted).toBe(before);
      expect(session.acceptedPublication?.()).toBeNull();
      expect(reference).toBe(original.reference);
      expect(reports).toEqual([]);
      expect(recovery().getAttribute("data-worker-reader-recovery")).toBe("ready");
      expect(recovery().textContent).toContain("Recovery cancelled");
      await click("Recalculate saved comparison");
      await until(() => recovery().getAttribute("data-worker-reader-recovery") === "restored");
      expect(session.getSnapshot().accepted?.parameters).toEqual(original.accepted.parameters);
      expect(transport.channels[0]?.disposed).toBe(true);
    });

    test("a mismatched saved source keeps the archive and refuses recovery before any worker starts", async () => {
      const { lab, original } = selected(id);
      const transport = laboratory(lab);
      const incompatible = {
        ...original.reference,
        modelIdentity: `source:sha256:${"f".repeat(64)}`,
      };
      const session = await mount(lab, transport, incompatible);
      expect(transport.channels).toEqual([]);
      expect(session.getSnapshot().accepted).toBe(session.getServerSnapshot().accepted);
      expect(reference).toBe(incompatible);
      expect(reports).toEqual([]);
      expect(recovery().getAttribute("data-worker-reader-recovery")).toBe("not-restored");
      expect(recovery().textContent).toContain("source has changed");
      expect(button("Recalculate saved comparison").disabled).toBe(true);
    });
  });
}
