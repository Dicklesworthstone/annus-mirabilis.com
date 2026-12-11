"use client";

import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import type {
  CheckpointReadoutOwner,
  CheckpointReadoutView,
} from "../experiments/permalink/checkpointReadings.ts";
import type { LabTapeLinkState } from "../experiments/permalink/LabTapeLink.tsx";
import type { WorkerWalkthroughTarget } from "../experiments/permalink/walkthroughActions.ts";
import type { JourneyRecordingReturnResolution, JourneySourceNavigation } from "./sourceHandoff.ts";

export type JourneyRecordingState =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "preparing" }>
  | Readonly<{ kind: "unavailable"; notice?: string }>
  | Readonly<{ kind: "ready"; encoded: string }>;

const NONE: JourneyRecordingState = Object.freeze({ kind: "none" });
const PREPARING: JourneyRecordingState = Object.freeze({ kind: "preparing" });
const STALE: JourneyRecordingState = Object.freeze({
  kind: "unavailable",
  notice: "Finish the current calculation before carrying it to the source.",
});
const ENCODING_FAILED: JourneyRecordingState = Object.freeze({
  kind: "unavailable",
  notice: "This calculation could not be prepared for the source link.",
});

type RecordingSource = Pick<LabTapeLinkState, "recordingTape" | "readoutOwner">;
type TapeEncoder =
  typeof import("../experiments/permalink/browserCodec.ts").encodeTapePermalinkInBrowser;
const encodeRecording: TapeEncoder = async (tape, options) => {
  const { encodeTapePermalinkInBrowser } = await import("../experiments/permalink/browserCodec.ts");
  return encodeTapePermalinkInBrowser(tape, options);
};
type CapturedPublication = CheckpointReadoutView["accepted"];
type Registration = {
  source: RecordingSource;
  accepted: CapturedPublication;
  phase: "idle" | "encoding" | "settled";
  unsubscribe?: (() => void) | undefined;
};

/** Read the existing owner only; a source detour never starts or restores a calculation. */
function currentPublication(owner: CheckpointReadoutOwner, laboratory: string) {
  const view = owner.session.getSnapshot();
  const accepted = view.accepted;
  const requested = view.requested;
  if (
    owner.binding.environment.experimentId !== laboratory ||
    view.status !== "accepted" ||
    view.pending ||
    !accepted?.final ||
    accepted.experimentId !== laboratory ||
    !requested ||
    !accepted.instanceId ||
    accepted.instanceId !== requested.instanceId ||
    !accepted.runId ||
    accepted.runId !== requested.runId ||
    accepted.actionIndex === undefined ||
    accepted.actionIndex !== requested.actionIndex
  )
    return null;
  return accepted;
}

/** The encoder argument lets tests delay the real codec without replacing scientific owners. */
export function createJourneyRecordingStore(
  laboratory: string,
  encode: TapeEncoder = encodeRecording,
) {
  let state: JourneyRecordingState = NONE;
  let current: Registration | null = null;
  let generation = 0;
  const listeners = new Set<() => void>();

  function publish(next: JourneyRecordingState) {
    if (state === next) return;
    state = next;
    for (const listener of listeners) listener();
  }

  function fresh(registration: Registration) {
    const { recordingTape, readoutOwner } = registration.source;
    return (
      recordingTape?.tapeVersion === 2 &&
      recordingTape.experimentId === laboratory &&
      readoutOwner !== undefined &&
      registration.accepted !== null &&
      currentPublication(readoutOwner, laboratory) === registration.accepted
    );
  }

  function refresh(registration: Registration) {
    if (current !== registration) return;
    if (!registration.source.recordingTape) {
      generation++;
      registration.phase = "idle";
      publish(NONE);
      return;
    }
    if (!fresh(registration)) {
      generation++;
      registration.phase = "idle";
      publish(STALE);
      return;
    }
    if (registration.phase !== "idle") return;
    const ticket = ++generation;
    registration.phase = "encoding";
    publish(PREPARING);
    void encode(registration.source.recordingTape, { includePredictions: false }).then(
      (encoded) => {
        if (current !== registration || generation !== ticket) return;
        if (!fresh(registration)) {
          refresh(registration);
          return;
        }
        registration.phase = "settled";
        publish({ kind: "ready", encoded });
      },
      () => {
        if (current !== registration || generation !== ticket) return;
        if (!fresh(registration)) {
          refresh(registration);
          return;
        }
        registration.phase = "settled";
        publish(ENCODING_FAILED);
      },
    );
  }

  function reset() {
    generation++;
    const previous = current;
    current = null;
    previous?.unsubscribe?.();
    publish(NONE);
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => state,
    /** Native link events recheck freshness even when an owner does not offer subscriptions. */
    getCurrent: (): JourneyRecordingState =>
      current?.source.recordingTape && !fresh(current) ? STALE : state,
    register(
      sourceLaboratory: string,
      source: RecordingSource,
      accepted: CapturedPublication = source.readoutOwner?.session.getSnapshot().accepted ?? null,
    ) {
      if (sourceLaboratory !== laboratory) return () => {};
      reset();
      const registration: Registration = { source, accepted, phase: "idle" };
      current = registration;
      registration.unsubscribe = source.readoutOwner?.session.subscribe?.(() =>
        refresh(registration),
      );
      refresh(registration);
      return () => {
        // React can clean up a replaced publisher after its successor has registered.
        if (current === registration) reset();
      };
    },
    reset,
  };
}

