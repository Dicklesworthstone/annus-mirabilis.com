import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act, type ComponentType, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import bm05Example from "../../generated/bm05-example.json";
import bm06Example from "../../generated/bm06-example.json";
import bm07Example from "../../generated/bm07-example.json";
import bm08Example from "../../generated/bm08-example.json";
import lq01Example from "../../generated/lq01-example.json";
import sr03Example from "../../generated/sr03-example.json";
import {
  createContainer,
  installDom,
  removeContainer,
  uninstallDom,
} from "../../testing/reactDom.ts";
import { createLq01Host } from "../../workers/host/lq01Host.ts";
import { BM02_DRAFT_TAPE } from "../bm02/draftTape.ts";
import { DEFAULT_BM02_INPUTS } from "../bm02/session.ts";
import { BM05_DRAFT_TAPE } from "../bm05/draftTape.ts";
import { BM06_DRAFT_TAPE } from "../bm06/draftTape.ts";
import { BM07_DRAFT_TAPE } from "../bm07/draftTape.ts";
import { BM08_DRAFT_TAPE } from "../bm08/draftTape.ts";
import type { ExperimentViewProps } from "../dispatch.tsx";
import { LQ01_DRAFT_TAPE } from "../lq01/draftTape.ts";
import { LQ02_DRAFT_TAPE } from "../lq02/draftTape.ts";
import { DEFAULT_LQ02_INPUTS } from "../lq02/session.ts";
import { SR03_DRAFT_TAPE } from "../sr03/draftTape.ts";
import Bm02View from "../views/bm02View.tsx";
import Bm05View from "../views/bm05View.tsx";
import Bm06View from "../views/bm06View.tsx";
import Bm07View from "../views/bm07View.tsx";
import Bm08View from "../views/bm08View.tsx";
import Lq01View from "../views/lq01View.tsx";
import Lq02View from "../views/lq02View.tsx";
import Sr03View from "../views/sr03View.tsx";
import { decodeTapePermalink, encodeTapePermalink } from "./codec.ts";
import { type DraftTapeBinding, draftTapeForSettings } from "./draftTape.ts";
import { isScientificCheckpoint } from "./recordedExperiments.ts";
import { settingsFromTape } from "./sessionTape.ts";
import type { TapeV2 } from "./types.ts";

// Exercise the actual reader adapters: they pass restoreFromLocation=false themselves. A hook
// probe would miss the call-site bug that disabled every recorder when ignoring the paper URL.
const laboratories: readonly {
  id: string;
  View: ComponentType<ExperimentViewProps>;
  binding: DraftTapeBinding;
  parameters: Readonly<Record<string, unknown>>;
  field: string;
  key: string;
  incoming: number | string;
}[] = [
  {
    id: "bm-02",
    View: Bm02View,
    binding: BM02_DRAFT_TAPE,
    parameters: DEFAULT_BM02_INPUTS,
    field: 'input[name="Np"]',
    key: "Np",
    incoming: 2000,
  },
  {
    id: "lq-02",
    View: Lq02View,
    binding: LQ02_DRAFT_TAPE,
    parameters: DEFAULT_LQ02_INPUTS,
    field: 'input[id$="-T"]',
    key: "T",
    incoming: 1800,
  },
  {
    id: "bm-05",
    View: Bm05View,
    binding: BM05_DRAFT_TAPE,
    parameters: bm05Example.parameters,
    field: 'input[name="seed"]',
    key: "seed",
    incoming: "2024",
  },
  {
    id: "bm-06",
    View: Bm06View,
    binding: BM06_DRAFT_TAPE,
    parameters: bm06Example.parameters,
    field: 'input[name="T"]',
    key: "T",
    incoming: 300,
  },
  {
    id: "bm-07",
    View: Bm07View,
    binding: BM07_DRAFT_TAPE,
    parameters: bm07Example.parameters,
    field: 'select[name="d"]',
    key: "d",
    incoming: 1,
  },
  {
    id: "bm-08",
    View: Bm08View,
    binding: BM08_DRAFT_TAPE,
    parameters: bm08Example.parameters,
    field: 'select[name="dt"]',
    key: "dt",
    incoming: 2,
  },
  {
    id: "sr-03",
    View: Sr03View,
    binding: SR03_DRAFT_TAPE,
    parameters: sr03Example.parameters,
    field: 'input[id$="-v"]',
    key: "v",
    incoming: 0.8,
  },
  {
    id: "lq-01",
    View: Lq01View,
    binding: LQ01_DRAFT_TAPE,
    parameters: lq01Example.parameters,
    field: 'input[id$="-delta"]',
    key: "delta",
    incoming: 1.5,
  },
];

