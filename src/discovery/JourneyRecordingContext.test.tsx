import { afterAll, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PhotoelectricLab } from "../components/lab/lq08/PhotoelectricLab.tsx";
import { BoundaryLedgerLab } from "../components/lab/me03/BoundaryLedgerLab.tsx";
import { TracerLab } from "../components/lab/TracerLab.tsx";
import { createLq08Session } from "../experiments/lq08/session.ts";
import { LQ08_TAPE } from "../experiments/lq08/tape.ts";
import { ME03_DEFAULTS } from "../experiments/me03/definition.ts";
import { createMe03Session } from "../experiments/me03/session.ts";
import { ME03_TAPE } from "../experiments/me03/tape.ts";
import {
  decodeTapePermalinkInBrowser,
  encodeTapePermalinkInBrowser,
} from "../experiments/permalink/browserCodec.ts";
import type { LabTapeLinkState } from "../experiments/permalink/LabTapeLink.tsx";
import {
  captureSynchronousScientificTape,
  type SynchronousScientificSession,
} from "../experiments/permalink/synchronousScientificTape.ts";
import type { TapeV2 } from "../experiments/permalink/types.ts";
import { applyWorkerSettings } from "../experiments/permalink/workerSessionTape.ts";
import {
  installPredictPersistence,
  REMEMBERS_NOTHING,
} from "../experiments/predict/predictPersistence.ts";
import { chapterInvestigationSession } from "../reader/chapterInvestigationSession.ts";
import { bm01Laboratory, bm01ReplayFixture } from "../testing/bm01ReplayHarness.ts";
import { TestLogger } from "../testing/log/logger.ts";
import { createContainer, installDom, uninstallDom, waitForDom } from "../testing/reactDom.ts";
import {
  createJourneyRecordingStore,
  JourneyRecordingProvider,
  type JourneyRecordingState,
  useJourneyRecording,
} from "./JourneyRecordingContext.tsx";
import { JOURNEY_SOURCE_NAVIGATION } from "./journeys/sourceNavigation.ts";

const logger = new TestLogger("journey-source-recording");
afterAll(() => logger.flush());

type RecordingStore = ReturnType<typeof createJourneyRecordingStore>;
let serial = 0;
const owner = () => chapterInvestigationSession(createMe03Session(`journey-source-${++serial}`));

async function captured(session: SynchronousScientificSession): Promise<TapeV2> {
  const result = await captureSynchronousScientificTape(ME03_TAPE, session);
  assert.equal(result.kind, "captured", JSON.stringify(result));
  assert(result.kind === "captured");
  return result.tape;
}

function link(
  session: SynchronousScientificSession,
  recordingTape: TapeV2 | null,
  shareTape = recordingTape,
): LabTapeLinkState {
  return { notice: "", shareTape, recordingTape, readoutOwner: { binding: ME03_TAPE, session } };
}

async function stateOfKind(store: RecordingStore, kind: JourneyRecordingState["kind"]) {
  const deadline = Date.now() + 3000;
  for (;;) {
    const state = store.getCurrent();
    if (state.kind === kind) return state;
    assert(
      Date.now() < deadline,
      `The real recording did not reach ${kind}: ${JSON.stringify(state)}`,
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 2));
  }
}

async function ready(store: RecordingStore) {
  const state = await stateOfKind(store, "ready");
  assert(state.kind === "ready");
  return state;
}

async function decoded(encoded: string) {
  const result = await decodeTapePermalinkInBrowser(encoded);
  assert(result.kind === "success", JSON.stringify(result));
  return result.tape;
}

