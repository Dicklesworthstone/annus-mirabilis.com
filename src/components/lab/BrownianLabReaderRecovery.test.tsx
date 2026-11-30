import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act, StrictMode, useCallback, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createBm06Session, type PreparedBm06Example } from "../../experiments/bm06/session.ts";
import { createBm06TapeBinding } from "../../experiments/bm06/tape.ts";
import { verifyBm06ScientificCheckpoint } from "../../experiments/bm06/tapeCheckpoint.ts";
import { applyWorkerSettings } from "../../experiments/permalink/workerSessionTape.ts";
import {
  installPredictPersistence,
  predictPersistence,
  REMEMBERS_NOTHING,
} from "../../experiments/predict/predictPersistence.ts";
import { encodeResult } from "../../experiments/results/codec.ts";
import { RetainedSessionProvider } from "../../experiments/store/retainedSession.tsx";
import {
  createSessionRetention,
  type SessionRetention,
} from "../../experiments/store/sessionRetention.ts";
import {
  createWorkerReaderCheckpointBinding,
  type WorkerReaderCheckpointArchive,
} from "../../experiments/store/workerReaderCheckpoint.ts";
import type { LabReference } from "../../reader/stack/stackStore.ts";
import { bm06ReplayFixture, bm06ReplayLaboratory } from "../../testing/bm06ReplayHarness.ts";
import {
  createContainer,
  installDom,
  removeContainer,
  uninstallDom,
} from "../../testing/reactDom.ts";
import { BrownianLab } from "./BrownianLab.tsx";

let example: PreparedBm06Example;
let sequence = 0;
let root: Root;
let container: HTMLElement;
let cache: SessionRetention;
let previousPredictions: ReturnType<typeof predictPersistence>;
let reference: LabReference;
let reports: LabReference[];
const placement = '["/papers/brownian-motion/","instrument-view","bm-06","s4-p3","try-a"]';
const instanceId = "reader-spreading-laboratory";
const identity = () => ({ experimentId: "bm-06", instanceId, sourceDigest: example.sourceDigest });

beforeAll(async () => {
  example = await bm06ReplayFixture();
}, 30_000);
beforeEach(async () => {
  await installDom({ intersections: "visible" });
  previousPredictions = predictPersistence();
  installPredictPersistence(REMEMBERS_NOTHING);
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

type Laboratory = ReturnType<typeof bm06ReplayLaboratory>;

function ReaderFrame({ lab, incoming }: { lab: Laboratory; incoming: LabReference }) {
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
      <BrownianLab
        instanceId={instanceId}
        restoreFromLocation={false}
        example={example}
        workerFactory={lab.workerFactory}
      />
    </RetainedSessionProvider>
  );
}

async function mount(lab: Laboratory, incoming: LabReference) {
  reference = incoming;
  window.history.replaceState({}, "", "/papers/brownian-motion/");
  await act(async () => {
    root.render(
      <StrictMode>
        <ReaderFrame lab={lab} incoming={incoming} />
      </StrictMode>,
    );
  });
}

function owner(lab: Laboratory) {
  const prepared = cache.prepare(placement, identity(), (id) =>
    createBm06Session(id, example, lab.workerFactory, lab.resources),
  );
  assert(prepared.reused, "The page must retain the actual mounted probability owner.");
  return prepared.session;
}

async function recorded() {
  const lab = bm06ReplayLaboratory(example);
  const tape = createBm06TapeBinding(example, lab.workerFactory, lab.resources);
  const session = tape.createSession(`archived-probability-${++sequence}`);
  try {
    const result = await applyWorkerSettings(session, {
      ...example.parameters,
      t: 4,
      lower: -2e-6,
      upper: 3e-6,
    });
    assert(result.kind === "restored", JSON.stringify(result));
    const accepted = session.getSnapshot().accepted;
    const publication = session.acceptedPublication?.();
    assert(accepted && publication);
    const saved = await createWorkerReaderCheckpointBinding(tape).capture(
      session,
      identity(),
      placement,
    );
    assert(saved, "A completed production calculation must produce its reader archive.");
    const reference: LabReference = {
      experimentId: "bm-06",
      instanceId: accepted.instanceId,
      runId: accepted.runId,
      modelIdentity: example.sourceDigest,
      ...saved,
    };
    return { reference, accepted, publication };
  } finally {
    session.disconnect();
  }
}

function page() {
  const element = container.querySelector<HTMLElement>('.laboratory[data-instrument-id="bm-06"]');
  assert(element, "The actual spreading laboratory must be mounted.");
  return element;
}

function recovery() {
  const element = page().querySelector<HTMLElement>("[data-worker-reader-recovery]");
  assert(element, "The saved reader comparison must have a visible recovery control.");
  return element;
}

function button(label: string): HTMLButtonElement {
  const element = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  assert(element, `Missing mounted button: ${label}`);
  return element;
}

function field(name: string): HTMLInputElement {
  const element = page().querySelector<HTMLInputElement>(`form input[name="${name}"]`);
  assert(element, `Missing laboratory field: ${name}`);
  return element;
}

function output(id: string) {
  const element = page().querySelector<HTMLElement>(`[data-output="${id}"]`);
  assert(element, `Missing accepted output: ${id}`);
  return element.textContent;
}

async function click(label: string) {
  await act(async () => button(label).click());
}

async function edit(name: string, value: string) {
  const input = field(name);
  // happy-dom has no trusted input events; invoke the actual mounted React change handler.
  const key = Object.keys(input).find((candidate) => candidate.startsWith("__reactProps$"));
  assert(key);
  const props = (input as unknown as Record<string, { onChange(event: unknown): void }>)[key];
  assert(props?.onChange);
  await act(async () => props.onChange({ target: { value } }));
}

async function until(ready: () => boolean) {
  const deadline = Date.now() + 10_000;
  while (!ready()) {
    assert(Date.now() < deadline, "The actual probability recovery did not finish.");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 2)));
  }
}

