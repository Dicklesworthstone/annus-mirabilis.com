"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { WorkerWalkthroughTarget } from "../permalink/walkthroughActions.ts";
import type { WorkerTapeSession } from "../permalink/workerSessionTape.ts";
import { MAX_READER_CHECKPOINT_BYTES } from "./checkpointLimits.ts";
import { checkpointJson } from "./instanceCheckpoint.ts";
import type { AcceptedSnapshot, ExperimentView } from "./instanceStore.ts";
import { useReaderRecoveryContext } from "./retainedSession.tsx";
import type { SessionRetentionIdentity } from "./sessionRetention.ts";
import type { WorkerReaderCheckpointBinding } from "./workerReaderCheckpoint.ts";

export type WorkerReaderRecovery = Readonly<{
  phase: "ready" | "restoring" | "restored" | "not-restored";
  notice: string;
  canRestore: boolean;
  restore(): Promise<void>;
  cancel(): void;
}>;

const serverView = () => null;

/** Reproduce a saved scientific result only after an explicit action; never adopt its old run id. */
export function useWorkerReaderRecovery(
  identity: SessionRetentionIdentity,
  binding: WorkerReaderCheckpointBinding,
  session: WorkerTapeSession,
  target: WorkerWalkthroughTarget,
): WorkerReaderRecovery | null {
  const context = useReaderRecoveryContext();
  const placementKey = context?.placementKey;
  const reference = context?.primaryInstanceId === identity.instanceId ? context.previous : null;
  const referenceKey = reference
    ? JSON.stringify([
        reference.instanceId,
        reference.experimentId,
        reference.modelIdentity,
        reference.runId,
        reference.checkpointDigest,
        reference.compactTape,
      ])
    : "";
  const { experimentId, instanceId, sourceDigest } = identity;
  const view = useSyncExternalStore<ExperimentView | null>(
    session.subscribe,
    session.getSnapshot,
    serverView,
  );
  const [ready, setReady] = useState(false);
  const scope = useMemo(
    () => ({ session, binding, target, placementKey, experimentId, instanceId, sourceDigest }),
    [session, binding, target, placementKey, experimentId, instanceId, sourceDigest],
  );
  const operation = useRef<Readonly<{
    controller: AbortController;
    scope: typeof scope;
    referenceKey: string;
    scientificTape: string;
  }> | null>(null);
  const publication = useRef<Readonly<{
    session: WorkerTapeSession;
    accepted: AcceptedSnapshot;
  }> | null>(null);
  // A computed default and the static worked example can have identical settings. Only the
  // owner's publication receipt distinguishes them. Remember it through later pending edits.
  if (
    view?.accepted &&
    (publication.current?.session !== session || publication.current.accepted !== view.accepted) &&
    session.acceptedPublication?.()
  )
    publication.current = { session, accepted: view.accepted };
  const hasAcceptedOwner =
    publication.current?.session === session && publication.current.accepted === view?.accepted;
  const [status, setStatus] = useState<Readonly<{
    scope: typeof scope;
    referenceKey: string;
    scientificTape: string;
    phase: WorkerReaderRecovery["phase"];
    notice: string;
    accepted?: AcceptedSnapshot | null;
  }> | null>(null);
  useEffect(() => {
    setReady(true);
  }, []);
  useEffect(
    () => () => {
      const running = operation.current;
      if (running?.scope === scope) {
        operation.current = null;
        running.controller.abort();
      }
    },
    [scope],
  );

  const inspection = useMemo(
    () =>
      reference?.compactTape && placementKey
        ? binding.inspect(reference, { experimentId, instanceId, sourceDigest }, placementKey)
        : null,
    [binding, reference, placementKey, experimentId, instanceId, sourceDigest],
  );
  const scientificTape = useMemo(
    () =>
      inspection?.kind === "checkpoint"
        ? checkpointJson(inspection.tape, MAX_READER_CHECKPOINT_BYTES)
        : "",
    [inspection],
  );
  useEffect(() => {
    const running = operation.current;
    if (!running || running.scope !== scope || running.referenceKey === referenceKey) return;
    // Capturing our verified live result can update the frame before restore() resumes. That
    // publication belongs to this operation; a different incoming record cancels the old work.
    const capturedRecovery =
      hasAcceptedOwner &&
      reference?.instanceId === view?.accepted?.instanceId &&
      reference?.runId === view?.accepted?.runId &&
      scientificTape !== "" &&
      scientificTape === running.scientificTape;
    if (capturedRecovery) return;
    operation.current = null;
    running.controller.abort();
  }, [scope, referenceKey, reference, scientificTape, hasAcceptedOwner, view?.accepted]);
  const sameScope = status?.scope === scope;
  const completedArchive =
    scientificTape !== "" &&
    scientificTape === status?.scientificTape &&
    (status?.referenceKey === referenceKey ||
      (hasAcceptedOwner &&
        reference?.instanceId === view?.accepted?.instanceId &&
        reference?.runId === view?.accepted?.runId));
  const completed =
    sameScope &&
    completedArchive &&
    status?.phase === "restored" &&
    status.accepted === view?.accepted;
  const state = sameScope && (completed || status?.referenceKey === referenceKey) ? status : null;
  const needsRecovery = Boolean(reference?.compactTape && !hasAcceptedOwner);
  if (!inspection || (!needsRecovery && !completed)) return null;
  const phase = completed
    ? "restored"
    : (state?.phase ?? (inspection.kind === "checkpoint" ? "ready" : "not-restored"));
  const canRestore =
    ready &&
    needsRecovery &&
    inspection.kind === "checkpoint" &&
    !view?.pending &&
    phase !== "restoring";
  const notice = completed
    ? "This laboratory recalculated the saved comparison and verified its recorded result."
    : state?.notice ||
      (inspection.kind === "not-restored"
        ? inspection.notice
        : "Your earlier comparison is saved. Recalculate it here to verify the saved result.");
  const update = (
    phase: WorkerReaderRecovery["phase"],
    notice: string,
    accepted?: AcceptedSnapshot | null,
  ) =>
    setStatus({
      scope,
      referenceKey,
      scientificTape,
      phase,
      notice,
      ...(accepted === undefined ? {} : { accepted }),
    });
  return {
    phase,
    notice,
    canRestore,
    async restore() {
      if (!canRestore || inspection.kind !== "checkpoint" || operation.current) return;
      const current = session.getSnapshot();
      if (current.pending || current.accepted !== view?.accepted) return;
      const controller = new AbortController();
      const request = {
        controller,
        scope,
        referenceKey,
        scientificTape,
      };
      operation.current = request;
      update(
        "restoring",
        "Recalculating the saved comparison. The current result remains visible until verification finishes.",
      );
      try {
        const outcome = await target.restore(inspection.tape, controller.signal);
        if (operation.current !== request || controller.signal.aborted) return;
        if (outcome.kind === "restored")
          update(
            "restored",
            "This laboratory recalculated the saved comparison and verified its recorded result.",
            session.getSnapshot().accepted,
          );
        else update("not-restored", outcome.notice);
      } catch {
        if (operation.current === request && !controller.signal.aborted)
          update(
            "not-restored",
            "The saved comparison could not be verified. Your current result has been kept; you can retry recovery.",
          );
      } finally {
        if (operation.current === request) operation.current = null;
      }
    },
    cancel() {
      const running = operation.current;
      if (running?.scope !== scope) return;
      operation.current = null;
      running.controller.abort();
      update("ready", "Recovery cancelled. The current comparison has been kept.");
    },
  };
}

export function WorkerReaderRecoveryNotice({
  recovery,
}: {
  recovery: WorkerReaderRecovery | null;
}) {
  if (!recovery) return null;
  return (
    <section
      className="notice"
      aria-label="Saved comparison"
      data-worker-reader-recovery={recovery.phase}
    >
      <p role="status">{recovery.notice}</p>
      {recovery.phase === "restoring" ? (
        <button type="button" onClick={recovery.cancel}>
          Cancel recovery
        </button>
      ) : recovery.phase !== "restored" ? (
        <button
          type="button"
          disabled={!recovery.canRestore}
          onClick={() => void recovery.restore()}
        >
          Recalculate saved comparison
        </button>
      ) : null}
    </section>
  );
}