describe("a source detour carries its current accepted scientific recording", () => {
  test("the real ME03 capture survives the browser codec and removes prediction text", async () => {
    const session = owner();
    expect(session.apply({ ...ME03_DEFAULTS, emittedEnergy: 12 }).kind).toBe("accepted");
    const tape = await captured(session);
    const recorded: TapeV2 = {
      ...tape,
      predictions: [
        {
          promptId: "me-03-predict-sealed-box",
          form: "verbal",
          payload: { choiceIndex: 1, choiceText: "A private explanation that must stay local." },
        },
      ],
    };
    const before = session.getSnapshot();
    const store = createJourneyRecordingStore("me-03");
    const stop = store.register("me-03", link(session, recorded));
    try {
      expect(store.getCurrent().kind).toBe("preparing");
      const restored = await decoded((await ready(store)).encoded);
      expect(restored.initialConditions.emittedEnergy).toBe(12);
      expect(restored.acceptedCheckpoint.digest).toBe(tape.acceptedCheckpoint.digest);
      expect(restored.acceptedCheckpoint.digest).toMatch(/^host:sha256:[a-f0-9]{64}$/);
      expect(restored.predictions).toBeUndefined();
      expect(session.getSnapshot()).toBe(before);
      logger.log({
        testId: "real-owner-private-capture",
        instrumentId: "me-03",
        outcome: "passed",
      });
    } finally {
      stop();
    }
  });

  test("the recording replaces a retained share tape, and null recording removes it immediately", async () => {
    const session = owner();
    const retained = await captured(session);
    expect(session.apply({ ...ME03_DEFAULTS, emittedEnergy: 24 }).kind).toBe("accepted");
    const recording = await captured(session);
    const store = createJourneyRecordingStore("me-03");
    const stop = store.register("me-03", link(session, recording, retained));
    try {
      const saved = await decoded((await ready(store)).encoded);
      expect(saved.initialConditions.emittedEnergy).toBe(24);
      expect(saved.acceptedCheckpoint.digest).not.toBe(retained.acceptedCheckpoint.digest);
      const clear = store.register("me-03", link(session, null, retained));
      expect(store.getCurrent().kind).toBe("none");
      stop();
      expect(store.getCurrent().kind).toBe("none");
      clear();
      logger.log({ testId: "recording-not-retained-share", outcome: "passed" });
    } finally {
      store.reset();
    }
  });

  test("pending and refused real-owner attempts invalidate links before another render", async () => {
    const session = owner();
    const store = createJourneyRecordingStore("me-03");
    store.register("me-03", link(session, await captured(session)));
    await ready(store);
    const transitions: { status: string; link: string }[] = [];
    const unsubscribe = session.subscribe(() => {
      transitions.push({ status: session.getSnapshot().status, link: store.getCurrent().kind });
    });
    try {
      const accepted = session.getSnapshot().accepted;
      expect(session.apply({ ...ME03_DEFAULTS, mode: "box-1906", boxMass: -1 }).kind).toBe(
        "refused",
      );
      expect(session.getSnapshot().accepted).toBe(accepted);
      expect(
        transitions.some((row) => row.status === "pending" && row.link === "unavailable"),
      ).toBe(true);
      expect(store.getCurrent().kind).toBe("unavailable");
      session.validationStateChanged("restored");
      await ready(store);
      session.validationStateChanged("invalid");
      expect(store.getSnapshot().kind).toBe("unavailable");
      session.validationStateChanged("restored");
      await ready(store);
      expect(session.apply({ ...ME03_DEFAULTS, emittedEnergy: 42 }).kind).toBe("accepted");
      expect(store.getCurrent().kind).toBe("unavailable");
      logger.log({ testId: "pending-refused-and-replaced-publication", outcome: "passed" });
    } finally {
      unsubscribe();
      store.reset();
    }
  });

  test("native-event reads detect a changed accepted snapshot even without a subscription", async () => {
    const session = owner();
    const recordingTape = await captured(session);
    const store = createJourneyRecordingStore("me-03");
    store.register("me-03", {
      recordingTape,
      readoutOwner: { binding: ME03_TAPE, session: { getSnapshot: session.getSnapshot } },
    });
    try {
      await ready(store);
      session.apply({ ...ME03_DEFAULTS, emittedEnergy: 17 });
      expect(store.getSnapshot().kind).toBe("ready");
      expect(store.getCurrent().kind).toBe("unavailable");
      logger.log({ testId: "native-event-freshness-without-notification", outcome: "passed" });
    } finally {
      store.reset();
    }
  });

  test("an older compression finishing last cannot replace the new accepted calculation", async () => {
    const releases: (() => Promise<void>)[] = [];
    const delayed: typeof encodeTapePermalinkInBrowser = (tape, options) =>
      new Promise((resolve, reject) => {
        expect(options).toEqual({ includePredictions: false });
        releases.push(async () => {
          try {
            resolve(await encodeTapePermalinkInBrowser(tape, options));
          } catch (error) {
            reject(error);
          }
        });
      });
    const session = owner();
    const store = createJourneyRecordingStore("me-03", delayed);
    const oldCleanup = store.register("me-03", link(session, await captured(session)));
    try {
      expect(releases).toHaveLength(1);
      session.apply({ ...ME03_DEFAULTS, emittedEnergy: 51 });
      expect(store.getCurrent().kind).toBe("unavailable");
      store.register("me-03", link(session, await captured(session)));
      expect(store.getCurrent().kind).toBe("preparing");
      expect(releases).toHaveLength(2);
      const oldEncoding = releases[0];
      const newEncoding = releases[1];
      assert(oldEncoding && newEncoding);
      await newEncoding();
      const newest = await ready(store);
      expect((await decoded(newest.encoded)).initialConditions.emittedEnergy).toBe(51);
      oldCleanup();
      await oldEncoding();
      expect(store.getCurrent()).toBe(newest);
      logger.log({ testId: "out-of-order-real-compression", outcome: "passed" });
    } finally {
      store.reset();
    }
  });

  test("replaced owners disconnect and their later cleanup cannot erase the current recording", async () => {
    const first = owner();
    const second = owner();
    second.apply({ ...ME03_DEFAULTS, emittedEnergy: 63 });
    const store = createJourneyRecordingStore("me-03");
    const oldCleanup = store.register("me-03", link(first, await captured(first)));
    await ready(store);
    const currentCleanup = store.register("me-03", link(second, await captured(second)));
    try {
      oldCleanup();
      const current = await ready(store);
      expect((await decoded(current.encoded)).initialConditions.emittedEnergy).toBe(63);
      first.validationStateChanged("invalid");
      expect(store.getCurrent()).toBe(current);
      currentCleanup();
      expect(store.getCurrent().kind).toBe("none");
      second.apply(ME03_DEFAULTS);
      expect(store.getCurrent().kind).toBe("none");
      logger.log({ testId: "owner-replacement-and-cleanup", outcome: "passed" });
    } finally {
      store.reset();
    }
  });

  test("foreign publishers are ignored and a tape without its matching accepted owner is unavailable", async () => {
    const session = owner();
    const tape = await captured(session);
    const store = createJourneyRecordingStore("me-03");
    store.register("me-03", link(session, tape));
    try {
      const current = await ready(store);
      const ignore = store.register("lq-08", link(session, null));
      ignore();
      expect(store.getCurrent()).toBe(current);
      store.register("me-03", { recordingTape: tape });
      expect(store.getCurrent().kind).toBe("unavailable");
      store.register("me-03", link(session, { ...tape, experimentId: "lq-08" }));
      expect(store.getCurrent().kind).toBe("unavailable");
      logger.log({ testId: "matching-owner-required", outcome: "passed" });
    } finally {
      store.reset();
    }
  });
  test("a real codec refusal clears readiness and a later valid recording can recover", async () => {
    const session = owner();
    const tape = await captured(session);
    const store = createJourneyRecordingStore("me-03");
    store.register("me-03", link(session, tape));
    try {
      await ready(store);
      store.register("me-03", link(session, { ...tape, mode: "" }));
      expect(store.getCurrent().kind).toBe("preparing");
      await stateOfKind(store, "unavailable");
      expect(store.getCurrent().kind).toBe("unavailable");
      store.register("me-03", link(session, tape));
      expect((await decoded((await ready(store)).encoded)).experimentId).toBe("me-03");
      logger.log({ testId: "real-codec-refusal-and-recovery", outcome: "passed" });
    } finally {
      store.reset();
    }
  });
});

