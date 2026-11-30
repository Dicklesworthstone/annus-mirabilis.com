import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act, useCallback, useMemo, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { LabReference } from "../../reader/stack/stackStore.ts";
import { bm06ReplayFixture, bm06ReplayLaboratory } from "../../testing/bm06ReplayHarness.ts";
import { TestLogger } from "../../testing/log/logger.ts";
import { installDom, uninstallDom } from "../../testing/reactDom.ts";
import { BM06_DEFAULTS, type Bm06Parameters } from "../bm06/definition.ts";
import type { PreparedBm06Example } from "../bm06/session.ts";
import { createBm06TapeBinding, createBm06WalkthroughTarget } from "../bm06/tape.ts";
import { applyWorkerSettings, type WorkerTapeSession } from "../permalink/workerSessionTape.ts";
import { encodeResult } from "../results/codec.ts";
import { MAX_READER_CHECKPOINT_BYTES } from "./checkpointLimits.ts";
import { checkpointJson } from "./instanceCheckpoint.ts";
import { RetainedSessionProvider, useRetainedSession } from "./retainedSession.tsx";
import { createSessionRetention, type SessionRetention } from "./sessionRetention.ts";
import {
  useWorkerReaderRecovery,
  type WorkerReaderRecovery,
  WorkerReaderRecoveryNotice,
} from "./useWorkerReaderRecovery.tsx";
import {
  createWorkerReaderCheckpointBinding,
  type WorkerReaderCheckpointArchive,
  type WorkerReaderCheckpointBinding,
  workerReaderCheckpointDigest,
} from "./workerReaderCheckpoint.ts";

let example: PreparedBm06Example;
let root: Root;
let container: HTMLElement;
let cache: SessionRetention;
let owner: WorkerTapeSession;
let recovery: WorkerReaderRecovery | null;
let lastReference: LabReference | null;
let replaceReference: (reference: LabReference) => void;
let reports: LabReference[];
let restoredForms: Bm06Parameters[];
let frameNumber = 0;
let sourceNumber = 0;
const placement = "/paper/brownian-motion/propagator";
const active = new Set<WorkerTapeSession>();
const logger = new TestLogger("worker-reader-mounted-recovery");
const identity = () => ({
  experimentId: "bm-06",
  instanceId: "reader-propagator",
  sourceDigest: example.sourceDigest,
});

beforeAll(async () => {
  example = await bm06ReplayFixture();
}, 30_000);
beforeEach(async () => {
  await installDom();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  cache = createSessionRetention({ maxIdleSessions: 0 });
  lastReference = null;
  reports = [];
  restoredForms = [];
  recovery = null;
});
afterEach(async () => {
  await act(async () => root.unmount());
  cache.dispose();
  for (const session of active) session.disconnect();
  active.clear();
  await uninstallDom();
});
afterAll(() => logger.flush());

function laboratory(options: Parameters<typeof bm06ReplayLaboratory>[1] = {}) {
  const lab = bm06ReplayLaboratory(example, options);
  const tape = createBm06TapeBinding(example, lab.workerFactory, lab.resources);
  return { ...lab, tape, binding: createWorkerReaderCheckpointBinding(tape) };
}
type Laboratory = ReturnType<typeof laboratory>;

const acceptForm = (parameters: Bm06Parameters) => restoredForms.push(parameters);

function Probe({ lab, binding }: { lab: Laboratory; binding: WorkerReaderCheckpointBinding }) {
  const session = useRetainedSession(identity(), lab.tape.createSession, binding);
  const target = useMemo(
    () => createBm06WalkthroughTarget(lab.tape, session, acceptForm),
    [lab.tape, session],
  );
  owner = session;
  recovery = useWorkerReaderRecovery(identity(), binding, session, target);
  return <WorkerReaderRecoveryNotice recovery={recovery} />;
}

function Frame({
  initial,
  lab,
  binding,
}: {
  initial: LabReference | null;
  lab: Laboratory;
  binding: WorkerReaderCheckpointBinding;
}) {
  const [previous, setPrevious] = useState(initial);
  replaceReference = (reference) => {
    lastReference = reference;
    setPrevious(reference);
  };
  const report = useCallback((reference: LabReference) => {
    reports.push(reference);
    lastReference = reference;
    setPrevious(reference);
  }, []);
  return (
    <RetainedSessionProvider
      cache={cache}
      placementKey={placement}
      instanceId={identity().instanceId}
      previous={previous}
      onReference={report}
    >
      <Probe lab={lab} binding={binding} />
    </RetainedSessionProvider>
  );
}

