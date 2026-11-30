import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act, StrictMode, useCallback, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createBm01Session } from "../../experiments/bm01/session.ts";
import { verifyBm01ScientificCheckpoint } from "../../experiments/bm01/tapeCheckpoint.ts";
import { applyWorkerSettings } from "../../experiments/permalink/workerSessionTape.ts";
import {
  installPredictPersistence,
  predictPersistence,
  REMEMBERS_NOTHING,
} from "../../experiments/predict/predictPersistence.ts";
import { RetainedSessionProvider } from "../../experiments/store/retainedSession.tsx";
import {
  createSessionRetention,
  type SessionRetention,
} from "../../experiments/store/sessionRetention.ts";
import { createWorkerReaderCheckpointBinding } from "../../experiments/store/workerReaderCheckpoint.ts";
import Bm01ClarificationView from "../../experiments/views/bm01View.tsx";
import type { LabReference } from "../../reader/stack/stackStore.ts";
import {
  type Bm01ReplayFixture,
  bm01Laboratory,
  bm01ReplayFixture,
} from "../../testing/bm01ReplayHarness.ts";
import { TestLogger } from "../../testing/log/logger.ts";
import {
  createContainer,
  installDom,
  removeContainer,
  uninstallDom,
} from "../../testing/reactDom.ts";

let fixture: Bm01ReplayFixture;
let root: Root;
let container: HTMLElement;
let cache: SessionRetention;
let previousPredictions: ReturnType<typeof predictPersistence>;
let workerDescriptor: PropertyDescriptor | undefined;
let reference: LabReference | null;
let reports: LabReference[];
let frame = 0;
const placement = '["/papers/brownian-motion/","instrument-view","bm-01","s5-p1","try-tracer"]';
const instanceId = "reader-tracer-ensemble";
const identity = () => ({ experimentId: "bm-01", instanceId, sourceDigest: fixture.sourceDigest });
const logger = new TestLogger("tracer-reader-recovery");
type Laboratory = ReturnType<typeof bm01Laboratory>;

beforeAll(async () => {
  fixture = await bm01ReplayFixture();
}, 30_000);
beforeEach(async () => {
  await installDom({ intersections: "visible" });
  previousPredictions = predictPersistence();
  installPredictPersistence(REMEMBERS_NOTHING);
  workerDescriptor = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  container = createContainer();
  root = createRoot(container);
  cache = createSessionRetention({ maxIdleSessions: 0 });
  reference = null;
  reports = [];
});
afterEach(async () => {
  await act(async () => root.unmount());
  cache.dispose();
  if (workerDescriptor) Object.defineProperty(globalThis, "Worker", workerDescriptor);
  else Reflect.deleteProperty(globalThis, "Worker");
  removeContainer(container);
  installPredictPersistence(previousPredictions);
  await uninstallDom();
});
afterAll(() => logger.flush());

/** Keep the production browser adapter and reader view; only transport runs in this process. */
function installWorker(lab: Laboratory) {
  class InProcessWorker extends EventTarget {
    private readonly channel = lab.factory();
    private readonly stop: () => void;
    constructor() {
      super();
      this.stop = this.channel.listen(
        (message) => this.dispatchEvent(new MessageEvent("message", { data: message })),
        () => this.dispatchEvent(new Event("error")),
      );
    }
    postMessage(message: unknown) {
      this.channel.send(message);
    }
    terminate() {
      this.stop();
      this.channel.dispose();
    }
  }
  Object.defineProperty(globalThis, "Worker", { configurable: true, value: InProcessWorker });
}

function ReaderFrame({ incoming }: { incoming: LabReference | null }) {
  const [previous, setPrevious] = useState(incoming);
  const report = useCallback((value: LabReference) => {
    reference = value;
    reports.push(value);
    setPrevious(value);
  }, []);
  return (
    <RetainedSessionProvider
      cache={cache}
      placementKey={placement}
      instanceId={instanceId}
      previous={previous}
      onReference={report}
    >
      <Bm01ClarificationView instanceId={instanceId} mode={null} presentation="standard" />
    </RetainedSessionProvider>
  );
}

