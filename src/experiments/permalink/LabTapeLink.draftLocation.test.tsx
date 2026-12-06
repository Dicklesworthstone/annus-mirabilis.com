import { afterEach, beforeEach, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { TransformStream as NativeTransformStream } from "node:stream/web";
import { act, type ReactNode, useRef, useState, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  bm08Laboratory,
  bm08ReplayFixture,
  recordBm08Checkpoints,
} from "../../testing/bm08ReplayHarness.ts";
import {
  createContainer,
  installDom,
  removeContainer,
  uninstallDom,
} from "../../testing/reactDom.ts";
import { BM02_DRAFT_TAPE } from "../bm02/draftTape.ts";
import { createBm02Session } from "../bm02/owner.ts";
import { createBm08WalkthroughTarget } from "../bm08/tape.ts";
import { encodeTapePermalink } from "./codec.ts";
import { draftTapeForSettings } from "./draftTape.ts";
import {
  LabTapeLink,
  type LabTapeLinkState,
  useDraftTapeLink,
  useWorkerTapeLink,
} from "./LabTapeLink.tsx";
import type { TapeV2 } from "./types.ts";
import type { WorkerTapeSession } from "./workerSessionTape.ts";

let container: HTMLElement;
let root: Root | null = null;
const sessions: WorkerTapeSession[] = [];

beforeEach(async () => {
  await installDom();
  container = createContainer();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  for (const session of sessions.splice(0)) session.disconnect();
  removeContainer(container);
  await uninstallDom();
});

async function mount(element: ReactNode) {
  root = createRoot(container);
  await act(async () => root?.render(element));
}

async function until(check: () => boolean, reason: string) {
  const deadline = Date.now() + 5000;
  while (!check()) {
    assert.ok(Date.now() < deadline, reason);
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  }
}

async function visit(url: string) {
  await act(async () => {
    history.pushState({}, "", url);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
}

function address(tape: TapeV2) {
  return `/lab/${tape.experimentId}/?tape=${encodeTapePermalink(tape)}`;
}

function draft(T = 321) {
  const tape = draftTapeForSettings(BM02_DRAFT_TAPE, { ...BM02_DRAFT_TAPE.defaults, T });
  assert.ok(tape, "The real osmotic laboratory must accept these shared controls.");
  return tape;
}

function draftProbe(name: string, restoreFromLocation = true) {
  const owner = createBm02Session(`draft-history-${name}`);
  const before = owner.getSnapshot();
  const loaded: object[] = [];
  let current: { draft: string; link: LabTapeLinkState; edit(value: string): void } | undefined;
  function Probe({ enabled = true }: { enabled?: boolean }) {
    const view = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getServerSnapshot);
    const [draft, setDraft] = useState(String(owner.acceptedParameters().T));
    const draftRevision = useRef(0);
    const link = useDraftTapeLink(
      BM02_DRAFT_TAPE,
      view.accepted?.parameters,
      enabled,
      (settings) => {
        loaded.push(settings);
        setDraft(String(settings.T));
      },
      undefined,
      { draftRevision, session: owner },
      { restoreFromLocation },
    );
    current = {
      draft,
      link,
      edit(value) {
        draftRevision.current++;
        setDraft(value);
      },
    };
    return <input aria-label={`${name} temperature`} readOnly value={draft} />;
  }
  return {
    owner,
    before,
    loaded,
    Probe,
    read() {
      assert.ok(current, "The real draft-link hook must be mounted.");
      return current;
    },
  };
}

/** Delay only byte delivery; the native decoder, real tape validation and owners still run. */
function holdDecompression() {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "DecompressionStream");
  assert.ok(descriptor);
  const NativeDecompressionStream = globalThis.DecompressionStream;
  let entered = false;
  let finished = false;
  let release: () => void = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  class HeldDecompressionStream {
    readonly readable;
    readonly writable;
    constructor(format: CompressionFormat) {
      const native = new NativeDecompressionStream(format);
      this.writable = native.writable;
      this.readable = native.readable.pipeThrough(
        new NativeTransformStream<Uint8Array, Uint8Array>({
          async transform(chunk, controller) {
            entered = true;
            await released;
            controller.enqueue(chunk);
          },
          flush() {
            finished = true;
          },
        }),
      );
    }
  }
  Object.defineProperty(globalThis, "DecompressionStream", {
    configurable: true,
    writable: true,
    value: HeldDecompressionStream,
  });
  return {
    entered: () => entered,
    resumeNative() {
      Object.defineProperty(globalThis, "DecompressionStream", descriptor);
    },
    async finish() {
      await act(async () => release());
      await until(() => finished, "The retired native decoder must finish delivering its bytes.");
      await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    },
    restore() {
      release();
      Object.defineProperty(globalThis, "DecompressionStream", descriptor);
    },
  };
}

test("history changes load the primary form only, without calculating or remounting", async () => {
  const primary = draftProbe("primary");
  const independent = draftProbe("independent", false);
  history.replaceState({}, "", "/lab/bm-02/");
  await mount(
    <>
      <primary.Probe />
      <independent.Probe />
    </>,
  );
  for (const [index, temperature] of [321, 309, 321].entries()) {
    await visit(address(draft(temperature)));
    await until(
      () => primary.loaded.length === index + 1,
      "The current history entry must load into the existing form.",
    );
    expect(primary.read().draft).toBe(String(temperature));
    expect(
      container.querySelector<HTMLInputElement>('[aria-label="primary temperature"]')?.value,
    ).toBe(String(temperature));
    expect(primary.owner.getSnapshot()).toBe(primary.before);
    expect(primary.read().link.note).toContain("Apply them to calculate");
    expect(primary.read().link.checkpoint).toBeUndefined();
    expect(independent.loaded).toEqual([]);
    expect(independent.read().draft).toBe(String(BM02_DRAFT_TAPE.defaults.T));
    expect(independent.owner.getSnapshot()).toBe(independent.before);
    assert.ok(independent.read().link.recordingTape && independent.read().link.walkthrough);
  }
});

test("passage and theme navigation keep newer form edits when the tape is unchanged", async () => {
  const p = draftProbe("same-tape");
  const href = address(draft());
  history.replaceState({}, "", href);
  await mount(<p.Probe />);
  await until(() => p.loaded.length === 1, "The initial draft must load.");
  await act(async () => p.read().edit("307"));
  for (const destination of [`${href}#explanation`, `${href}&theme=dark#explanation`]) {
    await visit(destination);
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 10)));
    expect(p.read().draft).toBe("307");
    expect(p.loaded).toHaveLength(1);
    expect(p.owner.getSnapshot()).toBe(p.before);
  }
});