const mounted: { root: Root; container: HTMLElement }[] = [];
let previousWorker: unknown;
let workers = 0;
let sequence = 0;

beforeEach(async () => {
  await installDom({ intersections: "visible" });
  previousWorker = (globalThis as { Worker?: unknown }).Worker;
  workers = 0;
  (globalThis as { Worker?: unknown }).Worker = class {
    constructor() {
      workers++;
      throw new Error("Opening or sharing an inline worked example must not start a worker.");
    }
  };
});

afterEach(async () => {
  for (const { root, container } of mounted.splice(0)) {
    await act(async () => root.unmount());
    removeContainer(container);
  }
  (globalThis as { Worker?: unknown }).Worker = previousWorker;
  await uninstallDom();
});

async function mount(children: ReactNode) {
  const container = createContainer();
  const root = createRoot(container);
  mounted.push({ root, container });
  await act(async () => root.render(children));
  return container;
}

async function until(check: () => boolean) {
  const end = Date.now() + 10_000;
  while (!check()) {
    assert.ok(Date.now() < end, "The inline recording or share action must finish.");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 2)));
  }
}

function field(scope: ParentNode, selector: string) {
  const found = scope.querySelector<HTMLInputElement | HTMLSelectElement>(selector);
  assert.ok(found, `The real view must expose ${selector}.`);
  return found;
}

function button(scope: ParentNode, label: string) {
  const found = [...scope.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.trim() === label,
  );
  assert.ok(found, `The mounted view must offer ${label}.`);
  return found;
}

async function press(scope: ParentNode, label: string) {
  const control = button(scope, label);
  expect(control.disabled).toBe(false);
  await act(async () => control.click());
}

async function change(control: HTMLInputElement | HTMLSelectElement, value: string) {
  if (control.tagName === "SELECT") {
    await act(async () => {
      control.value = value;
      control.dispatchEvent(new Event("change", { bubbles: true }));
    });
    return;
  }
  // Happy DOM does not dispatch React's input change plugin. Invoke the actual mounted handler.
  const key = Object.keys(control).find((name) => name.startsWith("__reactProps$"));
  assert.ok(key);
  const props = (control as unknown as Record<string, { onChange(event: unknown): void }>)[key];
  assert.ok(props?.onChange);
  await act(async () => {
    control.value = value;
    props.onChange({ target: control, currentTarget: control });
  });
}

function recorder(scope: ParentNode, id: string) {
  const found = scope.querySelector<HTMLElement>(`[data-experiment-recorder="${id}"]`);
  assert.ok(found, "The actual inline laboratory must offer its recorder.");
  return found;
}

function laboratory(scope: ParentNode, id: string) {
  const found = scope.querySelector<HTMLElement>(`[data-instrument-id="${id}"]`);
  assert.ok(found);
  return found;
}

async function shared(scope: ParentNode, id: string): Promise<TapeV2> {
  await until(() =>
    Boolean(scope.querySelector<HTMLInputElement>('[data-testid="selectable-url"]')?.value),
  );
  const url = new URL(field(scope, '[data-testid="selectable-url"]').value);
  expect(url.pathname).toBe(`/lab/${id}/`);
  expect([...url.searchParams.keys()]).toEqual(["tape"]);
  expect(url.hash).toBe("");
  const decoded = decodeTapePermalink(url);
  assert.ok(decoded.kind === "success", "The visible canonical share URL must decode.");
  expect(decoded.tape.experimentId).toBe(id);
  return decoded.tape;
}

