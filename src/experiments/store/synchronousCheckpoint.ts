import {
  checkpointJson,
  decodeInstanceCheckpoint,
  encodeInstanceCheckpoint,
  type InstanceCheckpointRestore,
} from "./instanceCheckpoint.ts";
import type { AcceptedSnapshot, ExperimentView, Parameters, RunRecord } from "./instanceStore.ts";

/**
 * Checkpoint access for synchronous owners with a historical, optional parameter shape.
 * The shared wire codec owns bounds and identities; the laboratory must reproduce the complete
 * result before any state changes. No saved output can become an accepted calculation by itself.
 */
export function synchronousCheckpoint(options: {
  experimentId: string;
  instanceId: string;
  getSnapshot(): ExperimentView;
  getRun(): RunRecord;
  recompute(parameters: Parameters): AcceptedSnapshot | null;
  commit(accepted: AcceptedSnapshot, run: RunRecord): void;
}) {
  let imported = false;
  return Object.freeze({
    exportCheckpoint() {
      const view = options.getSnapshot();
      const accepted = view.accepted;
      if (
        !accepted?.final ||
        view.pending ||
        view.requested?.runId !== accepted.runId ||
        view.requested.actionIndex !== accepted.actionIndex
      )
        return null;
      return encodeInstanceCheckpoint(accepted, options.getRun());
    },
    restoreCheckpoint(input: unknown): InstanceCheckpointRestore {
      const refuse = (notice: string): InstanceCheckpointRestore => ({
        kind: "not-restored",
        notice,
      });
      const current = options.getSnapshot();
      if (
        imported ||
        current.pending ||
        current.accepted?.actionIndex !== 1 ||
        current.accepted.snapshotVersion !== 1 ||
        current.accepted.runId !== `${options.instanceId}/run/1`
      )
        return refuse("A recorded experiment can initialize only a fresh laboratory owner.");
      let restored: { accepted: AcceptedSnapshot; run: RunRecord };
      try {
        const decoded = decodeInstanceCheckpoint(input);
        const saved = decoded.publication;
        if (saved.experimentId !== options.experimentId || saved.instanceId !== options.instanceId)
          return refuse("The recorded experiment belongs to a different laboratory instance.");
        if (saved.stepIndex !== 0 || saved.simulationTime !== 0)
          return refuse("A synchronous calculation cannot restore a simulated trajectory.");
        if (
          decoded.checkpoint.run.forkedAtSimulatedTime !==
            (saved.parentRunId === null ? null : 0) ||
          (saved.parentRunId === null && decoded.checkpoint.run.startedAtActionIndex !== 1)
        )
          return refuse("The recorded run does not match this synchronous calculation's lineage.");
        if (
          saved.revisions.input !== decoded.runNumber ||
          saved.revisions.observer !== 0 ||
          saved.revisions.measurement !== 0 ||
          saved.revisions.estimator !== 0 ||
          decoded.snapshotVersion !== saved.actionIndex
        )
          return refuse("The recorded counters do not match this calculation owner's history.");
        const checked = options.recompute(saved.parameters);
        if (!checked || checkpointJson(checked.parameters) !== checkpointJson(saved.parameters))
          return refuse("The recorded settings are not admitted by this laboratory.");
        const accepted: AcceptedSnapshot = Object.freeze({
          ...checked,
          experimentId: saved.experimentId,
          instanceId: saved.instanceId,
          runId: saved.runId,
          parentRunId: saved.parentRunId,
          actionIndex: saved.actionIndex,
          revisions: Object.freeze({ ...saved.revisions }),
          snapshotVersion: decoded.snapshotVersion,
        });
        const verified = encodeInstanceCheckpoint(accepted, decoded.checkpoint.run);
        if (!verified || checkpointJson(verified) !== checkpointJson(decoded.checkpoint))
          return refuse("The numerical owner does not reproduce the recorded accepted result.");
        restored = { accepted, run: Object.freeze({ ...decoded.checkpoint.run }) };
      } catch {
        return refuse(
          "The recorded experiment is malformed, incompatible, or too large to restore.",
        );
      }
      // Subscriber failures are programming errors after acceptance, not malformed checkpoints.
      // Keep publication outside the validation catch so a changed owner is never reported refused.
      imported = true;
      options.commit(restored.accepted, restored.run);
      return { kind: "restored" };
    },
  });
}
