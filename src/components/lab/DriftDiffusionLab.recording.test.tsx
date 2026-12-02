import { afterEach, beforeEach, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BM04_PRESETS } from "../../experiments/bm04/definition.ts";
import { BM04_DRAFT_TAPE } from "../../experiments/bm04/draftTape.ts";
import type { PreparedBm04Example } from "../../experiments/bm04/session.ts";
import { encodeTapePermalink } from "../../experiments/permalink/codec.ts";
import { draftTapeForSettings } from "../../experiments/permalink/draftTape.ts";
import {
  type RecordedExperiment,
  readRecordedExperiment,
} from "../../experiments/permalink/recordedExperiments.ts";
import { validateTapeV2 } from "../../experiments/permalink/schema.ts";
import { RetainedSessionProvider } from "../../experiments/store/retainedSession.tsx";
import {
  createSessionRetention,
  type SessionRetention,
} from "../../experiments/store/sessionRetention.ts";
import prepared from "../../generated/bm04-example.json";
import type { LabReference } from "../../reader/stack/stackStore.ts";
import { createContainer, installDom, uninstallDom } from "../../testing/reactDom.ts";
import { createBm04Host } from "../../workers/host/bm04Host.ts";
import type { WorkerChannel } from "../../workers/scheduler/hostScheduler.ts";
import { DriftDiffusionLab } from "./DriftDiffusionLab.tsx";

const example = prepared as PreparedBm04Example;
let root: Root | null = null;
let retention: SessionRetention | null = null;
const disposals: (() => void)[] = [];
beforeEach(async () => {
  await installDom({ intersections: "visible" });
  window.history.replaceState({}, "", "/lab/bm-04/");
  // Happy DOM navigates download anchors instead of saving their files. Capture the real Blob
  // below, but keep that unsupported navigation from replacing the mounted laboratory's URL.
  document.addEventListener("click", (event) => {
    if (event.target instanceof HTMLAnchorElement && event.target.hasAttribute("download"))
      event.preventDefault();
  });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  retention?.dispose();
  retention = null;
  for (const dispose of disposals.splice(0)) dispose();
  await uninstallDom();
});

async function until(predicate: () => boolean) {
  const deadline = performance.now() + 10000;
  while (!predicate()) {
    assert(performance.now() < deadline, "The mounted BM-04 action must finish.");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 2)));
  }
}