describe("the spreading laboratory recovers a saved reader comparison explicitly", () => {
  test("cold mounting retains the incoming archive and displays an inert worked example", async () => {
    const original = await recorded();
    const lab = bm06ReplayLaboratory(example);
    await mount(lab, original.reference);
    const session = owner(lab);
    expect(lab.channels).toHaveLength(0);
    expect(reports).toEqual([]);
    expect(reference).toBe(original.reference);
    expect(session.getSnapshot().accepted).toBe(session.getServerSnapshot().accepted);
    expect(session.acceptedPublication()).toBeNull();
    expect(page().getAttribute("data-run-id")).not.toBe(original.accepted.runId);
    expect(field("t").value).toBe("1");
    expect(field("lower").value).toBe("-1");
    expect(field("upper").value).toBe("1");
    expect(recovery().getAttribute("data-worker-reader-recovery")).toBe("ready");
    expect(button("Recalculate saved comparison").disabled).toBe(false);
    expect(recovery().textContent).toContain("Your earlier comparison is saved");
    expect(container.querySelector("[data-lab-return-notice]")).toBeNull();
  });

  test("explicit recovery verifies the real output and synchronizes the form to a fresh accepted run", async () => {
    const original = await recorded();
    const lab = bm06ReplayLaboratory(example);
    await mount(lab, original.reference);
    const initialProbability = output("intervalProbability");
    await click("Recalculate saved comparison");
    await until(
      () =>
        recovery().getAttribute("data-worker-reader-recovery") === "restored" && reports.length > 0,
    );
    const session = owner(lab);
    const accepted = session.getSnapshot().accepted;
    const publication = session.acceptedPublication();
    assert(accepted && publication);
    const archive = JSON.parse(reference.compactTape) as WorkerReaderCheckpointArchive;
    expect(accepted.parameters).toEqual(original.accepted.parameters);
    expect(publication.outputs.map(encodeResult)).toEqual(
      original.publication.outputs.map(encodeResult),
    );
    expect(
      await verifyBm06ScientificCheckpoint(archive.tape, publication, example.sourceDigest),
    ).toBeNull();
    expect(accepted.instanceId).not.toBe(original.accepted.instanceId);
    expect(accepted.runId).not.toBe(original.accepted.runId);
    expect(page().getAttribute("data-run-id")).toBe(accepted.runId);
    expect(reference.instanceId).toBe(accepted.instanceId);
    expect(reference.runId).toBe(accepted.runId);
    expect(archive.tape.acceptedCheckpoint.digest).toBe(
      (JSON.parse(original.reference.compactTape) as WorkerReaderCheckpointArchive).tape
        .acceptedCheckpoint.digest,
    );
    expect(output("intervalProbability")).not.toBe(initialProbability);
    expect(field("t").value).toBe("4");
    expect(field("lower").value).toBe("-2");
    expect(field("upper").value).toBe("3");
    expect(recovery().textContent).toContain(
      "recalculated the saved comparison and verified its recorded result",
    );
    expect(lab.channels.map((channel) => channel.requests)).toEqual([1, 1]);
    expect(lab.channels[0]?.disposed).toBe(true);
  });

  test("a newer private form draft survives recovery while the accepted result is verified", async () => {
    const original = await recorded();
    const lab = bm06ReplayLaboratory(example, { hold: (index) => index === 0 });
    await mount(lab, original.reference);
    const session = owner(lab);
    const before = session.getSnapshot().accepted;
    const initialProbability = output("intervalProbability");
    await click("Recalculate saved comparison");
    await act(async () => lab.firstResult);
    expect(recovery().getAttribute("data-worker-reader-recovery")).toBe("restoring");
    await edit("upper", "9");
    expect(session.getSnapshot().accepted).toBe(before);
    expect(output("intervalProbability")).toBe(initialProbability);
    expect(reference).toBe(original.reference);
    expect(reports).toEqual([]);
    await act(async () => lab.channels[0]?.release());
    await until(() => recovery().getAttribute("data-worker-reader-recovery") === "restored");
    const restored = session.getSnapshot().accepted;
    const publication = session.acceptedPublication();
    assert(restored && publication);
    expect(restored.parameters).toEqual(original.accepted.parameters);
    expect(publication.outputs.map(encodeResult)).toEqual(
      original.publication.outputs.map(encodeResult),
    );
    expect(field("upper").value).toBe("9");
    expect(field("t").value).toBe("1");
    expect(page().textContent).toContain("Your newer entries are still in the form");
    expect(output("intervalProbability")).not.toBe(initialProbability);
    await click("Apply settings");
    await until(() => session.getSnapshot().accepted?.parameters.upper === 9e-6);
    expect(session.getSnapshot().accepted?.parameters.t).toBe(1);
    expect(session.getSnapshot().accepted?.runId).not.toBe(original.accepted.runId);
    expect(field("upper").value).toBe("9");
  });
});
