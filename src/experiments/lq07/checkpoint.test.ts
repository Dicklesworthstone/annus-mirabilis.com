import { afterAll, describe, expect, test } from "bun:test";
import sourceDigests from "../../generated/lab-source-digests.json";
import type { LabReference } from "../../reader/stack/stackStore.ts";
import { TestLogger } from "../../testing/log/logger.ts";
import { checkpointJson } from "../store/instanceCheckpoint.ts";
import {
  createReaderCheckpointBinding,
  type ReaderCheckpointArchive,
  readerCheckpointDigest,
} from "../store/readerCheckpoint.ts";
import { LQ07_DEFAULTS, type Lq07Parameters } from "./definition.ts";
import { createLq07Session, evaluateLq07 } from "./session.ts";
import { LQ07_TAPE } from "./tape.ts";

const logger = new TestLogger("fluorescence-reader-checkpoint");
afterAll(() => logger.flush());
const binding = createReaderCheckpointBinding(LQ07_TAPE);
const identity = {
  experimentId: "lq-07",
  instanceId: "fluorescence-reader",
  sourceDigest: sourceDigests["lq-07"],
};
const placement = "/papers/light-quanta/#s7/fluorescence";

function record(parameters: Lq07Parameters) {
  const session = createLq07Session(identity.instanceId);
  expect(session.apply(parameters).kind).toBe("accepted");
  const accepted = session.getSnapshot().accepted;
  const archived = binding.capture(session, identity, placement);
  if (!accepted || !archived) throw new Error("The real fluorescence owner has no checkpoint.");
  const reference: LabReference = {
    instanceId: accepted.instanceId,
    experimentId: identity.experimentId,
    modelIdentity: identity.sourceDigest,
    runId: accepted.runId,
    ...archived,
  };
  return { session, accepted, reference };
}

describe("the fluorescence owner returns to an accepted reader checkpoint", () => {
  test("initial and changed algebraic results use valid counters without advancing physical time", () => {
    const session = createLq07Session(identity.instanceId);
    const server = session.getServerSnapshot();
    expect(session.exportCheckpoint()).not.toBeNull();
    expect(server.accepted?.stepIndex).toBe(0);
    expect(server.accepted?.simulationTime).toBe(0);
    const calculation = session.getCalculation();
    expect(session.getCalculation()).toBe(calculation);
    expect(Object.isFrozen(calculation)).toBe(true);
    expect(session.apply({ ...LQ07_DEFAULTS, nu2: 600 }).kind).toBe("accepted");
    const changed = session.getSnapshot().accepted;
    expect(changed?.parameters.nu2).toBe(600);
    expect(changed?.parentRunId).toBe(server.accepted?.runId ?? null);
    expect(changed?.stepIndex).toBe(0);
    expect(changed?.simulationTime).toBe(0);
    expect(changed?.outputs).toEqual(session.getCalculation().outputs);
    expect(session.getCalculation()).not.toBe(calculation);
    expect(session.getServerSnapshot()).toBe(server);
  });

  test("restoration preserves the original run, scientific outputs and continuation counters", () => {
    const { session, accepted, reference } = record({ ...LQ07_DEFAULTS, nu2: 600 });
    const restored = binding.restore(reference, identity, placement, createLq07Session);
    if (restored.kind !== "restored") throw new Error(restored.notice);
    expect(restored.session).not.toBe(session);
    expect(restored.session.getSnapshot().accepted).toEqual(accepted);
    expect(restored.session.getCalculation()).toEqual(
      evaluateLq07(accepted.parameters as Lq07Parameters),
    );
    expect(restored.session.apply({ ...LQ07_DEFAULTS, nu2: 600, quantumYield: 0.75 }).kind).toBe(
      "accepted",
    );
    const continued = restored.session.getSnapshot().accepted;
    expect(continued?.parentRunId).toBe(accepted.runId);
    expect(continued?.actionIndex).toBe(accepted.actionIndex + 1);
    expect(continued?.snapshotVersion).toBe(accepted.snapshotVersion + 1);
    expect(continued?.revisions.input).toBe(accepted.revisions.input + 1);
    logger.log({
      testId: "fluorescence-archive-continuation",
      beadId: "am-read-return-stack-oxa",
      instrumentId: "lq-07",
      runId: accepted.runId,
      outcome: "passed",
      message:
        "A fresh fluorescence owner reproduces the archived budget and rates before restoring its run and continuing its counters.",
    });
  });

  test("non-emitting and multi-quantum results keep their nonnumeric statuses through restoration", () => {
    for (const parameters of [
      { ...LQ07_DEFAULTS, nu2: 1000 },
      { ...LQ07_DEFAULTS, regime: "deviation-multi-quantum" as const, multiQuantumK: 2 },
    ]) {
      const { accepted, reference } = record(parameters);
      expect(accepted.outputs.find((output) => output.quantityId === "emittedRate")?.status).toBe(
        "not-applicable",
      );
      const restored = binding.restore(reference, identity, placement, createLq07Session);
      if (restored.kind !== "restored") throw new Error(restored.notice);
      expect(restored.session.getSnapshot().accepted).toEqual(accepted);
      expect(restored.session.getCalculation().rates.status).toBe("not-applicable");
    }
  });

  test("invalid settings leave the accepted calculation and archive unchanged", () => {
    const { session } = record({ ...LQ07_DEFAULTS, nu2: 600 });
    const accepted = session.getSnapshot().accepted;
    const calculation = session.getCalculation();
    const checkpoint = session.exportCheckpoint();
    expect(session.apply({ ...LQ07_DEFAULTS, nu1: -1 }).kind).toBe("refused");
    expect(session.getSnapshot().accepted).toBe(accepted);
    expect(session.getCalculation()).toBe(calculation);
    expect(session.exportCheckpoint()).toEqual(checkpoint);
  });

  test("a matching digest cannot authorize fabricated fluorescence rates", () => {
    const { reference } = record({ ...LQ07_DEFAULTS, nu2: 600 });
    const archive: ReaderCheckpointArchive = JSON.parse(reference.compactTape);
    const outputs = archive.checkpoint.accepted.outputs.map((encoded) => {
      const output = JSON.parse(encoded);
      if (output.quantityId === "emittedRate") output.value *= 2;
      return checkpointJson(output);
    });
    const forged: ReaderCheckpointArchive = {
      ...archive,
      checkpoint: { ...archive.checkpoint, accepted: { ...archive.checkpoint.accepted, outputs } },
    };
    let visibleOwners = 0;
    const result = binding.restore(
      {
        ...reference,
        compactTape: checkpointJson(forged),
        checkpointDigest: readerCheckpointDigest(forged),
      },
      identity,
      placement,
      (id) => {
        visibleOwners++;
        return createLq07Session(id);
      },
    );
    expect(result.kind).toBe("not-restored");
    if (result.kind === "not-restored") expect(result.notice).toContain("does not reproduce");
    expect(visibleOwners).toBe(0);
  });
});
