"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ExperimentView } from "../store/instanceStore.ts";
import type { CheckpointReadoutOwner } from "./checkpointReadings.ts";
import {
  type DraftTapeBinding,
  type DraftTapeLoad,
  draftTapeForSettings,
  loadDraftTapeAsCurrentSettings,
  loadDraftTapeFromUrl,
} from "./draftTape.ts";
import { ExperimentRecorder } from "./ExperimentRecorder.tsx";
import { isScientificCheckpoint } from "./recordedExperiments.ts";
import { ShareControl } from "./ShareControl.tsx";
import {
  calculateNewRun,
  calculateTapeAsNewRun,
  type LabTapeBinding,
  requirementsOf,
  restoreTape,
  restoreTapeFromUrl,
  sameAcceptedTapeState,
  sameTapeSessionState,
  settingsFromTape,
  type TapeNewRunRequest,
  type TapeSession,
  tapeSessionState,
} from "./sessionTape.ts";
import { restoreSynchronousScientificTape } from "./synchronousScientificTape.ts";
import type { TapePredictionEvent, TapeV2 } from "./types.ts";
import { useSynchronousTapeCapture } from "./useSynchronousTapeCapture.ts";
import { useWorkerTapeCapture } from "./useWorkerTapeCapture.ts";
import { WalkthroughPlayer } from "./WalkthroughPlayer.tsx";
import {
  type RetainedWalkthroughTape,
  retainedWalkthroughTape,
  sameWalkthroughSettings,
  type WalkthroughPlayerTarget,
  type WalkthroughTarget,
  type WorkerWalkthroughTarget,
} from "./walkthroughActions.ts";
import { loadWorkerTapeFromUrl, type WorkerLinkCheckpoint } from "./workerLink.ts";
import type { WorkerTapeBinding, WorkerTapeSession } from "./workerSessionTape.ts";

type WorkerLinkPhase =
  | "ready"
  | "restoring"
  | "not-restored"
  | "restored"
  | "calculating"
  | "calculated";
type WorkerLinkOwner = Readonly<{ session: WorkerTapeSession; target: WorkerWalkthroughTarget }>;
/** Form edits are separate from accepted scientific state, including edits back to the same text. */
export type DraftTapeLinkActivity = Readonly<{
  draftRevision: Readonly<{ current: number }>;
  session: Pick<WorkerTapeSession, "getSnapshot">;
}>;
type DeferredDraftLoad = Readonly<{
  binding: DraftTapeBinding;
  owner: WorkerLinkOwner | undefined;
  loaded: Extract<
    DraftTapeLoad | Awaited<ReturnType<typeof loadWorkerTapeFromUrl>>,
    { kind: "loaded" | "checkpoint" }
  >;
}>;
const noWorkerSnapshot = () => null;
const noWorkerSubscription = () => () => {};

export type LabTapeLinkState = Readonly<{
  notice: string;
  shareTape: TapeV2 | null;
  /** True only for an original record whose checkpoint this owner has verified. */
  shareTapeIsRecorded?: boolean | undefined;
  /** A fresh accepted-settings snapshot, separate from an authored checkpoint retained for sharing. */
  recordingTape?: TapeV2 | null | undefined;
  recordingTarget?: WalkthroughPlayerTarget | undefined;
  recordingNotice?: string | undefined;
  /** A link read without fault, said plainly rather than as an error (a worker lab's loaded form). */
  note?: string | undefined;
  walkthrough?: WalkthroughTarget | undefined;
  readoutOwner?: CheckpointReadoutOwner | undefined;
  /** A refused historical record can be reused only through the reader's explicit choice. */
  recovery?: Readonly<{ label: string; explanation: string; run(): void }> | undefined;
  /** An incoming recorded calculation waits for an explicit, cancellable worker action. */
  checkpoint?:
    | Readonly<{
        phase: WorkerLinkPhase;
        canRestore: boolean;
        canCalculate: boolean;
        restore(): void;
        calculate(): void;
        cancel(): void;
      }>
    | undefined;
}>;