type IncomingRecording = Extract<JourneyRecordingReturnResolution, { kind: "ready" }>;
export type JourneyRecordingReturnState = Readonly<{
  phase:
    | "none"
    | "loading"
    | "invalid"
    | "waiting"
    | "ready"
    | "restoring"
    | "restored"
    | "not-restored";
  incoming: IncomingRecording | null;
  notice: string;
  canRestore: boolean;
}>;

const NO_RETURN: JourneyRecordingReturnState = Object.freeze({
  phase: "none",
  incoming: null,
  notice: "",
  canRestore: false,
});
const WAIT_FOR_OWNER = "The saved recording is ready. Load the guide's laboratory to restore it.";
const WAIT_FOR_CALCULATION =
  "Wait for the current calculation before restoring the saved recording.";
const OWNER_CHANGED =
  "The laboratory changed before restoration finished. Its current experiment has been kept.";
type ReturnOwner = Readonly<{
  owner: CheckpointReadoutOwner;
  target: WorkerWalkthroughTarget;
}>;
type ReturnRegistration = ReturnOwner & { unsubscribe?: (() => void) | undefined };

function sameReturnOwner(left: ReturnOwner | null, right: ReturnOwner | null) {
  return (
    left !== null &&
    right !== null &&
    left.owner.binding === right.owner.binding &&
    left.owner.session === right.owner.session &&
    left.target === right.target
  );
}

