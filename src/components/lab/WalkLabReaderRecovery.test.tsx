import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act, StrictMode, useCallback, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createBm05Session } from "../../experiments/bm05/session.ts";
import { verifyBm05ScientificCheckpoint } from "../../experiments/bm05/tapeCheckpoint.ts";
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
import type { LabReference } from "../../reader/stack/stackStore.ts";
import {
  type Bm05ReplayFixture,
  bm05Laboratory,
  bm05ReplayFixture,
} from "../../testing/bm05ReplayHarness.ts";
import { TestLogger } from "../../testing/log/logger.ts";
import {
  createContainer,
  installDom,
  removeContainer,
  uninstallDom,
} from "../../testing/reactDom.ts";
import { WalkLab } from "./WalkLab.tsx";

let fixture: Bm05ReplayFixture;
let root: Root;
let container: HTMLElement;
let cache: SessionRetention;
let previousPredictions: ReturnType<typeof predictPersistence>;
let reference: LabReference | null;
let reports: LabReference[];
let frame = 0;
const placement = '["/papers/brownian-motion/","instrument-view","bm-05","s4-p3","try-walk"]';
const instanceId = "reader-independent-walk";
const identity = () => ({
  experimentId: "bm-05",
  instanceId,
  sourceDigest: fixture.sourceDigest,
});
const logger = new TestLogger("walk-reader-recovery");
type Laboratory = ReturnType<typeof bm05Laboratory>;

beforeAll(async () => {
  fixture = await bm05ReplayFixture();
}, 30_000);
beforeEach(async () => {
  await installDom({ intersections: "visible" });
  previousPredictions = predictPersistence();
  installPredictPersistence(REMEMBERS_NOTHING);
  container = createContainer();
  root = createRoot(container);
  cache = createSessionRetention({ maxIdleSessions: 0 });
  reports = [];
  reference = null;
});
afterEach(async () => {
  await act(async () => root.unmount());
  cache.dispose();
  removeContainer(container);
  installPredictPersistence(previousPredictions);
  await uninstallDom();
});
afterAll(() => logger.flush());

function ReaderFrame({ lab, incoming }: { lab: Laboratory; incoming: LabReference | null }) {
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
      <WalkLab
        instanceId={instanceId}
        restoreFromLocation={false}
        example={fixture.example}
        workerFactory={lab.factory}
      />
    </RetainedSessionProvider>
  );
}

async function mount(lab: Laboratory, incoming: LabReference | null) {
  reference = incoming;
  window.history.replaceState({}, "", "/papers/brownian-motion/");
  await act(async () => {
    root.render(
      <StrictMode>
        <ReaderFrame key={++frame} lab={lab} incoming={incoming} />
      </StrictMode>,
    );
  });
}

function owner(lab: Laboratory) {
  const retained = cache.prepare(placement, identity(), (id) =>
    createBm05Session(id, fixture.example, lab.factory),
  );
  assert(retained.reused, "The mounted walk must use the reader's retained scientific owner.");
  return retained.session;
}

async function recorded() {
  const lab = bm05Laboratory(fixture);
  try {
    const outcome = await applyWorkerSettings(lab.session, {
      ...fixture.example.parameters,
      seed: "9007199254740993",
      kernel: "gaussian",
      stepRms: 2e-6,
      n: 3,
    });
    assert(outcome.kind === "restored", JSON.stringify(outcome));
    const accepted = lab.session.getSnapshot().accepted;
    assert(accepted);
    const archive = await createWorkerReaderCheckpointBinding(lab.binding).capture(
      lab.session,
      identity(),
      placement,
    );
    assert(archive, "The real accepted walk must yield a scientific reader record.");
    const saved: LabReference = {
      experimentId: "bm-05",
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
  assert(element, "The real walk laboratory must expose the saved comparison.");
  return element;
}

function field(name: string) {
  const element = container.querySelector<HTMLInputElement | HTMLSelectElement>(
    `.laboratory form [name="${name}"]`,
  );
  assert(element, `The walk laboratory must expose ${name}.`);
  return element;
}

async function click(label: string) {
  const element = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) => button.textContent?.trim() === label,
  );
  assert(element, `The mounted walk laboratory must offer ${label}.`);
  await act(async () => element.click());
}

async function edit(name: string, value: string) {
  const input = field(name);
  const key = Object.keys(input).find((candidate) => candidate.startsWith("__reactProps$"));
  assert(key);
  const props = (input as unknown as Record<string, { onChange(event: unknown): void }>)[key];
  assert(props?.onChange);
  await act(async () => props.onChange({ target: { value } }));
}

async function until(predicate: () => boolean) {
  const deadline = Date.now() + 10_000;
  while (!predicate()) {
    assert(Date.now() < deadline, "The real walk recovery did not finish.");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 2)));
  }
}