test("invalid, incompatible and absent history entries do not apply controls or retain recovery", async () => {
  const p = draftProbe("recovery");
  history.replaceState({}, "", address(draft()));
  await mount(<p.Probe />);
  await until(() => p.loaded.length === 1, "The initial draft must load.");
  await visit("/lab/bm-02/?tape=not-a-recording");
  await until(() => Boolean(p.read().link.notice), "Invalid history must explain its refusal.");
  const tape = draft(309);
  await visit(address({ ...tape, modelIdentity: { ...tape.modelIdentity, modelVersion: 999 } }));
  await until(
    () => Boolean(p.read().link.recovery),
    "A different model's controls must require explicit recovery.",
  );
  expect(p.read().draft).toBe("321");
  expect(p.owner.getSnapshot()).toBe(p.before);
  await visit("/lab/bm-02/?theme=dark");
  expect(p.read().link.notice).toBe("");
  expect(p.read().link.note).toBe("");
  expect(p.read().link.recovery).toBeUndefined();
  expect(p.loaded).toHaveLength(1);
  expect(p.read().draft).toBe("321");
  expect(p.owner.getSnapshot()).toBe(p.before);
});

for (const departure of ["ordinary URL", "new tape", "new tape after legacy link"] as const) {
  test(`${departure} retires an older decoder without stale settings or recovery`, async () => {
    const p = draftProbe(departure);
    const tape = draft();
    history.replaceState(
      {},
      "",
      address(
        departure === "new tape after legacy link"
          ? { ...tape, modelIdentity: { ...tape.modelIdentity, modelVersion: 999 } }
          : tape,
      ),
    );
    const held = holdDecompression();
    try {
      await mount(<p.Probe />);
      await until(held.entered, "The original record must enter the native decompressor.");
      held.resumeNative();
      await visit(departure === "ordinary URL" ? "/lab/bm-02/" : address(draft(309)));
      if (departure !== "ordinary URL")
        await until(() => p.loaded.length === 1, "The new draft must load independently.");
      await held.finish();
      expect(p.read().draft).toBe(
        departure === "ordinary URL" ? String(BM02_DRAFT_TAPE.defaults.T) : "309",
      );
      expect(p.loaded.length).toBe(departure === "ordinary URL" ? 0 : 1);
      expect(p.read().link.notice).toBe("");
      expect(p.read().link.recovery).toBeUndefined();
      expect(p.owner.getSnapshot()).toBe(p.before);
    } finally {
      held.restore();
    }
  });
}