/** Admission and reading never calculate. Only restore() invokes the registered primary owner. */
export function createJourneyRecordingReturnStore(laboratory: string) {
  let state = NO_RETURN;
  let current: ReturnRegistration | null = null;
  let restoredPublication: CapturedPublication = null;
  let generation = 0;
  let operation: {
    controller: AbortController;
    generation: number;
    registration: ReturnOwner;
    incoming: IncomingRecording;
  } | null = null;
  const listeners = new Set<() => void>();

  function publish(next: JourneyRecordingReturnState) {
    if (
      state.phase === next.phase &&
      state.incoming === next.incoming &&
      state.notice === next.notice &&
      state.canRestore === next.canRestore
    )
      return;
    state = next;
    for (const listener of listeners) listener();
  }

  function available() {
    return current !== null && !current.owner.session.getSnapshot().pending;
  }

  function waitingNotice() {
    return current ? WAIT_FOR_CALCULATION : WAIT_FOR_OWNER;
  }

  function refresh() {
    if (!state.incoming || operation) return;
    const canRestore = available();
    if (state.phase === "restored") {
      if (current && currentPublication(current.owner, laboratory) === restoredPublication) return;
      restoredPublication = null;
      publish({
        ...state,
        phase: canRestore ? "ready" : "waiting",
        notice: "The laboratory has changed since this recording was restored.",
        canRestore,
      });
      return;
    }
    publish({
      ...state,
      phase: state.phase === "not-restored" ? "not-restored" : canRestore ? "ready" : "waiting",
      notice:
        !state.notice || state.notice === WAIT_FOR_OWNER || state.notice === WAIT_FOR_CALCULATION
          ? canRestore
            ? ""
            : waitingNotice()
          : state.notice,
      canRestore,
    });
  }

  function stopOperation() {
    generation++;
    const previous = operation;
    operation = null;
    previous?.controller.abort();
    return previous !== null;
  }

  function replaceIncoming(incoming: JourneyRecordingReturnResolution | null) {
    // Clear the old identity before aborting; owner notifications cannot revive the old entry.
    publish(NO_RETURN);
    stopOperation();
    restoredPublication = null;
    if (incoming === null) {
      publish({ ...NO_RETURN, phase: "loading" });
    } else if (incoming.kind === "invalid") {
      publish({ ...NO_RETURN, phase: "invalid", notice: incoming.notice });
    } else if (incoming.kind === "ready") {
      if (
        incoming.tape.tapeVersion !== 2 ||
        incoming.tape.experimentId !== laboratory ||
        incoming.target.laboratory !== laboratory ||
        incoming.context.paper !== incoming.target.paper ||
        (incoming.tape.predictions?.length ?? 0) > 0
      ) {
        publish({
          ...NO_RETURN,
          phase: "invalid",
          notice: "This saved recording cannot be restored in this guide's laboratory.",
        });
        return;
      }
      const canRestore = available();
      publish({
        phase: canRestore ? "ready" : "waiting",
        incoming,
        notice: canRestore ? "" : waitingNotice(),
        canRestore,
      });
    }
  }

  async function restore() {
    if (operation || !state.incoming || !current) return;
    if (!available()) {
      refresh();
      return;
    }
    const active = {
      controller: new AbortController(),
      generation: ++generation,
      registration: current,
      incoming: state.incoming,
    };
    operation = active;
    restoredPublication = null;
    publish({
      ...state,
      phase: "restoring",
      notice: "Checking the saved calculation with this guide's laboratory.",
      canRestore: false,
    });
    const stillCurrent = () =>
      operation === active &&
      generation === active.generation &&
      !active.controller.signal.aborted &&
      state.incoming === active.incoming &&
      sameReturnOwner(current, active.registration);
    try {
      const outcome = await active.registration.target.restore(
        active.incoming.tape,
        active.controller.signal,
      );
      if (!stillCurrent()) return;
      let accepted: CapturedPublication = null;
      if (outcome.kind === "restored") {
        const { currentCheckpointReadings } = await import(
          "../experiments/permalink/checkpointReadings.ts"
        );
        if (!stillCurrent()) return;
        const { tape } = active.incoming;
        const settings = { ...tape.initialConditions };
        // These are recorded controls only. The registered owner remains the digest authority.
        for (const event of tape.events) {
          if (event.actionIndex <= tape.acceptedCheckpoint.acceptedActionIndex)
            settings[event.paramId] = event.value;
        }
        const { owner } = active.registration;
        const view = owner.session.getSnapshot();
        if (currentCheckpointReadings(view, owner.binding, laboratory, settings)) {
          const publication = currentPublication(owner, laboratory);
          if (publication === view.accepted) accepted = publication;
        }
      }
      if (accepted) {
        restoredPublication = accepted;
        publish({
          ...state,
          phase: "restored",
          notice: "The laboratory has reproduced the saved calculation.",
          canRestore: true,
        });
      } else {
        publish({
          ...state,
          phase: "not-restored",
          notice: outcome.kind === "not-restored" ? outcome.notice : OWNER_CHANGED,
          canRestore: available(),
        });
      }
    } catch {
      if (stillCurrent())
        publish({
          ...state,
          phase: "not-restored",
          notice: "The saved calculation could not be restored. Accepted results remain available.",
          canRestore: available(),
        });
    } finally {
      if (operation === active) {
        operation = null;
        refresh();
      }
    }
  }

  function cancel() {
    if (!stopOperation() || !state.incoming) return;
    restoredPublication = null;
    publish({
      ...state,
      phase: available() ? "ready" : "waiting",
      notice: "Restoration stopped. Accepted results remain available.",
      canRestore: available(),
    });
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => state,
    replaceIncoming,
    restore,
    cancel,
    register(
      sourceLaboratory: string,
      source: Pick<LabTapeLinkState, "readoutOwner" | "recordingTarget">,
    ) {
      const owner = source.readoutOwner;
      const target = source.recordingTarget;
      if (
        sourceLaboratory !== laboratory ||
        !owner ||
        owner.binding.environment.experimentId !== laboratory ||
        target?.kind !== "worker" ||
        target.experimentId !== laboratory
      )
        return () => {};
      const registration: ReturnRegistration = { owner, target };
      const previous = current;
      previous?.unsubscribe?.();
      current = registration;
      if (!sameReturnOwner(previous, registration)) {
        const interrupted = stopOperation();
        restoredPublication = null;
        if (interrupted) publish({ ...state, notice: OWNER_CHANGED });
      }
      registration.unsubscribe = owner.session.subscribe?.(refresh);
      refresh();
      return () => {
        if (current !== registration) return;
        registration.unsubscribe?.();
        current = null;
        const interrupted = stopOperation();
        restoredPublication = null;
        if (interrupted) publish({ ...state, notice: OWNER_CHANGED });
        refresh();
      };
    },
    reset() {
      publish(NO_RETURN);
      const previous = current;
      current = null;
      previous?.unsubscribe?.();
      stopOperation();
      restoredPublication = null;
    },
  };
}