describe("the walk laboratory keeps and verifies the reader's accepted trial", () => {
  test("a real accepted walk survives eviction, opens without a worker, and verifies on request", async () => {
    const lab = bm05Laboratory(fixture);
    await mount(lab, null);
    expect(lab.channels).toHaveLength(0);
    await edit("seed", "18446744073709551615");
    await edit("stepRms", "2");
    await click("Apply walk settings");
    await until(() => Boolean(reference?.compactTape));
    const original = owner(lab).getSnapshot().accepted;
    const saved = reference;
    assert(original && saved?.compactTape);
    expect(original.parameters.seed).toBe("18446744073709551615");
    const binding = createWorkerReaderCheckpointBinding(lab.binding);
    const inspected = binding.inspect(saved, identity(), placement);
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
    expect(Number(field("stepRms").value)).toBe(fixture.example.parameters.stepRms * 1e6);
    expect(recovery().getAttribute("data-worker-reader-recovery")).toBe("ready");
    await click("Recalculate saved comparison");
    await until(() => recovery().getAttribute("data-worker-reader-recovery") === "restored");
    const restored = session.getSnapshot().accepted;
    const publication = session.acceptedPublication();
    assert(restored && publication);
    expect(restored.parameters).toEqual(original.parameters);
    expect(
      await verifyBm05ScientificCheckpoint(inspected.tape, publication, fixture.sourceDigest),
    ).toBeNull();
    expect(restored.instanceId).not.toBe(original.instanceId);
    expect(restored.runId).not.toBe(original.runId);
    expect(field("stepRms").value).toBe("2");
    expect(field("seed").value).toBe("18446744073709551615");
    await until(() => reference?.runId === restored.runId);
    expect(reference?.compactTape).not.toBe("");
    logger.log({
      testId: "accepted-walk-eviction-explicit-recovery",
      beadId: "am-read-return-stack-oxa",
      instrumentId: "bm-05",
      outcome: "passed",
      message:
        "The mounted laboratory retains a real accepted walk with a full 64-bit seed, disposes its evicted worker, and verifies its scientific checkpoint only after the reader requests recovery.",
    });
  });

  test("a newer unapplied form survives a verified Gaussian checkpoint", async () => {
    const { saved, accepted } = await recorded();
    const lab = bm05Laboratory(fixture, { hold: (index) => index === 0 });
    await mount(lab, saved);
    const session = owner(lab);
    const before = session.getSnapshot().accepted;
    await click("Recalculate saved comparison");
    await act(async () => (await lab.channel(0)).result);
    await edit("stepRms", "9");
    expect(session.getSnapshot().accepted).toBe(before);
    expect(reference).toBe(saved);
    expect(reports).toEqual([]);
    await act(async () => lab.channels[0]?.release());
    await until(() => recovery().getAttribute("data-worker-reader-recovery") === "restored");
    expect(session.getSnapshot().accepted?.parameters).toEqual(accepted.parameters);
    expect(field("stepRms").value).toBe("9");
    expect(field("kernel").value).toBe(fixture.example.parameters.kernel);
    expect(container.textContent).toContain("Your newer entries are still in the form");
    await click("Apply walk settings");
    await until(() => session.getSnapshot().accepted?.parameters.stepRms === 9e-6);
    expect(session.getSnapshot().accepted?.parameters.kernel).toBe(
      fixture.example.parameters.kernel,
    );
  });

  test("cancellation preserves the worked example, draft and original archive after late delivery", async () => {
    const { saved } = await recorded();
    const lab = bm05Laboratory(fixture, { hold: (index) => index === 0 });
    await mount(lab, saved);
    const session = owner(lab);
    const before = session.getSnapshot().accepted;
    await click("Recalculate saved comparison");
    await act(async () => (await lab.channel(0)).result);
    await edit("seed", "42");
    await click("Cancel recovery");
    expect(lab.channels[0]?.disposed).toBe(true);
    await act(async () => lab.channels[0]?.release());
    expect(session.getSnapshot().accepted).toBe(before);
    expect(field("seed").value).toBe("42");
    expect(reference).toBe(saved);
    expect(reports).toEqual([]);
    expect(recovery().textContent).toContain("Recovery cancelled");
  });

  test("an incompatible archived source is preserved and cannot start a worker", async () => {
    const { saved } = await recorded();
    const incompatible = { ...saved, modelIdentity: `source:sha256:${"0".repeat(64)}` };
    const lab = bm05Laboratory(fixture);
    await mount(lab, incompatible);
    expect(lab.channels).toHaveLength(0);
    expect(reports).toEqual([]);
    expect(reference).toBe(incompatible);
    expect(recovery().getAttribute("data-worker-reader-recovery")).toBe("not-restored");
    expect(recovery().querySelector("button")?.disabled).toBe(true);
    expect(recovery().textContent).toContain("source has changed");
  });
});