function lab() {
  const found = document.querySelector<HTMLElement>('[data-instrument-id="bm-04"]');
  assert(found);
  return found;
}
function recorder() {
  const found = lab().querySelector<HTMLElement>('[data-experiment-recorder="bm-04"]');
  assert(found);
  return found;
}
function button(text: string, within: ParentNode = lab()) {
  const found = [...within.querySelectorAll<HTMLButtonElement>("button")].find(
    (element) => element.textContent === text,
  );
  assert(found, text);
  return found;
}
async function click(text: string, within?: ParentNode) {
  await act(async () => button(text, within).click());
}
function inputValue(name: string) {
  const input = lab().querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`);
  assert(input);
  return input.value;
}

function ownerChannels(holdChannel?: number) {
  const channels: { disposed: boolean; waiting: boolean; requests: number; release(): void }[] = [];
  const factory = (): WorkerChannel => {
    const index = channels.length;
    let listener: ((message: unknown) => void) | null = null;
    let failure: (() => void) | null = null;
    let held: unknown;
    const channel = {
      disposed: false,
      waiting: false,
      requests: 0,
      release() {
        const message = held;
        held = undefined;
        channel.waiting = false;
        if (message) listener?.(message);
      },
    };
    channels.push(channel);
    const host = createBm04Host((message) => {
      if (index === holdChannel && message.messageKind === "result") {
        held = structuredClone(message);
        channel.waiting = true;
      } else listener?.(structuredClone(message));
    }, example.sourceDigest);
    disposals.push(host.dispose);
    return {
      send(message) {
        if ((message as { messageKind?: string }).messageKind === "request") channel.requests++;
        void host.receive(structuredClone(message)).catch(() => failure?.());
      },
      listen(onMessage, onError) {
        listener = onMessage;
        failure = onError;
        queueMicrotask(host.hello);
        return () => {
          listener = null;
          failure = null;
        };
      },
      dispose() {
        channel.disposed = true;
        host.dispose();
      },
    };
  };
  return { factory, channels };
}

async function mount(holdChannel?: number, restoreFromLocation = false) {
  const owner = ownerChannels(holdChannel);
  root = createRoot(createContainer());
  await act(async () =>
    root?.render(
      <DriftDiffusionLab
        example={example}
        instanceId="recording-bm04"
        restoreFromLocation={restoreFromLocation}
        workerFactory={owner.factory}
      />,
    ),
  );
  return owner;
}

async function applyKicksOff() {
  await click(BM04_PRESETS["naegeli-zero-force"].label);
  await click("Apply settings");
  await until(
    () => lab().getAttribute("data-pending") === "false" && !button("Save starting point").disabled,
  );
}

async function download(): Promise<RecordedExperiment> {
  const original = URL.createObjectURL;
  const saved: { current: Blob | null } = { current: null };
  URL.createObjectURL = (blob) => {
    assert(blob instanceof Blob);
    saved.current = blob;
    return "blob:bm04-recording-test";
  };
  try {
    await click("Download recording JSON", recorder());
    assert(saved.current);
    const parsed = readRecordedExperiment(await saved.current.text(), "bm-04", validateTapeV2);
    assert(parsed.kind === "accepted");
    return parsed.value;
  } finally {
    URL.createObjectURL = original;
  }
}

function incomingSettings(path = "/lab/bm-04/") {
  const tape = draftTapeForSettings(BM04_DRAFT_TAPE, BM04_PRESETS["mismatched-kicks"].parameters);
  assert(tape);
  window.history.replaceState({}, "", `${path}?tape=${encodeTapePermalink(tape)}`);
}

test("a standalone drift lab still loads shared settings into the form without calculating", async () => {
  incomingSettings();
  const owner = await mount(undefined, true);
  await until(() => Number(inputValue("m")) === 2);
  expect(owner.channels).toHaveLength(0);
  expect(lab().getAttribute("data-execution-label")).toBe("static");
  expect(button("Save starting point").disabled).toBe(true);
  expect(lab().querySelector("[data-tape-loaded]")?.textContent).toContain(
    "settings are in the form",
  );
});

test("an inline drift lab ignores the page URL while recording and replaying its own calculation", async () => {
  incomingSettings("/papers/brownian-motion/");
  const owner = await mount();
  expect(owner.channels).toHaveLength(0);
  expect(Number(inputValue("m"))).toBe(example.parameters.m);
  expect(button("Save starting point").disabled).toBe(true);
  await applyKicksOff();
  const firstRun = lab().getAttribute("data-run-id");
  expect(lab().getAttribute("data-currency-state")).toBe("accepted");
  expect(lab().getAttribute("data-execution-label")).toBe("host");
  await click("Save starting point", recorder());
  const first = await download();
  const firstTape = first.stops[0]?.tape;
  assert(firstTape);
  expect(lab().querySelector("[data-tape-loaded]")).toBeNull();
  expect(lab().querySelector("[data-tape-notice]")).toBeNull();
  const shareUrl = () =>
    lab().querySelector<HTMLInputElement>('[data-testid="selectable-url"]')?.value;
  await until(() => Boolean(shareUrl()));
  expect(new URL(shareUrl() as string).pathname).toBe("/lab/bm-04/");
  expect(firstTape.acceptedCheckpoint.digest).toMatch(/^host:sha256:[a-f0-9]{64}$/);
  expect(firstTape.initialConditions).toEqual(BM04_PRESETS["naegeli-zero-force"].parameters);
  expect(firstTape.events).toEqual([]);

  await click(BM04_PRESETS["zero-force-relaxation"].label);
  await click("Apply settings");
  await until(
    () =>
      lab().getAttribute("data-pending") === "false" &&
      !button("Save current scientific checkpoint").disabled,
  );
  expect(lab().getAttribute("data-run-id")).not.toBe(firstRun);
  await click("Save current scientific checkpoint", recorder());
  const second = await download();
  expect(second.stops).toHaveLength(2);
  expect(second.stops[1]?.tape.initialConditions.m).toBe(1);
  expect(second.stops[1]?.tape.acceptedCheckpoint.digest).not.toBe(
    firstTape.acceptedCheckpoint.digest,
  );
  const versionBeforeInspect = lab().getAttribute("data-snapshot-version");
  const select = recorder().querySelector<HTMLSelectElement>("select");
  assert(select);
  await act(async () => {
    select.value = "0";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(lab().getAttribute("data-snapshot-version")).toBe(versionBeforeInspect);
  await click("Restore saved stop", recorder());
  await until(() => recorder().querySelector('[data-recording-outcome="replayed"]') !== null);
  expect(inputValue("m")).toBe("0");
  expect(inputValue("profile")).toBe("step");
  expect(lab().getAttribute("data-currency-state")).toBe("accepted");
  expect(recorder().textContent).toContain("verified the recorded scientific checkpoint");
  expect((await download()).stops[0]?.tape).toEqual(firstTape);
});

test("a slower checkpoint restore preserves a newer unapplied draft and still captures accepted settings", async () => {
  const owner = await mount(1);
  await applyKicksOff();
  await click("Save starting point", recorder());
  const first = (await download()).stops[0]?.tape;
  assert(first);
  await click(BM04_PRESETS["zero-force-relaxation"].label);
  await click("Apply settings");
  await until(() => lab().getAttribute("data-pending") === "false");
  await click("Restore saved stop", recorder());
  await until(() => owner.channels[1]?.waiting === true);
  await click(BM04_PRESETS["mismatched-kicks"].label);
  await act(async () => owner.channels[1]?.release());
  await until(() => recorder().querySelector('[data-recording-outcome="replayed"]') !== null);
  expect(inputValue("m")).toBe("2");
  expect(lab().textContent).toContain("Your newer entries are still in the form");
  await until(() => !button("Save current scientific checkpoint").disabled);
  await click("Save current scientific checkpoint", recorder());
  const exported = await download();
  expect(exported.stops[1]?.tape.initialConditions.m).toBe(0);
  expect(exported.stops[1]?.tape.acceptedCheckpoint.digest).toBe(first.acceptedCheckpoint.digest);
});

test("a computed density survives reader eviction and returns through explicit verified recovery", async () => {
  const owner = ownerChannels();
  retention = createSessionRetention({ maxIdleSessions: 0 });
  const cache = retention;
  const reference: { current: LabReference | null } = { current: null };
  const remember = (next: LabReference) => {
    reference.current = next;
  };
  const frame = (previous: LabReference | null) => (
    <RetainedSessionProvider
      cache={cache}
      placementKey="/papers/brownian-motion/s3/drift"
      instanceId="reader-bm04"
      previous={previous}
      onReference={remember}
    >
      <DriftDiffusionLab
        example={example}
        instanceId="reader-bm04"
        restoreFromLocation={false}
        workerFactory={owner.factory}
      />
    </RetainedSessionProvider>
  );
  root = createRoot(createContainer());
  await act(async () => root?.render(frame(null)));
  await applyKicksOff();
  await click("Save starting point", recorder());
  const recorded = (await download()).stops[0]?.tape;
  assert(recorded);
  await until(() => Boolean(reference.current?.compactTape));
  const saved = reference.current;
  assert(saved);
  await act(async () => root?.render(<p>Return to the paper</p>));
  await until(() => owner.channels.every((channel) => channel.disposed));
  const beforeReturn = owner.channels.length;
  await act(async () => root?.render(frame(saved)));
  expect(owner.channels).toHaveLength(beforeReturn);
  expect(lab().querySelector('[data-worker-reader-recovery="ready"]')).not.toBeNull();
  expect(button("Save starting point").disabled).toBe(true);
  await click("Recalculate saved comparison");
  await until(() => lab().querySelector('[data-worker-reader-recovery="restored"]') !== null);
  await until(() => !button("Save starting point").disabled);
  expect(inputValue("m")).toBe("0");
  expect(Number(inputValue("F"))).toBe(0);
  expect(inputValue("profile")).toBe("step");
  expect(lab().getAttribute("data-currency-state")).toBe("accepted");
  await click("Save starting point", recorder());
  expect((await download()).stops[0]?.tape.acceptedCheckpoint.digest).toBe(
    recorded.acceptedCheckpoint.digest,
  );
});