type RetainedLabTape = RetainedWalkthroughTape &
  Readonly<{ state: ReturnType<typeof tapeSessionState> }>;

/**
 * A laboratory's ?tape= link (am-inst-permalink-tape-s677): restores a shared link into the
 * laboratory's session on mount and history navigation, and gives its accepted settings to share.
 * `enabled` disables the entire sharing and playback feature. An independent or inline laboratory
 * can keep those controls while opting out of the page's incoming URL with `restoreFromLocation`.
 *
 * `onRestored` receives restored settings and, after a verified restore, recorded predictions.
 * Explicit new calculations synchronize the form without adopting the historical answers.
 * Without it the form went on showing the defaults over the restored results, and pressing Apply put
 * the defaults back: 12 of 12 laboratories with an Apply button lost the shared settings that way,
 * measured in Chromium on a build of 4c0c2c7c.
 */
export function useLabTapeLink<P extends object>(
  binding: LabTapeBinding,
  session: Omit<TapeSession, "acceptedParameters"> &
    CheckpointReadoutOwner["session"] &
    Readonly<{ acceptedParameters(): P }>,
  acceptedParameters: object | null | undefined,
  enabled = true,
  onRestored?: (parameters: P, predictions?: readonly TapePredictionEvent[]) => void,
  options: Readonly<{
    restoreFromLocation?: boolean;
    /** Scientific recording restores must not replace edits made while verification is pending. */
    draftRevision?: Readonly<{ current: number }>;
  }> = {},
): LabTapeLinkState {
  const [notice, setNotice] = useState("");
  const [note, setNote] = useState("");
  const [pendingNewRun, setPendingNewRun] = useState<Readonly<{
    binding: LabTapeBinding;
    session: TapeSession;
    request: TapeNewRunRequest;
  }> | null>(null);
  const [checkpointShare, setCheckpointShare] = useState<RetainedLabTape | null>(null);
  // The latest callback, so a new closure on each render neither re-runs the restore nor goes stale.
  const restoredRef = useRef(onRestored);
  restoredRef.current = onRestored;
  const draftRevisionRef = useRef(options.draftRevision);
  draftRevisionRef.current = options.draftRevision;
  const publishRestored = useCallback(
    (
      tape: TapeV2,
      state: ReturnType<typeof tapeSessionState>,
      predictions?: readonly TapePredictionEvent[],
    ) => {
      const parameters = session.acceptedParameters();
      setPendingNewRun(null);
      setNote("");
      setNotice("");
      setCheckpointShare({ binding, session, parameters: { ...parameters }, tape, state });
      restoredRef.current?.(parameters, predictions);
    },
    [binding, session],
  );
  const restoreFromLocation = enabled && (options.restoreFromLocation ?? true);
  useEffect(() => {
    let pending: AbortController | undefined;
    let previousTape: string | undefined;
    function restoreLocation() {
      const tape = JSON.stringify(new URLSearchParams(window.location.search).getAll("tape"));
      // Passage anchors and unrelated history entries do not ask to replay the same recording
      // over laboratory work performed since it was opened.
      if (tape === previousTape) return;
      previousTape = tape;
      // A later history entry retires the old decoder even when no accepted setting changed,
      // including navigation to an ordinary URL with no recording to restore.
      pending?.abort();
      setPendingNewRun(null);
      setNote("");
      setNotice("");
      if (!restoreFromLocation) return;
      const controller = new AbortController();
      pending = controller;
      void restoreTapeFromUrl(binding, session, window.location.href, controller.signal).then(
        (restored) => {
          if (controller.signal.aborted) return;
          if (restored.kind === "not-restored") {
            setNotice(restored.notice);
            if (restored.newRun) setPendingNewRun({ binding, session, request: restored.newRun });
          } else if (restored.kind === "restored") {
            if (!sameTapeSessionState(restored.state, tapeSessionState(session))) {
              setNote(
                "The laboratory changed after the shared state was restored. Your current experiment has been kept.",
              );
              return;
            }
            publishRestored(restored.tape, restored.state, restored.predictions);
          }
        },
      );
    }
    restoreLocation();
    if (!restoreFromLocation) return;
    window.addEventListener("popstate", restoreLocation);
    return () => {
      pending?.abort();
      window.removeEventListener("popstate", restoreLocation);
    };
  }, [binding, session, restoreFromLocation, publishRestored]);
  const sharedCheckpoint =
    enabled &&
    acceptedParameters &&
    checkpointShare &&
    sameAcceptedTapeState(checkpointShare.state, tapeSessionState(session))
      ? retainedWalkthroughTape(checkpointShare, binding, session, acceptedParameters)
      : null;
  useEffect(() => {
    if (checkpointShare && !sharedCheckpoint) setCheckpointShare(null);
  }, [checkpointShare, sharedCheckpoint]);
  const captured = useSynchronousTapeCapture(binding, session, enabled && !!acceptedParameters);
  const recordingTape = captured.tape;
  const shareTape = sharedCheckpoint ?? recordingTape;
  const recovery = useMemo<LabTapeLinkState["recovery"]>(
    () =>
      enabled && pendingNewRun?.binding === binding && pendingNewRun.session === session
        ? {
            label: "Calculate this checkpoint as a new run",
            explanation:
              "The recorded result could not be verified. You can calculate its controls with the current model as a separate run; the original record keeps its identity.",
            run() {
              const calculated = calculateTapeAsNewRun(binding, session, pendingNewRun.request);
              if (calculated.kind !== "calculated") {
                setNotice(calculated.notice);
                return;
              }
              setPendingNewRun(null);
              setCheckpointShare(null);
              setNotice("");
              setNote(
                "Calculated the shared checkpoint as a new run with the current model. The recorded result has not been verified.",
              );
              restoredRef.current?.(session.acceptedParameters());
            },
          }
        : undefined,
    [binding, session, enabled, pendingNewRun],
  );
  const walkthrough = useMemo<WalkthroughTarget | undefined>(
    () =>
      enabled
        ? {
            kind: "session",
            experimentId: binding.environment.experimentId,
            restore(tape) {
              const restored = restoreTape(binding, session, tape);
              if (restored.kind === "restored") {
                publishRestored(tape, tapeSessionState(session), restored.predictions);
                return { kind: "restored" };
              }
              return {
                kind: "not-restored",
                notice:
                  restored.kind === "not-restored"
                    ? restored.notice
                    : "The checkpoint could not be restored.",
              };
            },
            calculate(recorded) {
              const settings = {
                ...binding.defaults,
                ...settingsFromTape(recorded, binding.defaults),
              };
              const calculated = calculateNewRun(binding, session, settings);
              if (calculated.kind !== "calculated") return calculated;
              setPendingNewRun(null);
              setNote("");
              setCheckpointShare(null);
              setNotice("");
              restoredRef.current?.(session.acceptedParameters());
              return calculated;
            },
          }
        : undefined,
    [binding, session, enabled, publishRestored],
  );
  const recordingTarget = useMemo<WorkerWalkthroughTarget | undefined>(() => {
    if (walkthrough?.kind !== "session" || !walkthrough.calculate) return undefined;
    const calculate = walkthrough.calculate;
    return {
      kind: "worker",
      experimentId: binding.environment.experimentId,
      supportsSettingsReplay: true,
      async restore(tape, signal) {
        if (signal?.aborted) return { kind: "not-restored", notice: "Restore canceled." };
        if (!isScientificCheckpoint(tape.acceptedCheckpoint)) return walkthrough.restore(tape);
        const draftRevision = draftRevisionRef.current;
        const startedAtRevision = draftRevision?.current;
        const isCurrent = () =>
          draftRevisionRef.current === draftRevision &&
          draftRevision?.current === startedAtRevision;
        const result = await restoreSynchronousScientificTape(binding, session, tape, {
          signal,
          isCurrent,
        });
        if (result.kind === "not-restored") return result;
        if (!isCurrent())
          return {
            kind: "not-restored",
            notice:
              "Your settings changed while the checkpoint was checked. Your unfinished edits have been kept.",
          };
        if (
          result.kind !== "restored" ||
          signal?.aborted ||
          !sameTapeSessionState(result.state, tapeSessionState(session))
        )
          return {
            kind: "not-restored",
            notice:
              "The laboratory changed while the checkpoint was being checked. Your current experiment has been kept.",
          };
        publishRestored(tape, result.state, result.predictions);
        return { kind: "restored" };
      },
      async calculate(settings, signal) {
        return signal?.aborted
          ? { kind: "not-restored", notice: "Calculation canceled." }
          : calculate(settings);
      },
    };
  }, [binding, session, walkthrough, publishRestored]);
  return {
    notice,
    shareTape,
    shareTapeIsRecorded: sharedCheckpoint !== null,
    recordingTape,
    recordingTarget,
    recordingNotice: captured.notice,
    note,
    recovery,
    walkthrough,
    readoutOwner: { binding, session },
  };
}