const RecordingContext = createContext<{
  navigation: JourneySourceNavigation;
  store: ReturnType<typeof createJourneyRecordingStore>;
  returnStore: ReturnType<typeof createJourneyRecordingReturnStore>;
} | null>(null);

export function JourneyRecordingProvider({
  navigation,
  children,
}: {
  navigation: JourneySourceNavigation;
  children: ReactNode;
}) {
  const store = useMemo(
    () => createJourneyRecordingStore(navigation.laboratory),
    [navigation.laboratory],
  );
  const returnStore = useMemo(
    () => createJourneyRecordingReturnStore(navigation.laboratory),
    [navigation.laboratory],
  );
  const context = useMemo(
    () => ({ navigation, store, returnStore }),
    [navigation, store, returnStore],
  );
  useEffect(
    () => () => {
      store.reset();
      returnStore.reset();
    },
    [store, returnStore],
  );
  return <RecordingContext.Provider value={context}>{children}</RecordingContext.Provider>;
}

const emptySnapshot = () => NONE;
const emptyReturnSnapshot = () => NO_RETURN;
const noSubscription = () => () => {};

export function useJourneyRecording() {
  const context = useContext(RecordingContext);
  const state = useSyncExternalStore(
    context?.store.subscribe ?? noSubscription,
    context?.store.getSnapshot ?? emptySnapshot,
    emptySnapshot,
  );
  return context
    ? { navigation: context.navigation, state, getCurrent: context.store.getCurrent }
    : null;
}

/** The UI admits its current address separately; these actions never decode or inspect a URL. */
export function useJourneyRecordingReturn() {
  const context = useContext(RecordingContext);
  const store = context?.returnStore;
  const state = useSyncExternalStore(
    store?.subscribe ?? noSubscription,
    store?.getSnapshot ?? emptyReturnSnapshot,
    emptyReturnSnapshot,
  );
  return context && store
    ? {
        navigation: context.navigation,
        state,
        replaceIncoming: store.replaceIncoming,
        restore: store.restore,
        cancel: store.cancel,
      }
    : null;
}

/** Only a journey's primary WorldCheck opts in; comparison and standalone labs stay private. */
export function useJourneyRecordingPublisher(
  laboratory: string,
  link: LabTapeLinkState,
  enabled = false,
  canRecord = true,
) {
  const context = useContext(RecordingContext);
  const store = context?.store;
  const returnStore = context?.returnStore;
  const binding = link.readoutOwner?.binding;
  const session = link.readoutOwner?.session;
  const tape = link.recordingTape;
  const target = link.recordingTarget;
  // Retain the capture's publication across renders; never relabel an old tape as a new result.
  const capture = useMemo(
    () => ({ binding, session, tape, accepted: session?.getSnapshot().accepted ?? null }),
    [binding, session, tape],
  );
  useLayoutEffect(() => {
    if (!enabled || !canRecord || !store) return;
    return store.register(
      laboratory,
      { recordingTape: tape, readoutOwner: binding && session ? { binding, session } : undefined },
      capture.accepted,
    );
  }, [store, laboratory, enabled, canRecord, binding, session, tape, capture]);
  useLayoutEffect(() => {
    if (!enabled || !returnStore) return;
    return returnStore.register(laboratory, {
      recordingTarget: target,
      readoutOwner: binding && session ? { binding, session } : undefined,
    });
  }, [returnStore, laboratory, enabled, binding, session, target]);
}
