import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { TwoLedgersLab } from "../components/lab/me01/TwoLedgersLab.tsx";
import { WalkthroughControl } from "../components/lab/WalkthroughControl.tsx";
import { ME01_DEFAULTS, type Me01Parameters } from "../experiments/me01/definition.ts";
import { createMe01Session, DEFAULT_PREPARED_EXAMPLE } from "../experiments/me01/session.ts";
import { ME01_TAPE } from "../experiments/me01/tape.ts";
import { decodeTapePermalink, encodeTapePermalink } from "../experiments/permalink/codec.ts";
import { type LabTapeBinding, tapeForSettings } from "../experiments/permalink/sessionTape.ts";
import { resolveTeachingTape } from "../experiments/permalink/teachingTapeCatalogue.ts";
import type { TapeV2 } from "../experiments/permalink/types.ts";
import { predictionForLink } from "../experiments/predict/authoredChoice.ts";
import { LOCAL_PREDICT_PERSISTENCE } from "../experiments/predict/localPredictPersistence.ts";
import { writeGlobalPredictEntry } from "../experiments/predict/predictEntry.ts";
import {
  installPredictPersistence,
  REMEMBERS_NOTHING,
} from "../experiments/predict/predictPersistence.ts";
import { getStoredPrompt, readPredictionsDocument } from "../experiments/predict/predictStorage.ts";
import { RetainedSessionProvider } from "../experiments/store/retainedSession.tsx";
import {
  createSessionRetention,
  type PreparedRetainedSession,
  type RetainedSession,
  type SessionRetention,
  type SessionRetentionIdentity,
} from "../experiments/store/sessionRetention.ts";
import labDigests from "../generated/lab-source-digests.json";
import { PREDICT_PROMPTS } from "../generated/predict-prompts.ts";
import { createStorageContext } from "../platform/storage/store.ts";
import { createContainer, installDom, removeContainer, uninstallDom } from "./reactDom.ts";

const EXAMPLE = { ...DEFAULT_PREPARED_EXAMPLE, sourceDigest: labDigests["me-01"] };
const SHARED: Me01Parameters = {
  ...ME01_DEFAULTS,
  frameSpeed: 0.4,
  emissionAngle: 60,
  emittedEnergyRestFrame: 2.5,
  notation: "modern",
  step: "sum-angle",
};

let container: HTMLElement;
let root: Root | null = null;
let retention: SessionRetention;
let owner: RetainedSession | undefined;
let initial: ReturnType<RetainedSession["getSnapshot"]> | undefined;

beforeEach(async () => {
  await installDom();
  window.history.replaceState({}, "", "/lab/me-01/");
  container = createContainer();
  owner = undefined;
  initial = undefined;
  const cache = createSessionRetention();
  // Observe the real retained owner; decoding, validation and replay remain the product's code.
  retention = {
    ...cache,
    prepare<T extends RetainedSession>(
      placementKey: string,
      identity: SessionRetentionIdentity,
      create: (instanceId: string) => T,
    ): PreparedRetainedSession<T> {
      const prepared = cache.prepare(placementKey, identity, create);
      owner = prepared.session;
      initial ??= owner.getSnapshot();
      return prepared;
    },
  };
  installPredictPersistence(LOCAL_PREDICT_PERSISTENCE);
  writeGlobalPredictEntry(createStorageContext(), "predict-first");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  retention.dispose();
  removeContainer(container);
  installPredictPersistence(REMEMBERS_NOTHING);
  await uninstallDom();
});

async function mount(restoreFromLocation = true) {
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <RetainedSessionProvider
        cache={retention}
        placementKey="me01-tape-test"
        instanceId="me01-tape-test"
        previous={null}
        onReference={() => undefined}
      >
        <TwoLedgersLab
          example={EXAMPLE}
          instanceId="me01-tape-test"
          restoreFromLocation={restoreFromLocation}
        />
      </RetainedSessionProvider>,
    );
  });
}

function required<T extends Element = HTMLElement>(selector: string): T {
  const element = container.querySelector<T>(selector);
  assert.ok(element, `The real ME-01 laboratory must contain ${selector}.`);
  return element;
}

function snapshot() {
  assert.ok(owner, "The laboratory must have its real retained owner.");
  return owner.getSnapshot();
}

function field(key: "frameSpeed" | "emissionAngle" | "emittedEnergyRestFrame") {
  return required<HTMLInputElement>(`input[type="text"][id^="${key}-"]`);
}