async function render(initial: LabReference | null, lab: Laboratory, binding = lab.binding) {
  lastReference = initial;
  await act(async () =>
    root.render(<Frame key={++frameNumber} initial={initial} lab={lab} binding={binding} />),
  );
}

async function until(predicate: () => boolean) {
  const deadline = performance.now() + 5_000;
  while (!predicate()) {
    if (performance.now() > deadline) throw new Error("The mounted recovery did not settle.");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  }
}

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

async function recorded(parameters: Partial<Bm06Parameters> = {}) {
  const lab = laboratory();
  const session = lab.tape.createSession(`recorded-comparison-${++sourceNumber}`);
  active.add(session);
  const outcome = await applyWorkerSettings(session, { ...BM06_DEFAULTS, t: 2, ...parameters });
  assert(outcome.kind === "restored", JSON.stringify(outcome));
  const accepted = session.getSnapshot().accepted;
  assert(accepted);
  const archive = await lab.binding.capture(session, identity(), placement);
  assert(archive);
  const reference: LabReference = {
    experimentId: "bm-06",
    instanceId: accepted.instanceId,
    runId: accepted.runId,
    modelIdentity: example.sourceDigest,
    ...archive,
  };
  session.disconnect();
  return { reference, accepted };
}

describe("reader lifecycle for explicit verified probability recovery", () => {
  test("a computed default survives eviction and reopens as an explicit offer, with no automatic worker", async () => {
    const lab = laboratory();
    await render(null, lab);
    expect(lab.channels).toHaveLength(0);
    expect(owner.acceptedPublication?.()).toBeNull();
    await act(async () => {
      expect(await applyWorkerSettings(owner, BM06_DEFAULTS)).toEqual({ kind: "restored" });
    });
    await until(() => Boolean(lastReference?.compactTape));
    const accepted = owner.getSnapshot().accepted;
    const saved = lastReference;
    const publication = owner.acceptedPublication?.();
    assert(accepted && saved && publication);
    const outputs = publication.outputs.map(encodeResult);
    const previousOwner = owner;
    await act(async () => root.render(null));
    expect(cache.size()).toBe(0);
    expect(lab.channels[0]?.disposed).toBe(true);
    const reportedBefore = reports.length;
    await render(saved, lab);
    expect(owner).not.toBe(previousOwner);
    expect(owner.getSnapshot().accepted?.parameters).toEqual(accepted.parameters);
    expect(owner.getSnapshot().accepted?.instanceId).not.toBe(saved.instanceId);
    expect(owner.getSnapshot().accepted?.runId).not.toBe(saved.runId);
    expect(owner.acceptedPublication?.()).toBeNull();
    expect(lab.channels).toHaveLength(1);
    expect(reports).toHaveLength(reportedBefore);
    expect(lastReference).toBe(saved);
    expect(recovery?.canRestore).toBe(true);
    expect(container.textContent).toContain("Recalculate saved comparison");
    await act(async () => recovery?.restore());
    await until(() => lastReference?.instanceId === owner.getSnapshot().accepted?.instanceId);
    expect(owner.acceptedPublication?.()?.outputs.map(encodeResult)).toEqual(outputs);
    expect(owner.getSnapshot().accepted?.runId).not.toBe(saved.runId);
    expect(restoredForms).toEqual([BM06_DEFAULTS]);
    expect(recovery?.phase).toBe("restored");
    expect(container.textContent).toContain("verified its recorded result");
    expect(lastReference?.compactTape).not.toBe("");
    logger.log({
      testId: "default-result-eviction-explicit-recovery",
      beadId: "am-read-return-stack-oxa",
      instrumentId: "bm-06",
      instanceId: owner.getSnapshot().accepted?.instanceId,
      runId: owner.getSnapshot().accepted?.runId,
      outcome: "passed",
      message:
        "A real computed default survives eviction in a scientific archive; cold reopening starts no worker, and an explicit action verifies every output without importing the old owner identity.",
    });
  });

  test("an incompatible saved source stays intact and cannot start a recovery worker", async () => {
    const original = await recorded();
    const saved = { ...original.reference, modelIdentity: `source:sha256:${"0".repeat(64)}` };
    const lab = laboratory();
    await render(saved, lab);
    expect(lastReference).toBe(saved);
    expect(reports).toHaveLength(0);
    expect(lab.channels).toHaveLength(0);
    expect(recovery?.phase).toBe("not-restored");
    expect(recovery?.canRestore).toBe(false);
    expect(container.querySelector("button")?.disabled).toBe(true);
    expect(container.textContent).toContain("source has changed");
    await act(async () => recovery?.restore());
    expect(lab.channels).toHaveLength(0);
    expect(lastReference).toBe(saved);
  });

  test("cancelling a held private replay preserves both the current result and the recoverable archive", async () => {
    const { reference } = await recorded();
    const lab = laboratory({ hold: (channel) => channel === 0 });
    await render(reference, lab);
    const before = owner.getSnapshot();
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = recovery?.restore();
      await lab.firstResult;
    });
    expect(recovery?.phase).toBe("restoring");
    expect(owner.getSnapshot()).toBe(before);
    await act(async () => {
      recovery?.cancel();
      await pending;
    });
    expect(lab.channels[0]?.disposed).toBe(true);
    expect(owner.getSnapshot()).toBe(before);
    expect(lastReference).toBe(reference);
    expect(recovery?.canRestore).toBe(true);
    expect(container.textContent).toContain("Recovery cancelled");
    await act(async () => lab.channels[0]?.release());
    expect(owner.getSnapshot()).toBe(before);
    expect(restoredForms).toHaveLength(0);
    expect(reports).toHaveLength(0);
  });

  test("replacing the incoming comparison aborts its private replay and immediately enables the replacement", async () => {
    const original = await recorded({ t: 2 });
    const replacement = await recorded({ t: 3 });
    const lab = laboratory({ hold: (channel) => channel === 0 });
    await render(original.reference, lab);
    const before = owner.getSnapshot();
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = recovery?.restore();
      await lab.firstResult;
    });
    await act(async () => {
      replaceReference(replacement.reference);
    });
    await act(async () => pending);
    expect(lab.channels[0]?.disposed).toBe(true);
    expect(owner.getSnapshot()).toBe(before);
    expect(recovery?.phase).toBe("ready");
    expect(recovery?.canRestore).toBe(true);
    expect(lastReference).toBe(replacement.reference);
    await act(async () => {
      lab.channels[0]?.release();
      await recovery?.restore();
    });
    expect(owner.getSnapshot().accepted?.parameters).toEqual(replacement.accepted.parameters);
    expect(restoredForms).toEqual([replacement.accepted.parameters]);
    expect(recovery?.phase).toBe("restored");
  });

  test("corrupting the incoming record cancels an active replay even when its old checksum is unchanged", async () => {
    const { reference } = await recorded();
    const lab = laboratory({ hold: (channel) => channel === 0 });
    await render(reference, lab);
    const before = owner.getSnapshot();
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = recovery?.restore();
      await lab.firstResult;
    });
    const corrupt = { ...reference, compactTape: "{broken" };
    await act(async () => replaceReference(corrupt));
    await act(async () => pending);
    expect(corrupt.checkpointDigest).toBe(reference.checkpointDigest);
    expect(lab.channels[0]?.disposed).toBe(true);
    expect(recovery?.phase).toBe("not-restored");
    expect(recovery?.canRestore).toBe(false);
    expect(lastReference).toBe(corrupt);
    expect(owner.getSnapshot()).toBe(before);
    await act(async () => lab.channels[0]?.release());
    expect(owner.getSnapshot()).toBe(before);
    expect(restoredForms).toHaveLength(0);
    expect(lab.channels).toHaveLength(1);
  });

  test("a newer measurement supersedes recovery before archive capture and an older capture cannot overwrite it", async () => {
    const { reference } = await recorded();
    const lab = laboratory({ hold: (channel) => channel === 0 });
    const capture = gate();
    const binding: WorkerReaderCheckpointBinding = {
      ...lab.binding,
      async capture(...args) {
        const result = await lab.binding.capture(...args);
        if (result) await capture.promise;
        return result;
      },
    };
    await render(reference, lab, binding);
    const originalRun = owner.getSnapshot().accepted?.runId;
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = recovery?.restore();
      await lab.firstResult;
    });
    await act(async () => {
      expect(await applyWorkerSettings(owner, { ...BM06_DEFAULTS, lower: -1e-6 })).toEqual({
        kind: "restored",
      });
    });
    expect(owner.getSnapshot().accepted?.runId).toBe(originalRun);
    expect(owner.acceptedPublication?.()).not.toBeNull();
    expect(recovery).toBeNull();
    expect(container.querySelector("[data-worker-reader-recovery]")).toBeNull();
    expect(lastReference).toBe(reference);
    await act(async () => {
      expect(await applyWorkerSettings(owner, { ...BM06_DEFAULTS, lower: -2e-6 })).toEqual({
        kind: "restored",
      });
      lab.channels[0]?.release();
      await pending;
    });
    const newest = owner.getSnapshot().accepted;
    expect(newest?.runId).toBe(originalRun);
    expect(newest?.parameters.lower).toBe(-2e-6);
    expect(restoredForms).toHaveLength(0);
    await act(async () => capture.release());
    await until(() => lastReference?.instanceId === newest?.instanceId);
    expect(owner.getSnapshot().accepted).toBe(newest);
    assert(lastReference);
    const inspected = lab.binding.inspect(lastReference, identity(), placement);
    assert(inspected.kind === "checkpoint");
    expect(inspected.tape.initialConditions.lower).toBe(-2e-6);
    expect(recovery).toBeNull();
  });

  test("a completed comparison never lends its verification claim to a foreign or corrupt incoming record", async () => {
    const original = await recorded({ t: 2 });
    const replacement = await recorded({ t: 3 });
    const lab = laboratory();
    const capture = gate();
    let holdCapture = false;
    const binding: WorkerReaderCheckpointBinding = {
      ...lab.binding,
      async capture(...args) {
        const result = await lab.binding.capture(...args);
        if (result && holdCapture) await capture.promise;
        return result;
      },
    };
    await render(original.reference, lab, binding);
    await act(async () => recovery?.restore());
    await until(() => lastReference?.instanceId === owner.getSnapshot().accepted?.instanceId);
    expect(recovery?.phase).toBe("restored");
    const accepted = owner.getSnapshot().accepted;
    const verified = lastReference;
    assert(verified);
    holdCapture = true;
    const archive = JSON.parse(verified.compactTape) as WorkerReaderCheckpointArchive;
    const changed: WorkerReaderCheckpointArchive = {
      ...archive,
      tape: {
        ...archive.tape,
        initialConditions: { ...archive.tape.initialConditions, lower: -2e-6 },
      },
    };
    const forged = {
      ...verified,
      compactTape: checkpointJson(changed, MAX_READER_CHECKPOINT_BYTES),
      checkpointDigest: workerReaderCheckpointDigest(changed),
    };
    expect(lab.binding.inspect(forged, identity(), placement).kind).toBe("checkpoint");
    expect(changed.tape.acceptedCheckpoint.digest).toBe(archive.tape.acceptedCheckpoint.digest);
    await act(async () => replaceReference(forged));
    expect(lastReference).toBe(forged);
    expect(owner.getSnapshot().accepted).toBe(accepted);
    expect(container.textContent).not.toContain("verified its recorded result");
    await act(async () => replaceReference(replacement.reference));
    expect(lastReference).toBe(replacement.reference);
    expect(owner.getSnapshot().accepted).toBe(accepted);
    expect(container.textContent).not.toContain("verified its recorded result");
    const corrupt = { ...replacement.reference, compactTape: "{broken" };
    await act(async () => replaceReference(corrupt));
    expect(lastReference).toBe(corrupt);
    expect(owner.getSnapshot().accepted).toBe(accepted);
    expect(container.textContent).not.toContain("verified its recorded result");
    await act(async () => capture.release());
    await until(() => lastReference?.instanceId === accepted?.instanceId);
    expect(owner.getSnapshot().accepted).toBe(accepted);
  });

  test("a scientific capture finishing after unmount cannot publish into the departed reader frame", async () => {
    const { reference } = await recorded();
    const lab = laboratory();
    const capture = gate();
    const binding: WorkerReaderCheckpointBinding = {
      ...lab.binding,
      async capture(...args) {
        const result = await lab.binding.capture(...args);
        if (result) await capture.promise;
        return result;
      },
    };
    await render(reference, lab, binding);
    await act(async () => {
      expect(await applyWorkerSettings(owner, { ...BM06_DEFAULTS, t: 4 })).toEqual({
        kind: "restored",
      });
    });
    expect(owner.getSnapshot().accepted?.parameters.t).toBe(4);
    expect(lastReference).toBe(reference);
    await act(async () => root.render(null));
    await act(async () => capture.release());
    expect(reports).toHaveLength(0);
    expect(lastReference).toBe(reference);
  });

  test("unmount aborts the pending recovery and late worker delivery cannot publish a reader reference", async () => {
    const { reference } = await recorded();
    const lab = laboratory({ hold: (channel) => channel === 0 });
    await render(reference, lab);
    const before = owner.getSnapshot();
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = recovery?.restore();
      await lab.firstResult;
    });
    await act(async () => root.render(null));
    await pending;
    expect(lab.channels[0]?.disposed).toBe(true);
    expect(owner.getSnapshot().accepted).toBe(before.accepted);
    await act(async () => lab.channels[0]?.release());
    expect(reports).toHaveLength(0);
    expect(lastReference).toBe(reference);
    expect(restoredForms).toHaveLength(0);
    await render(reference, lab);
    expect(lab.channels).toHaveLength(1);
    expect(recovery?.canRestore).toBe(true);
  });
});