function paperLocation(binding: DraftTapeBinding, parameters: Readonly<Record<string, unknown>>) {
  const tape = draftTapeForSettings(binding, parameters);
  assert.ok(tape, "The incoming paper tape must be valid for this very laboratory.");
  window.history.replaceState(
    null,
    "",
    `/papers/brownian-motion/?open=instrument-view:${binding.environment.experimentId}&tape=${encodeTapePermalink(tape)}#s2`,
  );
  return window.location.href;
}

describe("recording and sharing from actual inline laboratory adapters", () => {
  for (const { id, View, binding, parameters, field: selector, key, incoming } of laboratories) {
    test(`${id} ignores the paper tape while offering its own recording, walkthrough, and canonical share`, async () => {
      expect(parameters[key]).not.toBe(incoming);
      const href = paperLocation(binding, { ...parameters, [key]: incoming });
      const instanceId = `inline-tape-${id}-${sequence++}`;
      const container = await mount(
        <View instanceId={instanceId} mode={null} presentation="standard" />,
      );
      expect(laboratory(container, id).dataset.instanceId).toBe(instanceId);
      expect(field(container, selector).value).toBe(String(parameters[key]));
      expect(container.querySelector(`[data-walkthrough-player="${id}"]`)).not.toBeNull();
      expect(recorder(container, id).textContent).toContain("Save and replay your own experiment");
      const tape = await shared(container, id);
      expect(settingsFromTape(tape.initialConditions, binding.defaults)).toMatchObject(parameters);
      expect(field(container, selector).value).toBe(String(parameters[key]));
      expect(
        container.querySelector("[data-tape-loaded], [data-tape-notice], [data-worker-tape-link]"),
      ).toBeNull();
      expect(workers).toBe(0);
      expect(window.location.href).toBe(href);
    });
  }

  test("two real BM02 views save independent accepted settings and load a saved stop only into its own form", async () => {
    const href = paperLocation(BM02_DRAFT_TAPE, { ...DEFAULT_BM02_INPUTS, Np: 3000 });
    const first = await mount(
      <Bm02View
        instanceId={`inline-osmosis-a-${sequence++}`}
        mode={null}
        presentation="standard"
      />,
    );
    const second = await mount(
      <Bm02View
        instanceId={`inline-osmosis-b-${sequence++}`}
        mode={null}
        presentation="standard"
      />,
    );
    const firstLab = laboratory(first, "bm-02"),
      secondLab = laboratory(second, "bm-02");
    const firstVersion = firstLab.dataset.snapshotVersion,
      secondVersion = secondLab.dataset.snapshotVersion;
    const recording = recorder(first, "bm-02");
    await press(recording, "Save starting point");
    await change(field(first, 'input[name="Np"]'), "2000");
    expect(firstLab.dataset.snapshotVersion).toBe(firstVersion);
    expect((await shared(first, "bm-02")).initialConditions.Np).toBe(1000);
    expect(field(second, 'input[name="Np"]').value).toBe("1000");
    await press(first, "Apply settings");
    expect(firstLab.dataset.snapshotVersion).not.toBe(firstVersion);
    expect((await shared(first, "bm-02")).initialConditions.Np).toBe(2000);
    await press(recording, "Save current accepted settings");
    expect(recording.textContent).toContain("2 of 64 saved stops");
    await change(field(recording, "select"), "0");
    const acceptedVersion = firstLab.dataset.snapshotVersion;
    await press(recording, "Load saved settings into form");
    expect(field(first, 'input[name="Np"]').value).toBe("1000");
    expect(firstLab.dataset.snapshotVersion).toBe(acceptedVersion);
    expect((await shared(first, "bm-02")).initialConditions.Np).toBe(2000);
    await press(first, "Apply settings");
    expect((await shared(first, "bm-02")).initialConditions.Np).toBe(1000);
    expect(secondLab.dataset.snapshotVersion).toBe(secondVersion);
    expect((await shared(second, "bm-02")).initialConditions.Np).toBe(1000);
    expect(recorder(second, "bm-02").querySelector("select")).toBeNull();
    expect(workers).toBe(0);
    expect(window.location.href).toBe(href);
  });

  test("a real inline wave view saves and verifies a scientific checkpoint without changing its sibling or paper URL", async () => {
    let requests = 0;
    // Keep the real browser channel, scheduler, host, evaluator, capture and verifier. Only the
    // Worker transport runs locally, so this exercises a cheap deterministic scientific replay.
    (globalThis as { Worker?: unknown }).Worker = class extends EventTarget {
      private readonly host: ReturnType<typeof createLq01Host>;
      constructor(url: URL) {
        super();
        assert.ok(String(url).endsWith("/lq01Worker.ts"));
        workers++;
        this.host = createLq01Host(
          (message) =>
            this.dispatchEvent(new MessageEvent("message", { data: structuredClone(message) })),
          lq01Example.sourceDigest,
        );
        queueMicrotask(() => this.host.hello());
      }
      postMessage(message: unknown) {
        requests++;
        void this.host
          .receive(structuredClone(message))
          .catch(() => this.dispatchEvent(new Event("error")));
      }
      terminate() {
        this.host.dispose();
      }
    };
    const href = paperLocation(LQ01_DRAFT_TAPE, { ...lq01Example.parameters, delta: 2.5 });
    const first = await mount(
      <Lq01View instanceId={`inline-wave-a-${sequence++}`} mode={null} presentation="standard" />,
    );
    const second = await mount(
      <Lq01View instanceId={`inline-wave-b-${sequence++}`} mode={null} presentation="standard" />,
    );
    const firstLab = laboratory(first, "lq-01"),
      secondLab = laboratory(second, "lq-01");
    const firstVersion = firstLab.dataset.snapshotVersion,
      secondVersion = secondLab.dataset.snapshotVersion;
    expect(workers).toBe(0);
    await change(field(first, 'input[id$="-delta"]'), "1.5");
    expect(firstLab.dataset.snapshotVersion).toBe(firstVersion);
    expect((await shared(first, "lq-01")).initialConditions.delta).toBe(
      lq01Example.parameters.delta,
    );
    expect(workers).toBe(0);
    await press(first, "Apply settings");
    await until(
      () =>
        firstLab.dataset.snapshotVersion !== firstVersion && firstLab.dataset.pending === "false",
    );
    const recording = recorder(first, "lq-01");
    await until(() => !button(recording, "Save starting point").disabled);
    const firstTape = await shared(first, "lq-01");
    expect(firstTape.initialConditions.delta).toBe(1.5);
    expect(isScientificCheckpoint(firstTape.acceptedCheckpoint)).toBe(true);
    const beforeSave = requests;
    await press(recording, "Save starting point");
    expect(requests).toBe(beforeSave);
    await change(field(first, 'input[id$="-delta"]'), "2");
    const beforeSecond = firstLab.dataset.snapshotVersion;
    await press(first, "Apply settings");
    await until(
      () =>
        firstLab.dataset.snapshotVersion !== beforeSecond && firstLab.dataset.pending === "false",
    );
    expect((await shared(first, "lq-01")).initialConditions.delta).toBe(2);
    await press(recording, "Restore saved stop");
    await until(() => recording.querySelector('[data-recording-outcome="replayed"]') !== null);
    expect(field(first, 'input[id$="-delta"]').value).toBe("1.5");
    expect((await shared(first, "lq-01")).initialConditions.delta).toBe(1.5);
    expect(recording.textContent).toContain("verified the recorded scientific checkpoint");
    expect(requests).toBeGreaterThan(beforeSave);
    expect(field(second, 'input[id$="-delta"]').value).toBe(String(lq01Example.parameters.delta));
    expect(secondLab.dataset.snapshotVersion).toBe(secondVersion);
    expect((await shared(second, "lq-01")).initialConditions.delta).toBe(
      lq01Example.parameters.delta,
    );
    expect(window.location.href).toBe(href);
  });
});
