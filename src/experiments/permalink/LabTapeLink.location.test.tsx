import { afterEach, beforeEach, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { TransformStream as NativeTransformStream } from "node:stream/web";
import { act, type ReactNode, useState, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  createContainer,
  installDom,
  removeContainer,
  uninstallDom,
} from "../../testing/reactDom.ts";
import { createMe03Session } from "../me03/session.ts";
import { ME03_TAPE } from "../me03/tape.ts";
import { decodeTapePermalink, encodeTapePermalink } from "./codec.ts";
import { LabTapeLink, type LabTapeLinkState, useLabTapeLink } from "./LabTapeLink.tsx";
import { tapeForSettings } from "./sessionTape.ts";

let container: HTMLElement;
let root: Root | null = null;

beforeEach(async () => {
  await installDom();
  container = createContainer();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  removeContainer(container);
  await uninstallDom();
});

function shared() {
  const tape = tapeForSettings(ME03_TAPE, { ...ME03_TAPE.defaults, boundary: "radiation" });
  assert.ok(tape, "The real owner must accept the shared radiation boundary.");
  return tape;
}

async function mount(element: ReactNode) {
  root = createRoot(container);
  await act(async () => root?.render(element));
}

async function until(check: () => boolean, reason: string) {
  const deadline = Date.now() + 2000;
  while (!check()) {
    assert.ok(Date.now() < deadline, reason);
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function visit(url: string) {
  await act(async () => {
    history.pushState({}, "", url);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
}

/** Delay delivery only: the native decompressor, codec and scientific owner remain real. */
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
    finished: () => finished,
    release,
    resumeNative() {
      Object.defineProperty(globalThis, "DecompressionStream", descriptor);
    },
    restore() {
      release();
      Object.defineProperty(globalThis, "DecompressionStream", descriptor);
    },
  };
}

test("an independent instance can record and replay without consuming the primary URL", async () => {
  const owners = {
    primary: createMe03Session("location-primary"),
    comparison: createMe03Session("location-comparison"),
  };
  const comparisonBefore = owners.comparison.getSnapshot();
  const links = new Map<string, LabTapeLinkState>();
  const callbacks: string[] = [];
  function Probe({ name }: { name: keyof typeof owners }) {
    const owner = owners[name];
    const view = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getServerSnapshot);
    links.set(
      name,
      useLabTapeLink(
        ME03_TAPE,
        owner,
        view.accepted?.parameters,
        true,
        () => callbacks.push(name),
        { restoreFromLocation: name === "primary" },
      ),
    );
    return null;
  }
  history.replaceState({}, "", "/lab/me-03/?tape=" + encodeTapePermalink(shared()));
  await mount(
    <>
      <Probe name="primary" />
      <Probe name="comparison" />
    </>,
  );
  await until(() => callbacks.includes("primary"), "The primary instance must restore its URL.");
  expect(owners.primary.acceptedParameters().boundary).toBe("radiation");
  expect(owners.comparison.getSnapshot()).toBe(comparisonBefore);
  expect(callbacks).toEqual(["primary"]);

  await until(
    () => Boolean(links.get("comparison")?.recordingTape),
    "The comparison must finish capturing its own result.",
  );
  const comparison = links.get("comparison");
  assert.ok(comparison?.shareTape && comparison.recordingTape && comparison.walkthrough);
  expect(comparison.shareTape.initialConditions.boundary).toBe(ME03_TAPE.defaults.boundary);
  expect(comparison.recordingTape.initialConditions.boundary).toBe(ME03_TAPE.defaults.boundary);
  const target = comparison.walkthrough;
  assert.equal(target.kind, "session");
  const primaryBefore = owners.primary.getSnapshot();
  await act(async () => {
    expect(target.restore(shared())).toEqual({ kind: "restored" });
  });
  expect(owners.comparison.acceptedParameters().boundary).toBe("radiation");
  expect(owners.primary.getSnapshot()).toBe(primaryBefore);
  expect(callbacks).toEqual(["primary", "comparison"]);
});

test("opting into location restoration later restores once without disabling recording", async () => {
  const owner = createMe03Session("location-opt-in");
  const before = owner.getSnapshot();
  let restored = 0;
  let current: LabTapeLinkState | undefined;
  const link = () => {
    assert.ok(current, "The hook must supply its current state.");
    return current;
  };
  function Probe({ restoreFromLocation }: { restoreFromLocation: boolean }) {
    const view = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getServerSnapshot);
    current = useLabTapeLink(
      ME03_TAPE,
      owner,
      view.accepted?.parameters,
      true,
      () => {
        restored += 1;
      },
      { restoreFromLocation },
    );
    return null;
  }
  history.replaceState({}, "", "/lab/me-03/?tape=" + encodeTapePermalink(shared()));
  await mount(<Probe restoreFromLocation={false} />);
  expect(owner.getSnapshot()).toBe(before);
  await until(
    () => Boolean(link().recordingTape),
    "The inline laboratory must finish capturing its result.",
  );
  assert.ok(link().recordingTape);
  expect(restored).toBe(0);
  await act(async () => root?.render(<Probe restoreFromLocation />));
  await until(() => restored === 1, "Opting into the page URL must restore its accepted settings.");
  const accepted = owner.getSnapshot();
  await act(async () => root?.render(<Probe restoreFromLocation />));
  expect(owner.getSnapshot()).toBe(accepted);
  expect(restored).toBe(1);
});

test("the existing disabled state still disables URL restoration, sharing and playback", async () => {
  const owner = createMe03Session("location-disabled");
  const before = owner.getSnapshot();
  let current: LabTapeLinkState | undefined;
  const link = () => {
    assert.ok(current, "The hook must supply its current state.");
    return current;
  };
  let calls = 0;
  function Probe() {
    current = useLabTapeLink(
      ME03_TAPE,
      owner,
      owner.acceptedParameters(),
      false,
      () => {
        calls += 1;
      },
      { restoreFromLocation: true },
    );
    return null;
  }
  history.replaceState({}, "", "/lab/me-03/?tape=" + encodeTapePermalink(shared()));
  await mount(<Probe />);
  assert.ok(link());
  expect(owner.getSnapshot()).toBe(before);
  expect(calls).toBe(0);
  expect(link().shareTape).toBeNull();
  expect(link().recordingTape).toBeNull();
  expect(link().walkthrough).toBeUndefined();
});

test("an inline laboratory shares an absolute standalone URL for its own accepted settings", async () => {
  const owner = createMe03Session("location-inline-share");
  const before = owner.getSnapshot();
  function Probe() {
    const view = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getServerSnapshot);
    const link = useLabTapeLink(ME03_TAPE, owner, view.accepted?.parameters, true, undefined, {
      restoreFromLocation: false,
    });
    return <LabTapeLink link={link} sharePath="/lab/me-03/" />;
  }
  history.replaceState(
    {},
    "",
    "/papers/mass-energy/?detail=2&tape=" + encodeTapePermalink(shared()) + "#s0-p7",
  );
  await mount(<Probe />);
  const value = () =>
    container.querySelector<HTMLInputElement>('[data-testid="selectable-url"]')?.value ?? "";
  await until(() => value() !== "", "The inline instance must prepare a shareable recording.");
  const url = new URL(value());
  expect(url.origin).toBe(window.location.origin);
  expect(url.pathname).toBe("/lab/me-03/");
  expect([...url.searchParams.keys()]).toEqual(["tape"]);
  expect(url.hash).toBe("");
  const decoded = decodeTapePermalink(url);
  assert.equal(decoded.kind, "success");
  expect(decoded.tape.initialConditions.boundary).toBe(ME03_TAPE.defaults.boundary);
  expect(owner.getSnapshot()).toBe(before);
  expect(container.querySelector('[data-experiment-recorder="me-03"]')).not.toBeNull();
});