type Handlers = {
  onChange?: (event: { target: HTMLInputElement; currentTarget: HTMLInputElement }) => void;
  onBlur?: (event: { target: HTMLInputElement }) => void;
};

function handlers(input: HTMLInputElement): Handlers {
  const key = Object.keys(input).find((name) => name.startsWith("__reactProps$"));
  assert.ok(key, "The mounted input must carry React's real handlers.");
  const value = (input as unknown as Record<string, Handlers>)[key];
  assert.ok(value);
  return value;
}

async function edit(value: string, commit = false) {
  const input = field("frameSpeed");
  const change = handlers(input).onChange;
  assert.ok(change);
  await act(async () => {
    input.value = value;
    change({ target: input, currentTarget: input });
  });
  if (commit) {
    const blur = handlers(input).onBlur;
    assert.ok(blur);
    await act(async () => blur({ target: input }));
  }
}

async function click(label: string) {
  const button = [...container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  assert.ok(button, `The laboratory must offer "${label}".`);
  if (label === "Save starting point" || label === "Save current scientific checkpoint") {
    await until(() => !button.disabled);
  }
  expect(button.disabled).toBe(false);
  await act(async () => button.click());
  if (/^Restore (previous |next )?saved stop$/.test(label)) {
    await until(
      () =>
        container.querySelector(
          '[data-experiment-recorder="me-01"] [data-recording-outcome="replayed"]',
        ) !== null,
    );
  }
}

/** Browser compression and restoration can finish after React's initial mount. */
async function until(ready: () => boolean) {
  const deadline = Date.now() + 2000;
  while (!ready()) {
    assert.ok(Date.now() < deadline, "The real ME-01 tape operation did not finish.");
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 5));
    });
  }
}

function sharedTape() {
  const decoded = decodeTapePermalink(
    container.querySelector<HTMLInputElement>('[data-testid="selectable-url"]')?.value ?? "",
  );
  return decoded.kind === "success" ? decoded.tape : undefined;
}

function tape(parameters: Me01Parameters = SHARED): TapeV2 {
  const result = tapeForSettings(ME01_TAPE, parameters);
  assert.ok(result, "The real ME-01 owner must accept the fixture settings.");
  return result;
}

function visit(recorded: TapeV2) {
  window.history.replaceState(
    {},
    "",
    `/lab/me-01/?tape=${encodeTapePermalink(recorded, { includePredictions: true })}`,
  );
}

