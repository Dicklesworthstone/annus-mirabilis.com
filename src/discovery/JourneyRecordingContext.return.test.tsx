import { afterAll, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act, StrictMode, useMemo, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { ME03_DEFAULTS } from "../experiments/me03/definition.ts";
import { createMe03Session } from "../experiments/me03/session.ts";
import { ME03_TAPE } from "../experiments/me03/tape.ts";
import { encodeTapePermalinkInBrowser } from "../experiments/permalink/browserCodec.ts";
import { useLabTapeLink } from "../experiments/permalink/LabTapeLink.tsx";
import {
  captureSynchronousScientificTape,
  restoreSynchronousScientificTape,
} from "../experiments/permalink/synchronousScientificTape.ts";
import type { WorkerWalkthroughTarget } from "../experiments/permalink/walkthroughActions.ts";
import { chapterInvestigationSession } from "../reader/chapterInvestigationSession.ts";
import { TestLogger } from "../testing/log/logger.ts";
import { createContainer, installDom, uninstallDom, waitForDom } from "../testing/reactDom.ts";
import {
  createJourneyRecordingReturnStore,
  JourneyRecordingProvider,
  useJourneyRecording,
  useJourneyRecordingPublisher,
  useJourneyRecordingReturn,
} from "./JourneyRecordingContext.tsx";
import { JOURNEY_SOURCE_NAVIGATION } from "./journeys/sourceNavigation.ts";
import {
  type JourneyRecordingReturnResolution,
  resolveJourneyRecordingReturn,
} from "./sourceHandoff.ts";

const logger = new TestLogger("journey-recording-return-owner");
afterAll(() => logger.flush());
const navigation = JOURNEY_SOURCE_NAVIGATION.find((item) => item.paper === "mass-energy");
assert(navigation);
let serial = 0;
const owner = () => chapterInvestigationSession(createMe03Session(`journey-return-${++serial}`));
type Owner = ReturnType<typeof owner>;

function target(session: Owner): WorkerWalkthroughTarget {
  return {
    kind: "worker",
    experimentId: "me-03",
    async restore(tape, signal) {
      const result = await restoreSynchronousScientificTape(ME03_TAPE, session, tape, { signal });
      return result.kind === "restored"
        ? { kind: "restored" as const }
        : {
            kind: "not-restored" as const,
            notice:
              result.kind === "not-restored"
                ? result.notice
                : "No recorded calculation was restored.",
          };
    },
  };
}

function source(session: Owner, recordingTarget = target(session)) {
  return { recordingTarget, readoutOwner: { binding: ME03_TAPE, session } };
}

async function incoming(emittedEnergy = 37) {
  const recorded = owner();
  assert.equal(recorded.apply({ ...ME03_DEFAULTS, emittedEnergy }).kind, "accepted");
  const captured = await captureSynchronousScientificTape(ME03_TAPE, recorded);
  assert(captured.kind === "captured", JSON.stringify(captured));
  const encoded = await encodeTapePermalinkInBrowser(captured.tape, { includePredictions: false });
  assert(navigation);
  const jump = navigation.jumps[0];
  assert(jump);
  const resolution = await resolveJourneyRecordingReturn(
    `?journey=mass-energy&journey-source=${jump.id}&journey-recording=${encoded}`,
    "/discover/mass-energy/",
    navigation,
  );
  assert(resolution.kind === "ready", JSON.stringify(resolution));
  return resolution;
}

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Delay delivery to the real scientific restorer; never replace its calculation or result. */
function delayed(real: WorkerWalkthroughTarget) {
  const gate = deferred();
  let signal: AbortSignal | undefined;
  let calls = 0;
  const recordingTarget: WorkerWalkthroughTarget = {
    ...real,
    async restore(tape, currentSignal) {
      signal = currentSignal;
      calls++;
      await gate.promise;
      return real.restore(tape, currentSignal);
    },
  };
  return { recordingTarget, release: gate.resolve, signal: () => signal, calls: () => calls };
}

describe("an admitted guide recording restores only its registered scientific owner", () => {
  test("arrival preserves the current experiment and an explicit restore uses that same owner", async () => {
    const primary = owner();
    const comparison = owner();
    comparison.apply({ ...ME03_DEFAULTS, emittedEnergy: 99 });
    const before = primary.getSnapshot().accepted;
    const comparisonBefore = comparison.getSnapshot().accepted;
    const store = createJourneyRecordingReturnStore("me-03");
    const recording = await incoming();
    store.register("me-03", source(primary));
    store.replaceIncoming(recording);
    expect(store.getSnapshot().phase).toBe("ready");
    expect(primary.getSnapshot().accepted).toBe(before);
    await store.restore();
    expect(store.getSnapshot().phase).toBe("restored");
    expect(primary.acceptedParameters().emittedEnergy).toBe(37);
    expect(primary.getSnapshot().accepted).not.toBe(before);
    expect(comparison.getSnapshot().accepted).toBe(comparisonBefore);
    primary.apply({ ...ME03_DEFAULTS, emittedEnergy: 52 });
    expect(store.getSnapshot().phase).toBe("ready");
    expect(store.getSnapshot().notice).toContain("changed since");
    store.reset();
    logger.log({ testId: "explicit-primary-owner-restore", outcome: "passed" });
  });

  test("a recording waits for its primary owner and ignores foreign publisher registrations", async () => {
    const primary = owner();
    const store = createJourneyRecordingReturnStore("me-03");
    store.replaceIncoming(await incoming());
    expect(store.getSnapshot().phase).toBe("waiting");
    expect(store.getSnapshot().canRestore).toBe(false);
    await store.restore();
    expect(primary.acceptedParameters().emittedEnergy).toBe(ME03_DEFAULTS.emittedEnergy);
    store.register("me-03", source(primary));
    expect(store.getSnapshot().phase).toBe("ready");
    expect(store.getSnapshot().notice).toBe("");
    const before = store.getSnapshot();
    store.register("lq-08", source(owner()))();
    store.register("me-03", source(owner(), { ...target(owner()), experimentId: "lq-08" }))();
    expect(store.getSnapshot()).toBe(before);
    await store.restore();
    expect(primary.acceptedParameters().emittedEnergy).toBe(37);
    store.reset();
    logger.log({ testId: "primary-owner-registration-admission", outcome: "passed" });
  });

  test("cancel aborts the genuine restore and a late result cannot overwrite the canceled state", async () => {
    const primary = owner();
    const before = primary.getSnapshot().accepted;
    const held = delayed(target(primary));
    const store = createJourneyRecordingReturnStore("me-03");
    store.register("me-03", source(primary, held.recordingTarget));
    store.replaceIncoming(await incoming());
    const pending = store.restore();
    expect(store.getSnapshot().phase).toBe("restoring");
    expect(store.getSnapshot().canRestore).toBe(false);
    await store.restore();
    expect(held.calls()).toBe(1);
    store.cancel();
    expect(held.signal()?.aborted).toBe(true);
    const canceled = store.getSnapshot();
    expect(canceled.phase).toBe("ready");
    held.release();
    await pending;
    expect(store.getSnapshot()).toBe(canceled);
    expect(primary.getSnapshot().accepted).toBe(before);
    store.reset();
    logger.log({ testId: "abort-and-ignore-late-canceled-result", outcome: "passed" });
  });

  for (const [name, replacement] of [
    ["loading", null],
    ["none", { kind: "none" }],
    ["invalid", { kind: "invalid", notice: "The new address has no usable recording." }],
  ] as const) {
    test(`history replacement with ${name} aborts replay and keeps the replacement`, async () => {
      const primary = owner();
      const before = primary.getSnapshot().accepted;
      const held = delayed(target(primary));
      const store = createJourneyRecordingReturnStore("me-03");
      store.register("me-03", source(primary, held.recordingTarget));
      store.replaceIncoming(await incoming());
      const pending = store.restore();
      store.replaceIncoming(replacement);
      expect(held.signal()?.aborted).toBe(true);
      const next = store.getSnapshot();
      expect(next.phase).toBe(name);
      held.release();
      await pending;
      expect(store.getSnapshot()).toBe(next);
      expect(primary.getSnapshot().accepted).toBe(before);
      store.reset();
      logger.log({ testId: `history-${name}-aborts-old-entry`, outcome: "passed" });
    });
  }

  test("a newer admitted recording survives an older completion and restores independently", async () => {
    const primary = owner();
    const held = delayed(target(primary));
    const store = createJourneyRecordingReturnStore("me-03");
    store.register("me-03", source(primary, held.recordingTarget));
    store.replaceIncoming(await incoming());
    const pending = store.restore();
    const newer = await incoming(73);
    store.replaceIncoming(newer);
    held.release();
    await pending;
    expect(store.getSnapshot().incoming).toBe(newer);
    expect(store.getSnapshot().phase).toBe("ready");
    expect(primary.acceptedParameters().emittedEnergy).toBe(ME03_DEFAULTS.emittedEnergy);
    await store.restore();
    expect(primary.acceptedParameters().emittedEnergy).toBe(73);
    expect(store.getSnapshot().phase).toBe("restored");
    store.reset();
    logger.log({ testId: "new-admitted-context-outlives-old-completion", outcome: "passed" });
  });

  test("owner replacement aborts replay and an old cleanup cannot remove the replacement owner", async () => {
    const first = owner();
    const second = owner();
    const held = delayed(target(first));
    const store = createJourneyRecordingReturnStore("me-03");
    const oldCleanup = store.register("me-03", source(first, held.recordingTarget));
    store.replaceIncoming(await incoming());
    const pending = store.restore();
    store.register("me-03", source(second));
    expect(held.signal()?.aborted).toBe(true);
    oldCleanup();
    expect(store.getSnapshot().canRestore).toBe(true);
    held.release();
    await pending;
    await store.restore();
    expect(first.acceptedParameters().emittedEnergy).toBe(ME03_DEFAULTS.emittedEnergy);
    expect(second.acceptedParameters().emittedEnergy).toBe(37);
    expect(store.getSnapshot().phase).toBe("restored");
    store.reset();
    logger.log({ testId: "owner-replacement-aborts-old-registration", outcome: "passed" });
  });

  test("renewing the identical target, binding and session does not interrupt its restore", async () => {
    const primary = owner();
    const held = delayed(target(primary));
    const store = createJourneyRecordingReturnStore("me-03");
    const oldCleanup = store.register("me-03", source(primary, held.recordingTarget));
    store.replaceIncoming(await incoming());
    const pending = store.restore();
    store.register("me-03", source(primary, held.recordingTarget));
    oldCleanup();
    expect(held.signal()?.aborted).toBe(false);
    expect(store.getSnapshot().phase).toBe("restoring");
    held.release();
    await pending;
    expect(store.getSnapshot().phase).toBe("restored");
    expect(primary.acceptedParameters().emittedEnergy).toBe(37);
    store.reset();
    logger.log({ testId: "stable-owner-identity-survives-registration", outcome: "passed" });
  });

  for (const newerStatus of ["refused", "accepted"] as const) {
    test(`a newer ${newerStatus} owner cannot qualify an older completed replay`, async () => {
      const primary = owner();
      const real = target(primary);
      const verified = deferred();
      const finish = deferred();
      const held: WorkerWalkthroughTarget = {
        ...real,
        async restore(tape, signal) {
          const result = await real.restore(tape, signal);
          assert.equal(result.kind, "restored");
          verified.resolve();
          await finish.promise;
          return result;
        },
      };
      const store = createJourneyRecordingReturnStore("me-03");
      store.register("me-03", source(primary, held));
      store.replaceIncoming(await incoming());
      const pending = store.restore();
      await verified.promise;
      if (newerStatus === "refused") primary.validationStateChanged("invalid");
      else expect(primary.apply({ ...ME03_DEFAULTS, emittedEnergy: 99 }).kind).toBe("accepted");
      const newerPublication = primary.getSnapshot().accepted;
      finish.resolve();
      await pending;
      expect(store.getSnapshot().phase).toBe("not-restored");
      expect(store.getSnapshot().notice).toContain("laboratory changed");
      expect(primary.getSnapshot().status).toBe(newerStatus);
      expect(primary.getSnapshot().accepted).toBe(newerPublication);
      expect(primary.acceptedParameters().emittedEnergy).toBe(newerStatus === "accepted" ? 99 : 37);
      store.reset();
      logger.log({
        testId: `newer-${newerStatus}-publication-cannot-qualify-older-restore`,
        outcome: "passed",
      });
    });
  }

  test("a real scientific mismatch refuses without silently applying a new calculation", async () => {
    const primary = owner();
    const before = primary.getSnapshot().accepted;
    const valid = await incoming();
    const wrongDigest = `${valid.tape.acceptedCheckpoint.digest.slice(0, -1)}${valid.tape.acceptedCheckpoint.digest.endsWith("0") ? "1" : "0"}`;
    const store = createJourneyRecordingReturnStore("me-03");
    store.register("me-03", source(primary));
    store.replaceIncoming({
      ...valid,
      tape: {
        ...valid.tape,
        acceptedCheckpoint: { ...valid.tape.acceptedCheckpoint, digest: wrongDigest },
      },
    });
    await store.restore();
    expect(store.getSnapshot().phase).toBe("not-restored");
    expect(store.getSnapshot().notice).toContain("do not match");
    expect(primary.getSnapshot().accepted).toBe(before);
    store.reset();
    logger.log({ testId: "scientific-refusal-preserves-accepted-owner", outcome: "passed" });
  });

  test("foreign recordings and private predictions cannot become an actionable incoming return", async () => {
    const primary = owner();
    const before = primary.getSnapshot().accepted;
    const valid = await incoming();
    const store = createJourneyRecordingReturnStore("me-03");
    store.register("me-03", source(primary));
    const rejected: JourneyRecordingReturnResolution[] = [
      { ...valid, tape: { ...valid.tape, experimentId: "lq-08" } },
      { ...valid, target: { ...valid.target, laboratory: "lq-08" } },
      {
        ...valid,
        tape: {
          ...valid.tape,
          predictions: [
            {
              promptId: "me-03-predict-sealed-box",
              form: "verbal",
              payload: { choiceIndex: 0, choiceText: "A local private explanation." },
            },
          ],
        },
      },
    ];
    for (const resolution of rejected) {
      store.replaceIncoming(resolution);
      expect(store.getSnapshot().phase).toBe("invalid");
      expect(store.getSnapshot().canRestore).toBe(false);
      await store.restore();
      expect(primary.getSnapshot().accepted).toBe(before);
    }
    store.reset();
    logger.log({ testId: "private-and-foreign-return-refused", outcome: "passed" });
  });
});

describe("the provider keeps restoration separate from accepted recording capture", () => {
  test("capture eligibility changes leave the stable primary restore target registered", async () => {
    await installDom();
    const host = createContainer();
    const root = createRoot(host);
    const primary = owner();
    const hold = deferred();
    let activeSignal: AbortSignal | undefined;
    let returned: ReturnType<typeof useJourneyRecordingReturn> = null;
    let captured: ReturnType<typeof useJourneyRecording> = null;
    function Publisher({ canRecord }: { canRecord: boolean }) {
      const view = useSyncExternalStore(
        primary.subscribe,
        primary.getSnapshot,
        primary.getServerSnapshot,
      );
      const link = useLabTapeLink(ME03_TAPE, primary, view.accepted?.parameters, true, undefined, {
        restoreFromLocation: false,
      });
      const actual = link.recordingTarget;
      const held = useMemo<WorkerWalkthroughTarget | undefined>(() => {
        if (actual?.kind !== "worker") return undefined;
        return {
          ...actual,
          async restore(tape, signal) {
            activeSignal = signal;
            await hold.promise;
            return actual.restore(tape, signal);
          },
        };
      }, [actual]);
      useJourneyRecordingPublisher("me-03", { ...link, recordingTarget: held }, true, canRecord);
      return null;
    }
    function Probe() {
      returned = useJourneyRecordingReturn();
      captured = useJourneyRecording();
      return null;
    }
    const currentReturn = () => returned;
    const currentCapture = () => captured;
    const render = (canRecord: boolean) => {
      assert(navigation);
      return (
        <StrictMode>
          <JourneyRecordingProvider navigation={navigation}>
            <Publisher canRecord={canRecord} />
            <Probe />
          </JourneyRecordingProvider>
        </StrictMode>
      );
    };
    try {
      const recording = await incoming();
      await act(async () => root.render(render(true)));
      await waitForDom(() => currentCapture()?.state.kind === "ready", "Real capture is ready.");
      const initial = currentReturn();
      assert(initial);
      await act(async () => initial.replaceIncoming(recording));
      let pending: Promise<void> | undefined;
      await act(async () => {
        pending = initial.restore();
      });
      expect(currentReturn()?.state.phase).toBe("restoring");
      await act(async () => root.render(render(false)));
      expect(currentCapture()?.state.kind).toBe("none");
      expect(activeSignal?.aborted).toBe(false);
      expect(currentReturn()?.restore).toBe(initial.restore);
      expect(currentReturn()?.replaceIncoming).toBe(initial.replaceIncoming);
      await act(async () => {
        hold.resolve();
        await pending;
      });
      expect(currentReturn()?.state.phase).toBe("restored");
      expect(primary.acceptedParameters().emittedEnergy).toBe(37);
      await act(async () => primary.validationStateChanged("invalid"));
      expect(currentReturn()?.state.canRestore).toBe(true);
      await act(async () => initial.restore());
      expect(primary.getSnapshot().status).toBe("accepted");
      expect(currentReturn()?.state.phase).toBe("restored");
      logger.log({ testId: "stable-provider-target-independent-of-capture", outcome: "passed" });
    } finally {
      hold.resolve();
      await act(async () => root.unmount());
      host.remove();
      await uninstallDom();
    }
  });

  test("provider unmount aborts a replay even if its adapter delivers the result later", async () => {
    await installDom();
    const host = createContainer();
    const root = createRoot(host);
    const primary = owner();
    const before = primary.getSnapshot().accepted;
    const held = delayed(target(primary));
    let returned: ReturnType<typeof useJourneyRecordingReturn> = null;
    function Publisher() {
      useJourneyRecordingPublisher(
        "me-03",
        { notice: "", shareTape: null, ...source(primary, held.recordingTarget) },
        true,
        false,
      );
      returned = useJourneyRecordingReturn();
      return null;
    }
    const current = () => returned;
    let unmounted = false;
    try {
      const recording = await incoming();
      assert(navigation);
      await act(async () =>
        root.render(
          <JourneyRecordingProvider navigation={navigation}>
            <Publisher />
          </JourneyRecordingProvider>,
        ),
      );
      const actions = current();
      assert(actions);
      await act(async () => actions.replaceIncoming(recording));
      let pending: Promise<void> | undefined;
      await act(async () => {
        pending = actions.restore();
      });
      expect(held.signal()?.aborted).toBe(false);
      await act(async () => root.unmount());
      unmounted = true;
      expect(held.signal()?.aborted).toBe(true);
      held.release();
      await pending;
      expect(primary.getSnapshot().accepted).toBe(before);
      logger.log({ testId: "provider-unmount-aborts-owner-restore", outcome: "passed" });
    } finally {
      held.release();
      if (!unmounted) await act(async () => root.unmount());
      host.remove();
      await uninstallDom();
    }
  });
});