/**
 * A worker laboratory's ?tape= link (draftTape.ts): a shared link's settings go into the form through
 * `onLoaded`, on arrival and history navigation. No calculation starts until the reader applies
 * them, as the lab's own settings links already behave. The share control offers the tape for the
 * accepted settings. Inline laboratories can decline the page's incoming URL without disabling
 * their own recording and sharing controls.
 */
export function useDraftTapeLink(
  binding: DraftTapeBinding,
  acceptedParameters: object | null | undefined,
  enabled: boolean,
  onLoaded: (
    settings: Readonly<Record<string, unknown>>,
    predictions?: readonly TapePredictionEvent[],
  ) => void,
  worker?: WorkerLinkOwner,
  activity?: DraftTapeLinkActivity,
  options: Readonly<{ restoreFromLocation?: boolean }> = {},
): LabTapeLinkState {
  const [notice, setNotice] = useState("");
  const [note, setNote] = useState("");
  const [pendingSettings, setPendingSettings] = useState<Readonly<{
    binding: DraftTapeBinding;
    tape: TapeV2;
  }> | null>(null);
  const [deferredLoad, setDeferredLoad] = useState<DeferredDraftLoad | null>(null);
  const [incoming, setIncoming] = useState<Readonly<{
    binding: DraftTapeBinding;
    owner: WorkerLinkOwner;
    checkpoint: WorkerLinkCheckpoint;
    phase: WorkerLinkPhase;
  }> | null>(null);
  const [verifiedShare, setVerifiedShare] = useState<Readonly<{
    binding: DraftTapeBinding;
    session: WorkerTapeSession;
    accepted: NonNullable<ExperimentView["accepted"]>;
    tape: TapeV2;
  }> | null>(null);
  const workerView = useSyncExternalStore<ExperimentView | null>(
    worker?.session.subscribe ?? noWorkerSubscription,
    worker?.session.getSnapshot ?? noWorkerSnapshot,
    noWorkerSnapshot,
  );
  const operation = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const loadedRef = useRef(onLoaded);
  loadedRef.current = onLoaded;
  const activityRef = useRef(activity);
  activityRef.current = activity;
  const acceptedParametersRef = useRef(acceptedParameters);
  acceptedParametersRef.current = acceptedParameters;
  const restoreFromLocation = enabled && (options.restoreFromLocation ?? true);
  useEffect(() => {
    let live = true;
    let previousTape: string | undefined;
    function currentActivity() {
      const current = activityRef.current;
      const view = (current?.session ?? worker?.session)?.getSnapshot();
      return {
        identity: {
          draftRevision: current?.draftRevision.current,
          hasOwner: view !== undefined,
          hasAccepted: Boolean(view?.accepted),
          instanceId: view?.accepted?.instanceId,
          runId: view?.accepted?.runId,
          snapshotVersion: view?.accepted?.snapshotVersion,
          actionIndex: view?.accepted?.actionIndex,
          requestedRunId: view?.requested?.runId,
          requestedActionIndex: view?.requested?.actionIndex,
          status: view?.status,
          pending: view?.pending === true,
        },
        acceptedRevisions: { ...view?.accepted?.revisions },
        requestedRevisions: { ...view?.requested?.revisions },
        parameters: { ...(view?.accepted?.parameters ?? acceptedParametersRef.current ?? {}) },
      };
    }
    function loadLocation() {
      const tape = JSON.stringify(new URLSearchParams(window.location.search).getAll("tape"));
      // A passage anchor or unrelated query does not replace a draft or interrupt its calculation.
      if (tape === previousTape) return;
      previousTape = tape;
      const current = ++generation.current;
      // This operation belongs to the old URL. Cancel it even when the new entry has no tape;
      // its isolated worker and any delayed decoder must not publish after Back or Forward.
      operation.current?.abort();
      operation.current = null;
      setPendingSettings(null);
      setDeferredLoad(null);
      setIncoming(null);
      setVerifiedShare(null);
      setNote("");
      setNotice("");
      if (!restoreFromLocation) return;
      const initial = currentActivity();
      const loading = worker
        ? loadWorkerTapeFromUrl(binding, window.location.href)
        : loadDraftTapeFromUrl(binding, window.location.href);
      void loading.then((loaded) => {
        if (!live || generation.current !== current) return;
        if (loaded.kind === "absent") return;
        const latest = currentActivity();
        if (
          latest.identity.pending ||
          !sameWalkthroughSettings(initial.identity, latest.identity) ||
          !sameWalkthroughSettings(initial.acceptedRevisions, latest.acceptedRevisions) ||
          !sameWalkthroughSettings(initial.requestedRevisions, latest.requestedRevisions) ||
          !sameWalkthroughSettings(initial.parameters, latest.parameters)
        ) {
          // A valid incoming link remains usable, but only after another explicit choice.
          // Do not replace newer work with either its settings or an outdated failure/recovery offer.
          if (loaded.kind === "loaded" || (loaded.kind === "checkpoint" && worker))
            setDeferredLoad({ binding, owner: worker, loaded });
          setNote(
            "You changed this laboratory while the shared link was loading. Your current form and results have been kept.",
          );
          return;
        }
        if (loaded.kind === "not-restored") {
          setNotice(loaded.notice);
          if (loaded.newSettings) setPendingSettings({ binding, tape: loaded.newSettings });
        } else if (loaded.kind === "loaded") {
          loadedRef.current(loaded.settings, loaded.predictions);
          setNote("The shared link's settings are in the form. Apply them to calculate.");
        } else if (loaded.kind === "checkpoint" && worker) {
          setIncoming({
            binding,
            owner: worker,
            checkpoint: loaded,
            phase: loaded.compatibilityNotice ? "not-restored" : "ready",
          });
          setNotice(loaded.compatibilityNotice ?? "");
        }
      });
    }
    loadLocation();
    if (!restoreFromLocation) return;
    window.addEventListener("popstate", loadLocation);
    return () => {
      live = false;
      generation.current++;
      operation.current?.abort();
      operation.current = null;
      window.removeEventListener("popstate", loadLocation);
    };
  }, [binding, restoreFromLocation, worker]);
  const recordingTape = useMemo(
    () =>
      enabled && acceptedParameters ? draftTapeForSettings(binding, acceptedParameters) : null,
    [binding, acceptedParameters, enabled],
  );
  const retained =
    enabled &&
    verifiedShare?.binding === binding &&
    verifiedShare.session === worker?.session &&
    workerView !== null &&
    verifiedShare.accepted === workerView.accepted &&
    !workerView.pending &&
    workerView.status === "accepted"
      ? verifiedShare.tape
      : null;
  useEffect(() => {
    if (!verifiedShare || retained) return;
    setVerifiedShare(null);
    setIncoming((previous) =>
      previous?.phase === "restored" ? { ...previous, phase: "ready" } : previous,
    );
    setNote("");
  }, [verifiedShare, retained]);

  const checkpoint = useMemo<LabTapeLinkState["checkpoint"]>(() => {
    if (
      !enabled ||
      incoming?.binding !== binding ||
      incoming.owner.session !== worker?.session ||
      incoming.owner.target !== worker?.target
    )
      return undefined;
    const run = async (kind: "restore" | "calculate") => {
      if (operation.current) return;
      const controller = new AbortController();
      operation.current = controller;
      const current = generation.current;
      setNotice("");
      setNote("");
      setVerifiedShare(null);
      setIncoming({ ...incoming, phase: kind === "restore" ? "restoring" : "calculating" });
      try {
        const result =
          kind === "restore"
            ? await incoming.owner.target.restore(incoming.checkpoint.replay, controller.signal)
            : await incoming.owner.target.calculate?.(
                incoming.checkpoint.settings,
                controller.signal,
              );
        if (generation.current !== current || operation.current !== controller) return;
        if (controller.signal.aborted) {
          setIncoming({
            ...incoming,
            phase: incoming.checkpoint.compatibilityNotice ? "not-restored" : "ready",
          });
          setNote("Calculation stopped. Accepted results remain available.");
        } else if (result?.kind === "restored" || result?.kind === "calculated") {
          setIncoming({ ...incoming, phase: result.kind });
          if (result.kind === "restored") {
            const accepted = incoming.owner.session.getSnapshot().accepted;
            if (accepted)
              setVerifiedShare({
                binding,
                session: incoming.owner.session,
                accepted,
                tape: incoming.checkpoint.tape,
              });
            setNote(
              "The recorded calculation was verified by this laboratory. Its original checkpoint is ready to share.",
            );
          } else {
            setNote(
              "Calculated these controls as a new run with the current model. The recorded result has not been verified; its original record is unchanged.",
            );
          }
        } else {
          setIncoming({ ...incoming, phase: "not-restored" });
          setNotice(result?.notice ?? "This laboratory could not start the recorded calculation.");
        }
      } catch {
        if (generation.current === current && operation.current === controller) {
          setIncoming({ ...incoming, phase: "not-restored" });
          setNotice(
            "The recorded calculation could not finish. Accepted results remain available.",
          );
        }
      } finally {
        if (operation.current === controller) operation.current = null;
      }
    };
    return {
      phase: incoming.phase,
      canRestore: incoming.checkpoint.compatibilityNotice === null,
      canCalculate:
        incoming.phase === "not-restored" && incoming.owner.target.calculate !== undefined,
      restore: () => {
        void run("restore");
      },
      calculate: () => {
        void run("calculate");
      },
      cancel: () => operation.current?.abort(),
    };
  }, [binding, enabled, incoming, worker?.session, worker?.target]);
  const recovery = useMemo<LabTapeLinkState["recovery"]>(() => {
    if (!enabled) return undefined;
    if (
      deferredLoad?.binding === binding &&
      deferredLoad.owner?.session === worker?.session &&
      deferredLoad.owner?.target === worker?.target
    ) {
      const { loaded, owner } = deferredLoad;
      return {
        label:
          loaded.kind === "loaded" ? "Load the shared settings" : "Review the shared calculation",
        explanation:
          loaded.kind === "loaded"
            ? "Your newer entries have been kept. Load this link's settings into the form only if you want to replace them; Apply still starts the calculation."
            : "Your newer form and results have been kept. Review this link before choosing whether to restore its recorded calculation.",
        run() {
          setDeferredLoad(null);
          setPendingSettings(null);
          setNotice("");
          if (loaded.kind === "loaded") {
            loadedRef.current(loaded.settings, loaded.predictions);
            setNote("The shared link's settings are in the form. Apply them to calculate.");
          } else if (owner) {
            setIncoming({
              binding,
              owner,
              checkpoint: loaded,
              phase: loaded.compatibilityNotice ? "not-restored" : "ready",
            });
            setNotice(loaded.compatibilityNotice ?? "");
            setNote("");
          }
        },
      };
    }
    return pendingSettings?.binding === binding
      ? {
          label: "Copy these settings for a new calculation",
          explanation:
            "The recorded result could not be verified. Copy its validated settings into the form, then Apply to calculate with the current model.",
          run() {
            const loaded = loadDraftTapeAsCurrentSettings(binding, pendingSettings.tape);
            if (loaded.kind !== "loaded") {
              if (loaded.kind === "not-restored") setNotice(loaded.notice);
              return;
            }
            loadedRef.current(loaded.settings, loaded.predictions);
            setPendingSettings(null);
            setNotice("");
            setNote(
              "Settings copied for a new calculation. Apply them to calculate with the current model. The recorded result has not been verified.",
            );
          },
        }
      : undefined;
  }, [binding, enabled, pendingSettings, deferredLoad, worker?.session, worker?.target]);
  const walkthrough = useMemo<WalkthroughTarget | undefined>(
    () =>
      enabled
        ? {
            kind: "form",
            experimentId: binding.environment.experimentId,
            load(recorded) {
              const settings = {
                ...binding.defaults,
                ...settingsFromTape(recorded, binding.defaults),
              };
              const checked = binding.validate(settings);
              if (checked.kind !== "accepted")
                return {
                  kind: "not-restored",
                  notice:
                    requirementsOf(checked) ||
                    "This laboratory does not accept the recorded settings.",
                };
              const data = checked.data;
              loadedRef.current(
                data && typeof data === "object" ? (data as Record<string, unknown>) : settings,
              );
              setPendingSettings(null);
              setDeferredLoad(null);
              setNotice("");
              setNote("");
              return { kind: "loaded" };
            },
          }
        : undefined,
    [binding, enabled],
  );
  return {
    notice,
    readoutOwner: worker && { binding, session: worker.session },
    shareTape: retained ?? recordingTape,
    shareTapeIsRecorded: retained !== null,
    recordingTape,
    note,
    recovery,
    walkthrough,
    checkpoint,
  };
}

