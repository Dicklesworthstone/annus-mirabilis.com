import { afterAll, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import sourceDigests from "../../generated/lab-source-digests.json";
import type { LabReference } from "../../reader/stack/stackStore.ts";
import { TestLogger } from "../../testing/log/logger.ts";
import { checkpointJson, decodeInstanceCheckpoint } from "../store/instanceCheckpoint.ts";
import {
  createReaderCheckpointBinding,
  MAX_READER_CHECKPOINT_BYTES,
  type ReaderCheckpointArchive,
  readerCheckpointDigest,
} from "../store/readerCheckpoint.ts";
import { BM03_DEFAULTS, type Bm03Parameters } from "./definition.ts";
import { createBm03Session, evaluateBm03 } from "./session.ts";
import { BM03_TAPE } from "./tape.ts";

const identity = {
  experimentId: "bm-03",
  instanceId: "configuration-clarification",
  sourceDigest: sourceDigests["bm-03"],
};
const placement = '["/papers/brownian-motion/","instrument-view","bm-03","s2","configuration"]';
const binding = createReaderCheckpointBinding(BM03_TAPE);
const logger = new TestLogger("bm03-reader-checkpoint");
afterAll(() => logger.flush());

function record(parameters: Bm03Parameters) {
  const session = createBm03Session(`${identity.instanceId}/retained-1-9`);
  expect(session.apply(parameters).kind).toBe("accepted");
  const accepted = session.getSnapshot().accepted;
  const archive = binding.capture(session, identity, placement);
  assert.ok(archive, "A completed BM03 calculation must produce a bounded reader checkpoint.");
  const reference: LabReference = {
    instanceId: accepted.instanceId,
    experimentId: "bm-03",
    modelIdentity: identity.sourceDigest,
    runId: accepted.runId,
    ...archive,
  };
  return { session, accepted, reference };
}

function rewrite(reference: LabReference, archive: ReaderCheckpointArchive): LabReference {
  return {
    ...reference,
    compactTape: checkpointJson(archive, MAX_READER_CHECKPOINT_BYTES),
    checkpointDigest: readerCheckpointDigest(archive),
  };
}

describe("configuration laboratory accepted checkpoints", () => {
  test("the initial example and presentation-only changes have valid, advancing checkpoint identities", () => {
    const session = createBm03Session("configuration-first-point");
    const first = session.getSnapshot();
    const checkpoint = session.exportCheckpoint();
    assert.ok(checkpoint);
    expect(decodeInstanceCheckpoint(checkpoint).publication.actionIndex).toBe(1);

    expect(session.apply({ ...BM03_DEFAULTS, notation: "modern", step: "derivative" }).kind).toBe(
      "accepted",
    );
    const next = session.getSnapshot();
    expect(next.accepted.runId).toBe(first.accepted.runId);
    expect(next.accepted.revisions).toEqual(first.accepted.revisions);
    expect(next.accepted.actionIndex).toBe(first.accepted.actionIndex + 1);
    expect(next.accepted.snapshotVersion).toBe(first.accepted.snapshotVersion + 1);
    expect(next.evaluation).toBe(first.evaluation);
    expect(session.getServerSnapshot()).toBe(first);
    expect(session.exportCheckpoint()?.accepted.parameters).toEqual({
      ...BM03_DEFAULTS,
      notation: "modern",
      step: "derivative",
    });
  });

  for (const parameters of [
    { ...BM03_DEFAULTS, Np: 3, volumeRatio: 3, T: 310 },
    { ...BM03_DEFAULTS, Np: 1000, model: "locked-cluster" as const, step: "derivative" as const },
    { ...BM03_DEFAULTS, Np: 1_000_000, step: "many-particles" as const },
  ]) {
    test(`restores the exact ${parameters.model} run with ${parameters.Np} particles and continues its lineage`, () => {
      const { session, accepted, reference } = record(parameters);
      session.disconnect();
      const restored = binding.restore(reference, identity, placement, createBm03Session);
      assert.ok(
        restored.kind === "restored",
        restored.kind === "not-restored" ? restored.notice : "",
      );
      const view = restored.session.getSnapshot();
      expect(restored.session).not.toBe(session);
      expect(view.accepted).toEqual(accepted);
      expect(view.evaluation).toEqual(evaluateBm03(parameters));
      expect(restored.session.acceptedParameters()).toEqual(parameters);
      expect(restored.session.getServerSnapshot().accepted.parameters).toEqual(BM03_DEFAULTS);
      expect(restored.session.getServerSnapshot()).not.toBe(view);

      expect(restored.session.apply({ ...parameters, notation: "modern" }).kind).toBe("accepted");
      const annotated = restored.session.getSnapshot();
      expect(annotated.evaluation).toBe(view.evaluation);
      expect(annotated.accepted.runId).toBe(accepted.runId);
      expect(annotated.accepted.actionIndex).toBe(accepted.actionIndex + 1);
      expect(annotated.accepted.snapshotVersion).toBe(accepted.snapshotVersion + 1);
      expect(annotated.accepted.revisions).toEqual(accepted.revisions);

      expect(restored.session.startNewRun(restored.session.acceptedParameters()).kind).toBe(
        "accepted",
      );
      const continued = restored.session.getSnapshot().accepted;
      expect(continued.runId).not.toBe(accepted.runId);
      expect(continued.parentRunId).toBe(accepted.runId);
      expect(continued.revisions.input).toBe(accepted.revisions.input + 1);
      expect(continued.actionIndex).toBe(annotated.accepted.actionIndex + 1);
      logger.log({
        testId: `configuration-archive-${parameters.model}-${parameters.Np}`,
        beadId: "am-read-return-stack-oxa",
        instrumentId: "bm-03",
        instanceId: accepted.instanceId,
        runId: accepted.runId,
        snapshotVersion: accepted.snapshotVersion,
        outcome: "passed",
        message:
          "The real configuration owner verifies and restores numeric, symbolic and outside-domain results before continuing the original run lineage.",
      });
    });
  }

  test("re-signed fabricated numbers and symbolic explanations never create a visible restored owner", () => {
    const { reference } = record({ ...BM03_DEFAULTS, Np: 3, volumeRatio: 3 });
    let visibleOwners = 0;
    const create = (id: string) => {
      visibleOwners++;
      return createBm03Session(id);
    };
    for (const quantityId of ["pressure", "volumeIndependentFactor"]) {
      const archive: ReaderCheckpointArchive = JSON.parse(reference.compactTape);
      let altered = 0;
      const outputs = archive.checkpoint.accepted.outputs.map((encoded) => {
        const output = JSON.parse(encoded);
        if (output.quantityId !== quantityId) return encoded;
        altered++;
        if (output.status === "value") output.value *= 2;
        else output.expressionRef = "fabricated-configuration-factor";
        return checkpointJson(output);
      });
      expect(altered).toBe(1);
      const forged = rewrite(reference, {
        ...archive,
        checkpoint: {
          ...archive.checkpoint,
          accepted: { ...archive.checkpoint.accepted, outputs },
        },
      });
      const result = binding.restore(forged, identity, placement, create);
      expect(result.kind).toBe("not-restored");
      if (result.kind === "not-restored") expect(result.notice).toContain("does not reproduce");
    }
    expect(visibleOwners).toBe(0);
  });

  test("source, placement and parameter-schema mismatches are rejected before creating a visible owner", () => {
    const { reference } = record({ ...BM03_DEFAULTS, Np: 3, volumeRatio: 3 });
    const archive: ReaderCheckpointArchive = JSON.parse(reference.compactTape);
    let visibleOwners = 0;
    const create = (id: string) => {
      visibleOwners++;
      return createBm03Session(id);
    };
    const extraParameter = rewrite(reference, {
      ...archive,
      checkpoint: {
        ...archive.checkpoint,
        accepted: {
          ...archive.checkpoint.accepted,
          parameters: { ...archive.checkpoint.accepted.parameters, unknown: 1 },
        },
      },
    });
    expect(binding.restore(extraParameter, identity, placement, create).kind).toBe("not-restored");
    expect(binding.restore(reference, identity, `${placement}-other`, create).kind).toBe(
      "not-restored",
    );
    expect(
      binding.restore(
        reference,
        { ...identity, sourceDigest: `source:sha256:${"0".repeat(64)}` },
        placement,
        create,
      ).kind,
    ).toBe("not-restored");
    expect(visibleOwners).toBe(0);
  });

  test("disconnect releases accepted and refusal listeners before a retained owner is reused", () => {
    const session = createBm03Session("configuration-disposal");
    let abandonedNotifications = 0;
    const releaseOriginal = session.subscribe(() => abandonedNotifications++);
    session.disconnect();
    expect(session.apply({ ...BM03_DEFAULTS, Np: 3 }).kind).toBe("accepted");
    expect(session.apply({ ...BM03_DEFAULTS, Np: 0 }).kind).toBe("refused");
    expect(abandonedNotifications).toBe(0);
    releaseOriginal();

    let currentNotifications = 0;
    const releaseCurrent = session.subscribe(() => currentNotifications++);
    expect(session.apply({ ...BM03_DEFAULTS, Np: 4 }).kind).toBe("accepted");
    expect(currentNotifications).toBeGreaterThan(0);
    const acceptedNotifications = currentNotifications;
    releaseCurrent();
    expect(session.apply({ ...BM03_DEFAULTS, Np: 0 }).kind).toBe("refused");
    expect(session.apply({ ...BM03_DEFAULTS, Np: 5 }).kind).toBe("accepted");
    expect(currentNotifications).toBe(acceptedNotifications);
    expect(abandonedNotifications).toBe(0);
    session.disconnect();
  });

  test("a malformed import is atomic and an existing accepted run cannot be overwritten", () => {
    const { session } = record({ ...BM03_DEFAULTS, Np: 3, volumeRatio: 3 });
    const checkpoint = session.exportCheckpoint();
    assert.ok(checkpoint);
    const target = createBm03Session(checkpoint.accepted.instanceId);
    const initial = target.getSnapshot();
    const malformed = {
      ...checkpoint,
      accepted: { ...checkpoint.accepted, actionIndex: 0 },
    };
    expect(target.restoreCheckpoint(malformed).kind).toBe("not-restored");
    expect(target.getSnapshot()).toBe(initial);
    expect(target.restoreCheckpoint(checkpoint).kind).toBe("restored");
    const restored = target.getSnapshot();
    expect(target.restoreCheckpoint(checkpoint).kind).toBe("not-restored");
    expect(target.getSnapshot()).toBe(restored);
    expect(target.getServerSnapshot()).toBe(initial);
  });
});