async function mount(lab: Laboratory, incoming: LabReference | null) {
  reference = incoming;
  installWorker(lab);
  window.history.replaceState({}, "", "/papers/brownian-motion/");
  await act(async () => {
    root.render(
      <StrictMode>
        <ReaderFrame key={++frame} incoming={incoming} />
      </StrictMode>,
    );
  });
}

function owner(lab: Laboratory) {
  const retained = cache.prepare(placement, identity(), (id) =>
    createBm01Session(id, fixture.example, lab.factory),
  );
  assert(retained.reused, "The production reader view must retain its mounted tracer owner.");
  return retained.session;
}

async function recorded() {
  const lab = bm01Laboratory(fixture);
  try {
    const outcome = await applyWorkerSettings(lab.session, {
      ...fixture.example.parameters,
      seed: "9007199254740993",
      a: 2e-6,
      interval: 0.5,
    });
    assert(outcome.kind === "restored", JSON.stringify(outcome));
    const accepted = lab.session.getSnapshot().accepted;
    assert(accepted);
    const archive = await createWorkerReaderCheckpointBinding(lab.binding).capture(
      lab.session,
      identity(),
      placement,
    );
    assert(archive, "The real tracer calculation must produce a scientific reader record.");
    const saved: LabReference = {
      experimentId: "bm-01",
      instanceId: accepted.instanceId,
      runId: accepted.runId,
      modelIdentity: fixture.sourceDigest,
      ...archive,
    };
    return { saved, accepted };
  } finally {
    lab.session.disconnect();
  }
}

function recovery() {
  const element = container.querySelector<HTMLElement>("[data-worker-reader-recovery]");
  assert(element, "The real tracer laboratory must expose the saved comparison.");
  return element;
}

function field(name: string) {
  const element = container.querySelector<HTMLInputElement | HTMLSelectElement>(
    `.laboratory form [name="${name}"]`,
  );
  assert(element, `The tracer laboratory must expose ${name}.`);
  return element;
}

async function click(label: string) {
  const element = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) => button.textContent?.trim() === label,
  );
  assert(element, `The mounted tracer laboratory must offer ${label}.`);
  await act(async () => element.click());
}

async function change(input: Element, value: string) {
  const key = Object.keys(input).find((candidate) => candidate.startsWith("__reactProps$"));
  assert(key);
  const props = (input as unknown as Record<string, { onChange(event: unknown): void }>)[key];
  assert(props?.onChange);
  await act(async () => props.onChange({ target: { value } }));
}

async function until(predicate: () => boolean) {
  const deadline = Date.now() + 10_000;
  while (!predicate()) {
    assert(Date.now() < deadline, "The real tracer recovery did not finish.");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 2)));
  }
}