/** The same draft links, with explicit owner-backed replay for a recorded calculation. */
export function useWorkerTapeLink(
  binding: WorkerTapeBinding,
  session: WorkerTapeSession,
  acceptedParameters: object | null | undefined,
  enabled: boolean,
  onLoaded: (
    settings: Readonly<Record<string, unknown>>,
    predictions?: readonly TapePredictionEvent[],
  ) => void,
  target: WorkerWalkthroughTarget,
  draftRevision?: Readonly<{ current: number }>,
  options: Readonly<{ restoreFromLocation?: boolean }> = {},
): LabTapeLinkState {
  const worker = useMemo(() => ({ session, target }), [session, target]);
  const link = useDraftTapeLink(
    binding,
    acceptedParameters,
    enabled,
    onLoaded,
    worker,
    draftRevision ? { draftRevision, session } : undefined,
    options,
  );
  const captured = useWorkerTapeCapture(binding, session, enabled);
  if (!binding.capture) return link;
  return {
    ...link,
    // A verified incoming record keeps its original identity; a new capture is independent.
    shareTape:
      link.shareTape === link.recordingTape ? (captured.tape ?? link.shareTape) : link.shareTape,
    recordingTape: captured.tape,
    recordingTarget: target,
    recordingNotice: captured.notice,
  };
}