test("a form edit during a history load still requires an explicit choice to replace it", async () => {
  const p = draftProbe("edited");
  history.replaceState({}, "", "/lab/bm-02/");
  await mount(<p.Probe />);
  const held = holdDecompression();
  try {
    await visit(address(draft()));
    await until(held.entered, "The history record must enter the native decompressor.");
    await act(async () => p.read().edit("307"));
    await held.finish();
    expect(p.read().draft).toBe("307");
    expect(p.loaded).toEqual([]);
    expect(p.read().link.recovery?.label).toBe("Load the shared settings");
    await act(async () => p.read().link.recovery?.run());
    expect(p.read().draft).toBe("321");
    expect(p.read().link.recovery).toBeUndefined();
    expect(p.owner.getSnapshot()).toBe(p.before);
  } finally {
    held.restore();
  }
});

for (const destination of ["ordinary URL", "another checkpoint"] as const) {
  test(`history to ${destination} cancels only the old checkpoint and rejects its late publication`, async () => {
    const fixture = await bm08ReplayFixture();
    const stops = await recordBm08Checkpoints(fixture);
    const oldTape = stops.at(-1)?.tape;
    const nextTape = stops[0]?.tape;
    assert.ok(oldTape && nextTape);
    const lab = bm08Laboratory(fixture, { hold: (index) => index === 0 });
    sessions.push(lab.session);
    const before = lab.session.getSnapshot();
    const loaded: object[] = [];
    const restored: object[] = [];
    const target = createBm08WalkthroughTarget(lab.binding, lab.session, (settings) =>
      restored.push(settings),
    );
    let current: LabTapeLinkState | undefined;
    const read = () => {
      assert.ok(current);
      return current;
    };
    function Probe() {
      const view = useSyncExternalStore(
        lab.session.subscribe,
        lab.session.getSnapshot,
        lab.session.getSnapshot,
      );
      current = useWorkerTapeLink(
        lab.binding,
        lab.session,
        view.accepted?.parameters,
        true,
        (settings) => loaded.push(settings),
        target,
      );
      return <LabTapeLink link={{ ...current, walkthrough: undefined }} />;
    }
    history.replaceState({}, "", "/lab/bm-08/");
    await mount(<Probe />);
    await visit(address(oldTape));
    await until(() => read().checkpoint?.phase === "ready", "The checkpoint must await consent.");
    expect(lab.channels).toHaveLength(0);
    expect(lab.session.getSnapshot()).toBe(before);
    await act(async () => read().checkpoint?.restore());
    const checking = await lab.channel(0);
    await act(async () => checking.result);
    expect(read().checkpoint?.phase).toBe("restoring");
    // A same-record passage navigation must not cancel a calculation the reader requested.
    await visit(`${address(oldTape)}#explanation`);
    expect(checking.disposed).toBe(false);
    expect(read().checkpoint?.phase).toBe("restoring");

    await visit(destination === "ordinary URL" ? "/lab/bm-08/" : address(nextTape));
    await until(() => checking.disposed, "The old URL's isolated worker must be disposed.");
    if (destination === "another checkpoint")
      await until(() => read().checkpoint?.phase === "ready", "The new checkpoint must be inert.");
    else expect(read().checkpoint).toBeUndefined();
    await act(async () => checking.release());
    expect(lab.session.getSnapshot()).toBe(before);
    expect(loaded).toEqual([]);
    expect(restored).toEqual([]);
    expect(read().notice).toBe("");
    expect(read().note).toBe("");
    expect(lab.channels).toHaveLength(1);
    expect(read().shareTape?.acceptedCheckpoint.digest).not.toBe(oldTape.acceptedCheckpoint.digest);
    if (destination === "another checkpoint") {
      await act(async () => read().checkpoint?.restore());
      await until(
        () => read().checkpoint?.phase === "restored",
        "The new checkpoint must restore after the reader's explicit request.",
      );
      expect(restored).toEqual([lab.session.acceptedParameters()]);
      expect(read().shareTape).toEqual(nextTape);
      expect(lab.session.acceptedParameters()).toEqual(nextTape.initialConditions);
    }
  }, 20_000);
}