test("history navigation restores each tape and its form while an independent instance stays unchanged", async () => {
  const owners = {
    primary: createMe03Session("history-primary"),
    independent: createMe03Session("history-independent"),
  };
  const independentBefore = owners.independent.getSnapshot();
  const callbacks: string[] = [];
  function Probe({ name }: { name: keyof typeof owners }) {
    const owner = owners[name];
    const view = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getServerSnapshot);
    const [form, setForm] = useState(owner.acceptedParameters());
    useLabTapeLink(
      ME03_TAPE,
      owner,
      view.accepted?.parameters,
      true,
      (parameters) => {
        setForm(parameters);
        callbacks.push(name);
      },
      { restoreFromLocation: name === "primary" },
    );
    return <input aria-label={`${name} boundary`} readOnly value={form.boundary} />;
  }
  history.replaceState({}, "", "/lab/me-03/");
  await mount(
    <>
      <Probe name="primary" />
      <Probe name="independent" />
    </>,
  );
  const defaults = tapeForSettings(ME03_TAPE, ME03_TAPE.defaults);
  assert.ok(defaults);
  for (const [index, tape] of [shared(), defaults].entries()) {
    await visit(`/lab/me-03/?tape=${encodeTapePermalink(tape)}`);
    await until(
      () => callbacks.length === index + 1,
      "A history entry must restore without remounting the laboratory.",
    );
    expect(owners.primary.acceptedParameters()).toEqual({
      ...ME03_TAPE.defaults,
      boundary: tape.initialConditions.boundary,
    });
    expect(
      container.querySelector<HTMLInputElement>('[aria-label="primary boundary"]')?.value,
    ).toBe(tape.initialConditions.boundary);
    expect(owners.independent.getSnapshot()).toBe(independentBefore);
    expect(callbacks).toEqual(Array(index + 1).fill("primary"));
  }
});