/**
 * The notice for a link that could not be restored, and the share control for the accepted state.
 *
 * The share control is drawn only after hydration. Without JavaScript nothing can be encoded, so
 * there is no link to copy, and a reader without it gets no control that cannot work (AGENTS.md:
 * "No-JavaScript readers get real links, never hydration-dependent buttons"). Drawn in the server
 * markup, its field sat ahead of the "controls need JavaScript" notice on five lab pages.
 */
export function LabTapeLink({
  link,
  sharePath,
  workerWalkthrough,
}: Readonly<{
  link: LabTapeLinkState;
  /** Standalone laboratory path for controls mounted inside a reader or comparison. */
  sharePath?: string | undefined;
  /** Explicit worker playback; ordinary settings links and personal recordings remain form-only. */
  workerWalkthrough?: WorkerWalkthroughTarget | undefined;
}>) {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const shareBase =
    hydrated && sharePath ? new URL(sharePath, window.location.origin).href : undefined;
  return (
    <>
      {link.notice && (
        <p role="alert" className="notice error" data-tape-notice="">
          {link.notice}
        </p>
      )}
      {hydrated && link.recovery && (
        <div className="notice" data-tape-recovery="">
          <p>{link.recovery.explanation}</p>
          <button type="button" onClick={link.recovery.run}>
            {link.recovery.label}
          </button>
        </div>
      )}
      {hydrated && link.checkpoint && (
        <section
          className="notice"
          aria-label="Shared recorded calculation"
          data-worker-tape-link=""
          data-replay-state={link.checkpoint.phase}
        >
          <p role="status">
            {link.checkpoint.phase === "restoring"
              ? "Checking the recorded calculation and waiting for the laboratory's verified result."
              : link.checkpoint.phase === "calculating"
                ? "Calculating a separate run with the current model."
                : link.checkpoint.phase === "restored"
                  ? "This laboratory has reproduced the shared checkpoint."
                  : link.checkpoint.phase === "calculated"
                    ? "These controls have been calculated as a separate run with the current model."
                    : link.checkpoint.canRestore
                      ? "This link contains a recorded calculation. Restore it to check the result with this laboratory."
                      : "This link contains a recorded calculation from a different model or recording setup."}
          </p>
          <div>
            {link.checkpoint.phase === "restoring" || link.checkpoint.phase === "calculating" ? (
              <button type="button" onClick={link.checkpoint.cancel}>
                Cancel calculation
              </button>
            ) : (
              <>
                {link.checkpoint.canRestore && (
                  <button type="button" onClick={link.checkpoint.restore}>
                    Restore recorded calculation
                  </button>
                )}
                {link.checkpoint.canCalculate && (
                  <>
                    <p>
                      The recorded result could not be verified. You can use its validated controls
                      for a separate calculation; this does not verify or change the old record.
                    </p>
                    <button type="button" onClick={link.checkpoint.calculate}>
                      Calculate as a new run
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        </section>
      )}
      {link.note && (
        <p role="status" className="notice" data-tape-loaded="">
          {link.note}
        </p>
      )}
      {link.walkthrough && (
        <p>
          <a href="/tapes/">Read recorded walkthroughs</a>
        </p>
      )}
      {hydrated && link.walkthrough && (
        <WalkthroughPlayer
          key={link.walkthrough.experimentId}
          owner={link.readoutOwner}
          target={workerWalkthrough ?? link.walkthrough}
        />
      )}
      {hydrated && link.walkthrough && (
        <ExperimentRecorder
          key={`recording-${link.walkthrough.experimentId}`}
          target={link.recordingTarget ?? link.walkthrough}
          tape={link.recordingTape ?? null}
          captureNotice={link.recordingNotice}
        />
      )}
      {hydrated && link.shareTape && (
        <ShareControl tape={link.shareTape} {...(shareBase ? { baseUrl: shareBase } : {})} />
      )}
    </>
  );
}