describe("the mounted primary laboratory publishes through the journey provider", () => {
  test("a refused BM01 form clears the source recording while preserving its real accepted trial", async () => {
    const fixture = await bm01ReplayFixture();
    const laboratory = bm01Laboratory(fixture);
    const outcome = await applyWorkerSettings(laboratory.session, {
      ...fixture.example.parameters,
      seed: "9007199254740993",
      a: 2e-6,
      interval: 0.5,
    });
    assert(outcome.kind === "restored", JSON.stringify(outcome));
    await installDom({ intersections: "visible" });
    installPredictPersistence(REMEMBERS_NOTHING);
    const host = createContainer();
    const root = createRoot(host);
    const navigation = JOURNEY_SOURCE_NAVIGATION.find((item) => item.paper === "brownian-motion");
    assert(navigation);
    let current: ReturnType<typeof useJourneyRecording> = null;
    function Probe() {
      current = useJourneyRecording();
      return null;
    }
    const getCurrent = () => current?.getCurrent();
    try {
      await act(async () =>
        root.render(
          <JourneyRecordingProvider navigation={navigation}>
            <TracerLab
              example={fixture.example}
              session={laboratory.session}
              workerFactory={laboratory.factory}
              journeyRecording
            />
            <Probe />
          </JourneyRecordingProvider>,
        ),
      );
      await waitForDom(
        () => getCurrent()?.kind === "ready",
        "The real pinned Brownian worker should supply the captured trial.",
      );
      const accepted = laboratory.session.getSnapshot().accepted;
      const first = getCurrent();
      assert(first?.kind === "ready");
      expect((await decoded(first.encoded)).acceptedCheckpoint.scientificState).toBeDefined();
      const radius = host.querySelector<HTMLInputElement>('input[name="a"]');
      const form = radius?.closest("form");
      assert(radius && form);
      const key = Object.keys(radius).find((name) => name.startsWith("__reactProps$"));
      assert(key);
      const props = () =>
        (
          radius as unknown as Record<
            string,
            {
              onChange(event: { target: { value: string } }): void;
            }
          >
        )[key];
      await act(async () => props()?.onChange({ target: { value: "-1" } }));
      expect(getCurrent()?.kind).toBe("ready");
      await act(async () => {
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(laboratory.session.getSnapshot().accepted).toBe(accepted);
      expect(laboratory.session.getSnapshot().status).toBe("accepted");
      expect(host.querySelector("[data-refusal-code]")).not.toBeNull();
      expect(getCurrent()?.kind).toBe("none");
      await act(async () => props()?.onChange({ target: { value: "2" } }));
      await act(async () => {
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      await waitForDom(
        () => getCurrent()?.kind === "ready",
        "A valid accepted trial should re-enable the source recording.",
      );
      const restored = getCurrent();
      assert(restored?.kind === "ready");
      const tape = await decoded(restored.encoded);
      expect(tape.experimentId).toBe("bm-01");
      expect(tape.initialConditions.a).toBe(2e-6);
      expect(tape.seed).toBe("9007199254740993");
      expect(laboratory.session.getSnapshot().accepted).not.toBe(accepted);
      logger.log({ testId: "mounted-bm01-refusal-with-real-pinned-worker", outcome: "passed" });
    } finally {
      await act(async () => root.unmount());
      laboratory.session.disconnect();
      host.remove();
      installPredictPersistence(REMEMBERS_NOTHING);
      await uninstallDom();
    }
  }, 30_000);

  test("ME03 opts in, follows the same owner in StrictMode, and ignores a second laboratory", async () => {
    await installDom({ intersections: "visible" });
    installPredictPersistence(REMEMBERS_NOTHING);
    const host = createContainer();
    const root = createRoot(host);
    const primary = owner();
    const comparison = owner();
    comparison.apply({ ...ME03_DEFAULTS, emittedEnergy: 99 });
    const navigation = JOURNEY_SOURCE_NAVIGATION.find((item) => item.paper === "mass-energy");
    assert(navigation);
    let current: ReturnType<typeof useJourneyRecording> = null;
    function Probe() {
      current = useJourneyRecording();
      return <output data-recording-state={current?.state.kind ?? "outside"} />;
    }
    const render = (enabled: boolean) => (
      <StrictMode>
        <JourneyRecordingProvider navigation={navigation}>
          <BoundaryLedgerLab
            session={primary}
            restoreFromLocation={false}
            showComparison={false}
            journeyRecording={enabled}
          />
          <BoundaryLedgerLab
            session={comparison}
            restoreFromLocation={false}
            showComparison={false}
          />
          <Probe />
        </JourneyRecordingProvider>
      </StrictMode>
    );
    const getCurrent = () => current?.getCurrent();
    try {
      await act(async () => root.render(render(true)));
      await waitForDom(
        () => getCurrent()?.kind === "ready",
        "The primary ledger should publish its real scientific capture.",
      );
      const initial = getCurrent();
      assert(initial?.kind === "ready");
      expect((await decoded(initial.encoded)).initialConditions.emittedEnergy).toBe(1);
      await act(async () => {
        comparison.apply({ ...ME03_DEFAULTS, emittedEnergy: 100 });
      });
      expect(getCurrent()).toBe(initial);
      await act(async () => {
        primary.apply({ ...ME03_DEFAULTS, emittedEnergy: 77 });
        expect(getCurrent()?.kind).toBe("unavailable");
      });
      await waitForDom(
        () => getCurrent()?.kind === "ready",
        "The newly accepted ledger should replace the previous recording.",
      );
      const changed = getCurrent();
      assert(changed?.kind === "ready");
      expect((await decoded(changed.encoded)).initialConditions.emittedEnergy).toBe(77);
      await act(async () => root.render(render(false)));
      expect(getCurrent()?.kind).toBe("none");
      logger.log({ testId: "mounted-me03-opt-in-and-owner-identity", outcome: "passed" });
    } finally {
      await act(async () => root.unmount());
      host.remove();
      installPredictPersistence(REMEMBERS_NOTHING);
      await uninstallDom();
    }
  });

  test("unlinked LQ08 records for its journey without restoring the URL or adding share controls", async () => {
    const source = createLq08Session("journey-lq08-incoming");
    source.apply({ ...source.acceptedParameters(), frequency: 1e15 });
    const incoming = await captureSynchronousScientificTape(LQ08_TAPE, source);
    assert(incoming.kind === "captured");
    const encoded = await encodeTapePermalinkInBrowser(incoming.tape, {
      includePredictions: false,
    });
    await installDom({ intersections: "visible" });
    installPredictPersistence(REMEMBERS_NOTHING);
    window.history.replaceState(null, "", `/?tape=${encoded}`);
    const host = createContainer();
    const root = createRoot(host);
    const primary = chapterInvestigationSession(createLq08Session("journey-lq08-live"));
    const before = primary.getSnapshot().accepted;
    const navigation = JOURNEY_SOURCE_NAVIGATION.find((item) => item.paper === "light-quanta");
    assert(navigation);
    let current: ReturnType<typeof useJourneyRecording> = null;
    function Probe() {
      current = useJourneyRecording();
      return null;
    }
    const getCurrent = () => current?.getCurrent();
    try {
      await act(async () => {
        root.render(
          <JourneyRecordingProvider navigation={navigation}>
            <PhotoelectricLab
              session={primary}
              linked={false}
              journeyRecording
              showComparison={false}
            />
            <Probe />
          </JourneyRecordingProvider>,
        );
      });
      await waitForDom(
        () => getCurrent()?.kind === "ready",
        "An unlinked primary photoelectric lab should still record for its journey.",
      );
      const saved = getCurrent();
      assert(saved?.kind === "ready");
      const tape = await decoded(saved.encoded);
      expect(tape.experimentId).toBe("lq-08");
      expect(tape.initialConditions.frequency).toBe(primary.acceptedParameters().frequency);
      expect(tape.initialConditions.frequency).not.toBe(1e15);
      expect(primary.getSnapshot().accepted).toBe(before);
      expect(host.querySelector('a[href="/tapes/"]')).toBeNull();
      expect(host.querySelector("[data-experiment-recorder]")).toBeNull();
      expect(host.querySelector('[data-share-form="experiment-preset"]')).toBeNull();
      logger.log({ testId: "unlinked-lq08-capture-without-restoration", outcome: "passed" });
    } finally {
      await act(async () => root.unmount());
      host.remove();
      installPredictPersistence(REMEMBERS_NOTHING);
      await uninstallDom();
    }
  });
});