describe("the real tracer clarification preserves and recovers accepted paths", () => {
  test("the reader view archives a new trial and verifies every recorded path after eviction", async () => {
    const lab = bm01Laboratory(fixture);
    await mount(lab, null);
    expect(lab.channels).toHaveLength(0);
    await change(field("M"), "4");
    await change(field("H"), "1");
    await change(field("seed"), "18446744073709551615");
    await change(field("a"), "2");
    await click("Apply trial settings");
    await until(() => Boolean(reference?.compactTape));
    const original = owner(lab).getSnapshot().accepted;
    const saved = reference;
    assert(original && saved?.compactTape);
    expect(original.parameters.seed).toBe("18446744073709551615");
    const inspected = createWorkerReaderCheckpointBinding(lab.binding).inspect(
      saved,
      identity(),
      placement,
    );
    assert(inspected.kind === "checkpoint");
    expect(inspected.tape.predictions).toBeUndefined();
    await act(async () => root.render(null));
    expect(cache.size()).toBe(0);
    expect(lab.channels[0]?.disposed).toBe(true);
    const priorReports = reports.length;
    await mount(lab, saved);
    const session = owner(lab);
    expect(lab.channels).toHaveLength(1);
    expect(reports).toHaveLength(priorReports);
    expect(reference).toBe(saved);
    expect(session.acceptedPublication()).toBeNull();
    expect(field("a").value).toBe("0.5");
    await click("Recalculate saved comparison");
    await until(() => recovery().getAttribute("data-worker-reader-recovery") === "restored");
    const restored = session.getSnapshot().accepted;
    const publication = session.acceptedPublication();
    assert(restored && publication);
    expect(restored.parameters).toEqual(original.parameters);
    expect(
      await verifyBm01ScientificCheckpoint(inspected.tape, publication, fixture.sourceDigest),
    ).toBeNull();
    expect(restored.instanceId).not.toBe(original.instanceId);
    expect(restored.runId).not.toBe(original.runId);
    expect(field("a").value).toBe("2");
    expect(field("seed").value).toBe("18446744073709551615");
    await until(() => reference?.runId === restored.runId);
    expect(reference?.compactTape).not.toBe("");
    logger.log({
      testId: "real-tracer-view-eviction-and-verified-paths",
      beadId: "am-read-return-stack-oxa",
      instrumentId: "bm-01",
      outcome: "passed",
      message:
        "The production clarification and browser adapter preserve a full-seed accepted trial through reader eviction, then explicitly verify its paths and scalar outputs with a fresh owner.",
    });
  });

  test("a newer private draft and prediction survive recovery through the externally owned session", async () => {
    const { saved, accepted } = await recorded();
    const lab = bm01Laboratory(fixture, { hold: (index) => index === 0 });
    await mount(lab, saved);
    const session = owner(lab);
    const before = session.getSnapshot().accepted;
    await click("Recalculate saved comparison");
    await act(async () => (await lab.channel(0)).result);
    await change(field("a"), "9");
    const choice = container.querySelector<HTMLInputElement>(
      "[data-predict-prompt] input[type=radio]",
    );
    assert(choice, "The actual tracer prompt must offer a private candidate.");
    await change(choice, choice.value);
    const prediction = container.querySelector("[data-predict-original]")?.textContent;
    assert(prediction, "The reader's choice must be visible before recovery completes.");
    expect(session.getSnapshot().accepted).toBe(before);
    expect(reference).toBe(saved);
    await act(async () => lab.channels[0]?.release());
    await until(() => recovery().getAttribute("data-worker-reader-recovery") === "restored");
    expect(session.getSnapshot().accepted?.parameters).toEqual(accepted.parameters);
    expect(field("a").value).toBe("9");
    expect(container.querySelector("[data-predict-original]")?.textContent).toBe(prediction);
    expect(container.textContent).toContain("Your newer entries are still in the form");
    await until(() => reference?.runId === session.getSnapshot().accepted?.runId);
    assert(reference);
    const inspected = createWorkerReaderCheckpointBinding(lab.binding).inspect(
      reference,
      identity(),
      placement,
    );
    assert(inspected.kind === "checkpoint");
    expect(inspected.tape.predictions).toBeUndefined();
  });

  test("cancelling recovery disposes the private worker and keeps the incoming record", async () => {
    const { saved } = await recorded();
    const lab = bm01Laboratory(fixture, { hold: (index) => index === 0 });
    await mount(lab, saved);
    const session = owner(lab);
    const before = session.getSnapshot().accepted;
    await click("Recalculate saved comparison");
    await act(async () => (await lab.channel(0)).result);
    await click("Cancel recovery");
    expect(lab.channels[0]?.disposed).toBe(true);
    await act(async () => lab.channels[0]?.release());
    expect(session.getSnapshot().accepted).toBe(before);
    expect(reference).toBe(saved);
    expect(reports).toEqual([]);
    expect(recovery().textContent).toContain("Recovery cancelled");
  });

  test("an incompatible model is reported without a worker or loss of the saved trial", async () => {
    const { saved } = await recorded();
    const incompatible = { ...saved, modelIdentity: `source:sha256:${"0".repeat(64)}` };
    const lab = bm01Laboratory(fixture);
    await mount(lab, incompatible);
    expect(lab.channels).toHaveLength(0);
    expect(reports).toEqual([]);
    expect(reference).toBe(incompatible);
    expect(recovery().getAttribute("data-worker-reader-recovery")).toBe("not-restored");
    expect(recovery().querySelector("button")?.disabled).toBe(true);
    expect(recovery().textContent).toContain("source has changed");
  });
});
