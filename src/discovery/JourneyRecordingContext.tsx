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
import type { JourneySourceNavigation } from "./sourceHandoff.ts";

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

const RecordingContext = createContext<{
  navigation: JourneySourceNavigation;
  store: ReturnType<typeof createJourneyRecordingStore>;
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
  const context = useMemo(() => ({ navigation, store }), [navigation, store]);
  useEffect(() => () => store.reset(), [store]);
  return <RecordingContext.Provider value={context}>{children}</RecordingContext.Provider>;
}

const emptySnapshot = () => NONE;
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

/** Only a journey's primary WorldCheck opts in; comparison and standalone labs stay private. */
export function useJourneyRecordingPublisher(
  laboratory: string,
  link: LabTapeLinkState,
  enabled = false,
) {
  const store = useContext(RecordingContext)?.store;
  const binding = link.readoutOwner?.binding;
  const session = link.readoutOwner?.session;
  const tape = link.recordingTape;
  // Retain the capture's publication across renders; never relabel an old tape as a new result.
  const capture = useMemo(
    () => ({ binding, session, tape, accepted: session?.getSnapshot().accepted ?? null }),
    [binding, session, tape],
  );
  useLayoutEffect(() => {
    if (!enabled || !store) return;
    return store.register(
      laboratory,
      { recordingTape: tape, readoutOwner: binding && session ? { binding, session } : undefined },
      capture.accepted,
    );
  }, [store, laboratory, enabled, binding, session, tape, capture]);
}