test("invalid or absent history tapes preserve accepted results and retire stale recovery controls", async () => {
  const owner = createMe03Session("history-refused");
  let current: LabTapeLinkState | undefined;
  let restored = 0;
  function Probe() {
    const view = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getServerSnapshot);
    current = useLabTapeLink(ME03_TAPE, owner, view.accepted?.parameters, true, () => {
      restored += 1;
    });
    return null;
  }
  const tape = shared();
  history.replaceState({}, "", `/lab/me-03/?tape=${encodeTapePermalink(tape)}`);
  await mount(<Probe />);
  await until(() => restored === 1, "The initial recording must restore.");
  const before = owner.getSnapshot();
  await visit("/lab/me-03/?tape=not-a-recording");
  await until(() => Boolean(current?.notice), "An invalid history tape must explain its refusal.");
  expect(owner.getSnapshot()).toBe(before);
  const incompatible = {
    ...tape,
    modelIdentity: { ...tape.modelIdentity, modelVersion: tape.modelIdentity.modelVersion + 1 },
  };
  await visit(`/lab/me-03/?tape=${encodeTapePermalink(incompatible)}`);
  await until(
    () => Boolean(current?.recovery),
    "An incompatible history tape requires an explicit new run.",
  );
  expect(owner.getSnapshot()).toBe(before);
  await visit("/lab/me-03/?theme=dark");
  expect(current?.notice).toBe("");
  expect(current?.recovery).toBeUndefined();
  expect(owner.getSnapshot()).toBe(before);
  expect(restored).toBe(1);
});

test("hash and unrelated query navigation do not replay an unchanged tape over newer work", async () => {
  const owner = createMe03Session("history-unchanged-recording");
  let restored = 0;
  function Probe() {
    const view = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getServerSnapshot);
    useLabTapeLink(ME03_TAPE, owner, view.accepted?.parameters, true, () => {
      restored += 1;
    });
    return null;
  }
  const address = `/lab/me-03/?tape=${encodeTapePermalink(shared())}`;
  history.replaceState({}, "", address);
  await mount(<Probe />);
  await until(() => restored === 1, "The initial tape must restore.");
  await act(async () => {
    expect(owner.apply(ME03_TAPE.defaults).kind).toBe("accepted");
  });
  const changed = owner.getSnapshot();
  for (const destination of [`${address}#explanation`, `${address}&theme=dark#explanation`]) {
    await visit(destination);
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 10)));
    expect(owner.getSnapshot()).toBe(changed);
    expect(restored).toBe(1);
  }
});

for (const destination of ["ordinary URL", "already accepted checkpoint"] as const) {
  test(`navigating to an ${destination} cancels a delayed tape even when the accepted settings are unchanged`, async () => {
    const owner = createMe03Session(`history-canceled-${destination}`);
    const before = owner.getSnapshot();
    let current: LabTapeLinkState | undefined;
    const calls: object[] = [];
    function Probe() {
      const view = useSyncExternalStore(
        owner.subscribe,
        owner.getSnapshot,
        owner.getServerSnapshot,
      );
      current = useLabTapeLink(ME03_TAPE, owner, view.accepted?.parameters, true, (parameters) => {
        calls.push(parameters);
      });
      return null;
    }
    history.replaceState({}, "", `/lab/me-03/?tape=${encodeTapePermalink(shared())}`);
    const held = holdDecompression();
    try {
      await mount(<Probe />);
      await until(held.entered, "The initial tape must reach the actual decompressor.");
      // New decoders use the native stream; only the original stream remains paused.
      held.resumeNative();
      const defaults = tapeForSettings(ME03_TAPE, ME03_TAPE.defaults);
      assert.ok(defaults);
      await visit(
        destination === "ordinary URL"
          ? "/lab/me-03/"
          : `/lab/me-03/?tape=${encodeTapePermalink(defaults)}`,
      );
      if (destination === "already accepted checkpoint")
        await until(
          () => calls.length === 1,
          "The latest URL must restore independently of the previous decoder.",
        );
      const latest = owner.getSnapshot();
      expect(owner.acceptedParameters()).toEqual(ME03_TAPE.defaults);
      if (destination === "ordinary URL") expect(latest).toBe(before);
      await act(async () => {
        held.release();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      });
      await until(held.finished, "The retired decoder must finish delivering its bytes.");
      await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
      expect(owner.getSnapshot()).toBe(latest);
      expect(calls.length).toBe(destination === "ordinary URL" ? 0 : 1);
      expect(current?.notice).toBe("");
      expect(current?.recovery).toBeUndefined();
    } finally {
      held.restore();
    }
  });
}