describe("ME-01 verified links and personal recordings", () => {
  test("a verified shared run restores controls and predictions without overwriting the private original", async () => {
    const prompt = PREDICT_PROMPTS["me-01"]?.[0];
    assert.ok(prompt);
    const privateCandidate = prompt.candidates.find(
      (candidate) => candidate.id !== prompt.supportedCandidateId,
    );
    const sharedCandidate = prompt.candidates.find(
      (candidate) => candidate.id === prompt.supportedCandidateId,
    );
    assert.ok(privateCandidate && sharedCandidate);
    const privateChoice = { form: "candidate" as const, candidateId: privateCandidate.id };
    LOCAL_PREDICT_PERSISTENCE.record("me-01", prompt.promptId, privateChoice);
    visit({
      ...tape(),
      predictions: [
        predictionForLink(prompt.promptId, {
          form: "candidate",
          candidateId: sharedCandidate.id,
        }),
      ],
    });
    await mount();
    await until(
      () =>
        snapshot().accepted?.parameters.frameSpeed === SHARED.frameSpeed &&
        container.querySelector("[data-predict-original]")?.textContent?.trim() ===
          `Recorded prediction: ${sharedCandidate.label}`,
    );
    expect(snapshot().accepted?.parameters).toEqual(SHARED);
    expect(field("frameSpeed").value).toBe("0.4");
    expect(field("emissionAngle").value).toBe("60");
    expect(field("emittedEnergyRestFrame").value).toBe("2.5");
    expect(required('[aria-current="step"]').textContent).toBe("3. The two pulses summed");
    expect(required('[data-testid="predictions-toggle"]')).not.toBeNull();
    expect(
      getStoredPrompt(readPredictionsDocument(createStorageContext()), "me-01", prompt.promptId),
    ).toEqual({ status: "predicted", prediction: privateChoice });
    expect(container.querySelector("[data-tape-notice]")).toBeNull();
    expect(container.textContent).not.toContain("Unknown setting: tape");
    await edit("0.4", true);
    expect(snapshot().accepted?.parameters).toEqual(SHARED);
  });

  test("a corrupt checkpoint keeps the exact accepted result and offers no unverifiable replay", async () => {
    const recorded = tape();
    visit({
      ...recorded,
      acceptedCheckpoint: { ...recorded.acceptedCheckpoint, digest: "host:0000000000000000" },
    });
    await mount();
    await until(() => container.querySelector("[data-tape-notice]") !== null);
    expect(snapshot()).toBe(initial);
    expect(field("frameSpeed").value).toBe(String(EXAMPLE.parameters.frameSpeed));
    expect(container.querySelector("[data-tape-recovery]")).toBeNull();
    expect(container.querySelector("[data-predict-original]")).toBeNull();
  });

  test("an incompatible model keeps the accepted result until an explicit new calculation", async () => {
    const recorded = tape();
    const prompt = PREDICT_PROMPTS["me-01"]?.[0];
    assert.ok(prompt);
    visit({
      ...recorded,
      modelIdentity: {
        ...recorded.modelIdentity,
        modelVersion: recorded.modelIdentity.modelVersion + 1,
      },
      predictions: [
        predictionForLink(prompt.promptId, {
          form: "candidate",
          candidateId: prompt.supportedCandidateId,
        }),
      ],
    });
    await mount();
    await until(() => container.querySelector("[data-tape-notice]") !== null);
    expect(snapshot()).toBe(initial);
    expect(field("frameSpeed").value).toBe(String(EXAMPLE.parameters.frameSpeed));
    expect(container.querySelector("[data-predict-original]")).toBeNull();
    await click("Calculate this checkpoint as a new run");
    expect(snapshot().accepted?.parameters).toEqual(SHARED);
    expect(field("frameSpeed").value).toBe("0.4");
    expect(required("[data-tape-loaded]").textContent).toContain("has not been verified");
    expect(container.querySelector("[data-predict-original]")).toBeNull();
    expect(container.querySelector('[data-testid="predictions-toggle"]')).toBeNull();
    expect(required("[data-predict-gate]").getAttribute("data-predict-gate")).toBe("awaiting");
  });

  test("legacy settings links stay drafts and the share link records only accepted settings", async () => {
    window.history.replaceState({}, "", "/lab/me-01/?v=0.25&phi=60&L=2");
    await mount();
    expect(field("frameSpeed").value).toBe("0.25");
    expect(snapshot()).toBe(initial);
    expect(snapshot().accepted?.parameters).toEqual(EXAMPLE.parameters);
    await until(() => sharedTape()?.initialConditions.frameSpeed === EXAMPLE.parameters.frameSpeed);
    await click("Calculate the linked settings");
    expect(snapshot().accepted?.parameters).toMatchObject({
      frameSpeed: 0.25,
      emissionAngle: 60,
      emittedEnergyRestFrame: 2,
    });
    await until(() => sharedTape()?.initialConditions.frameSpeed === 0.25);
    expect(sharedTape()?.initialConditions.emissionAngle).toBe(60);
    expect(sharedTape()?.initialConditions.emittedEnergyRestFrame).toBe(2);
    expect(container.textContent).not.toContain("The link's settings are in the fields");
  });

  test("an inline instance ignores the primary URL while recording and sharing its own accepted settings", async () => {
    window.history.replaceState({}, "", `/papers/mass-energy/?tape=${encodeTapePermalink(tape())}`);
    await mount(false);
    await until(() => sharedTape()?.initialConditions.frameSpeed === EXAMPLE.parameters.frameSpeed);
    expect(snapshot()).toBe(initial);
    expect(field("frameSpeed").value).toBe(String(EXAMPLE.parameters.frameSpeed));
    expect(container.querySelector("[data-tape-notice]")).toBeNull();
    expect(
      new URL(required<HTMLInputElement>('[data-testid="selectable-url"]').value).pathname,
    ).toBe("/lab/me-01/");
    await edit("0.25", true);
    await until(() => sharedTape()?.initialConditions.frameSpeed === 0.25);
    await click("Save starting point");
    await edit("0.75", true);
    await click("Restore saved stop");
    expect(snapshot().accepted?.parameters.frameSpeed).toBe(0.25);
    expect(field("frameSpeed").value).toBe("0.25");
  });

  test("saved stops exclude drafts and restore controls while clearing a later refused edit", async () => {
    await mount();
    const original = snapshot();
    await edit("0.35");
    expect(snapshot()).toBe(original);
    await until(() => sharedTape()?.initialConditions.frameSpeed === EXAMPLE.parameters.frameSpeed);
    await click("Save starting point");
    await edit("0.25", true);
    const second = snapshot();
    await edit("0.9");
    expect(snapshot()).toBe(second);
    await click("Save current scientific checkpoint");
    expect(required('[data-experiment-recorder="me-01"]').textContent).toContain(
      "2 of 64 saved stops",
    );
    await click("Restore previous saved stop");
    expect(snapshot().accepted?.parameters).toEqual(EXAMPLE.parameters);
    expect(field("frameSpeed").value).toBe(String(EXAMPLE.parameters.frameSpeed));
    const restored = snapshot();
    await edit("1.2", true);
    expect(snapshot()).toBe(restored);
    expect(required('[data-instrument-id="me-01"]').hasAttribute("data-refusal-code")).toBe(true);
    expect(container.querySelector('[role="alert"][data-refusal-code]')).not.toBeNull();
    await click("Restore next saved stop");
    expect(snapshot().accepted?.parameters.frameSpeed).toBe(0.25);
    expect(field("frameSpeed").value).toBe("0.25");
    expect(required('[data-instrument-id="me-01"]').hasAttribute("data-refusal-code")).toBe(false);
    expect(container.querySelector('[role="alert"][data-refusal-code]')).toBeNull();
    expect(required('[data-recording-outcome="replayed"]')).not.toBeNull();
  });

  test("the dated recording waits for an explicit current-model calculation before clearing refused controls", async () => {
    const tapeId = "me-01-two-pulses-2026-11-13";
    const archived = resolveTeachingTape(tapeId);
    assert.ok(archived);
    const originalRecording = structuredClone(archived);
    await mount();
    expect(container.querySelector("[data-walkthrough-recalculate]")).toBeNull();
    await edit("1.2", true);
    const before = snapshot();
    assert.ok(before.accepted);
    expect(container.querySelector('[role="alert"][data-refusal-code]')).not.toBeNull();
    const first = required<HTMLButtonElement>(`button[data-walkthrough="${tapeId}"]`);
    expect(first.getAttribute("data-walkthrough")).toBe(tapeId);
    expect(first.textContent?.trim()).toBe("Play: the two pulses (13 November 2026)");
    await act(async () => first.click());
    expect(
      required('[data-walkthrough-result="refused"]').getAttribute("data-walkthrough-code"),
    ).toBe("tape-artifact-mismatch");
    expect(snapshot()).toBe(before);
    expect(field("frameSpeed").value).toBe("1.2");
    expect(container.querySelector('[role="alert"][data-refusal-code]')).not.toBeNull();
    expect(
      required("[data-walkthrough-recalculate]").getAttribute("data-walkthrough-recalculate"),
    ).toBe(tapeId);

    await click("Calculate with the current model");
    const accepted = snapshot().accepted;
    assert.ok(accepted && accepted.parentRunId);
    expect(accepted.instanceId).toBe(before.accepted.instanceId);
    expect(accepted.runId).not.toBe(before.accepted.runId);
    expect(accepted.parameters).toEqual({
      ...ME01_DEFAULTS,
      frameSpeed: 0.1,
      emissionAngle: 90,
    });
    expect(field("frameSpeed").value).toBe("0.1");
    expect(field("emissionAngle").value).toBe("90");
    expect(field("emittedEnergyRestFrame").value).toBe("1");
    const played = required('[data-walkthrough-result="played"]');
    expect(played.getAttribute("data-walkthrough-new-run")).toBe("true");
    expect(played.textContent).toContain("3 steps");
    expect(played.textContent).toContain("using the current model");
    expect(played.textContent).toContain("recorded identity and checkpoint were not verified");
    expect(played.textContent).toContain("not a reproduced recorded result");
    const lineage = required("[data-walkthrough-lineage]");
    expect(lineage.getAttribute("data-run-id")).toBe(accepted.runId);
    expect(lineage.getAttribute("data-parent-run-id")).toBe(accepted.parentRunId);
    expect(lineage.textContent).toContain(accepted.parentRunId);
    expect(
      required<HTMLAnchorElement>('[data-walkthrough-result="played"] a').getAttribute("href"),
    ).toBe("/tapes/me-01-two-pulses-2026-11-13/");
    expect(container.querySelector('[role="alert"][data-refusal-code]')).toBeNull();
    expect(required('[data-instrument-id="me-01"]').hasAttribute("data-refusal-code")).toBe(false);
    expect(container.querySelector("[data-walkthrough-recalculate]")).toBeNull();
    expect(resolveTeachingTape(tapeId)).toEqual(originalRecording);
    await until(() => sharedTape()?.initialConditions.frameSpeed === 0.1);
    expect(sharedTape()?.initialConditions.emissionAngle).toBe(90);
    expect(sharedTape()?.modelIdentity.artifactDigest).toBe(ME01_TAPE.environment.artifactDigest);
  });

  test("the first walkthrough replays the current two-pulse recording into the form", async () => {
    await mount();
    const button = required<HTMLButtonElement>("button[data-walkthrough]");
    expect(button.getAttribute("data-walkthrough")).toBe("me-01-opposite-pulses-2026-12-09");
    await act(async () => button.click());
    const played = required('[data-walkthrough-result="played"]');
    expect(played.getAttribute("data-walkthrough-new-run")).toBe("false");
    expect(field("frameSpeed").value).toBe("0.1");
    expect(field("emissionAngle").value).toBe("90");
    expect(container.querySelector("[data-walkthrough-recalculate]")).toBeNull();
  });

  test("a real owner without new-run support offers no current-model recovery", async () => {
    const { startNewRun: _unsupported, ...session } = createMe01Session("me01-no-new-run");
    const before = session.getSnapshot();
    let updates = 0;
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <WalkthroughControl binding={ME01_TAPE} session={session} onPlayed={() => updates++} />,
      );
    });
    await click("Play: the two pulses (13 November 2026)");
    expect(
      required('[data-walkthrough-result="refused"]').getAttribute("data-walkthrough-code"),
    ).toBe("tape-artifact-mismatch");
    expect(session.getSnapshot()).toBe(before);
    expect(container.querySelector("[data-walkthrough-recalculate]")).toBeNull();
    expect(container.querySelector("[data-walkthrough-lineage]")).toBeNull();
    expect(updates).toBe(0);
  });

  test("a refused current-model preflight preserves the real owner and announces no accepted settings", async () => {
    const session = createMe01Session("me01-current-model-refusal");
    const before = session.getSnapshot();
    let validations = 0;
    let updates = 0;
    const binding: LabTapeBinding = {
      ...ME01_TAPE,
      validate() {
        validations++;
        return { kind: "refused" };
      },
    };
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <WalkthroughControl binding={binding} session={session} onPlayed={() => updates++} />,
      );
    });
    await click("Play: the two pulses (13 November 2026)");
    expect(validations).toBe(0);
    expect(session.getSnapshot()).toBe(before);
    expect(required("[data-walkthrough-recalculate]")).not.toBeNull();
    await click("Calculate with the current model");
    expect(validations).toBe(1);
    expect(session.getSnapshot()).toBe(before);
    expect(
      required('[data-walkthrough-result="refused"]').getAttribute("data-walkthrough-code"),
    ).toBe("initial-conditions-failed");
    expect(container.querySelector('[data-walkthrough-result="played"]')).toBeNull();
    expect(container.querySelector("[data-walkthrough-recalculate]")).toBeNull();
    expect(container.querySelector("[data-walkthrough-lineage]")).toBeNull();
    expect(updates).toBe(0);
  });

  test("the historical two-pulses choice keeps the current result when its artifact differs", async () => {
    await mount();
    await edit("1.2", true);
    const before = snapshot();
    expect(container.querySelector('[role="alert"][data-refusal-code]')).not.toBeNull();
    await click("Play: the two pulses");
    expect(
      required('[data-walkthrough-result="refused"]').getAttribute("data-walkthrough-code"),
    ).toBe("tape-artifact-mismatch");
    expect(snapshot()).toBe(before);
    expect(field("frameSpeed").value).toBe("1.2");
    expect(container.querySelector('[role="alert"][data-refusal-code]')).not.toBeNull();
    expect(required('[data-instrument-id="me-01"]').hasAttribute("data-refusal-code")).toBe(true);
  });

  test("server markup keeps the complete worked example without transient recording controls", () => {
    container.innerHTML = renderToStaticMarkup(<TwoLedgersLab example={EXAMPLE} />);
    expect(
      required('table[data-view="table-two-ledgers"]').querySelectorAll("tbody tr").length,
    ).toBeGreaterThan(4);
    expect(required("noscript").textContent).toContain("complete worked example");
    expect(container.querySelector("[data-experiment-recorder]")).toBeNull();
    expect(container.querySelector("[data-walkthrough-recalculate]")).toBeNull();
    expect(container.querySelector('[data-testid="selectable-url"]')).toBeNull();
  });
});
