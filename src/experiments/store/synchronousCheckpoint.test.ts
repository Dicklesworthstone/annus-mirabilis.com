import { afterAll, describe, expect, test } from "bun:test";
import sourceDigests from "../../generated/lab-source-digests.json";
import entropyExample from "../../generated/lq04-example.json";
import type { LabReference } from "../../reader/stack/stackStore.ts";
import { TestLogger } from "../../testing/log/logger.ts";
import { LQ03_DEFAULTS } from "../lq03/definition.ts";
import { createLq03Session } from "../lq03/session.ts";
import { LQ03_TAPE } from "../lq03/tape.ts";
import { LQ04_DEFAULTS } from "../lq04/definition.ts";
import { createLq04Session } from "../lq04/session.ts";
import { LQ04_TAPE } from "../lq04/tape.ts";
import type { InstanceCheckpoint } from "./instanceCheckpoint.ts";
import { checkpointJson } from "./instanceCheckpoint.ts";
import {
  createReaderCheckpointBinding,
  MAX_READER_CHECKPOINT_BYTES,
  type ReaderCheckpointArchive,
  readerCheckpointDigest,
} from "./readerCheckpoint.ts";

const logger = new TestLogger("synchronous-reader-checkpoints");
afterAll(() => logger.flush());

const laboratories = [
  {
    id: "lq-03",
    create: createLq03Session,
    defaults: LQ03_DEFAULTS,
    tape: LQ03_TAPE,
    sourceDigest: sourceDigests["lq-03"],
    change: { T: 6000 },
    describe: { coordinate: "wavelength", convention: "per-m" },
    limit: { T: 500, probeNu: 1e16 },
    invalid: { T: -1 },
  },
  {
    id: "lq-04",
    create: createLq04Session,
    defaults: LQ04_DEFAULTS,
    tape: LQ04_TAPE,
    sourceDigest: entropyExample.sourceDigest,
    change: { referenceTemperature: 3200 },
    describe: { volumeRatio: 2 },
    limit: { volumeRatio: 1e-4 },
    invalid: { referenceTemperature: -1 },
  },
] as const;

function requireCheckpoint(value: InstanceCheckpoint | null): InstanceCheckpoint {
  expect(value).not.toBeNull();
  if (!value) throw new Error("The actual laboratory did not export its accepted checkpoint.");
  return value;
}

for (const laboratory of laboratories) {
  describe(`${laboratory.id} restores its accepted scientific point`, () => {
    for (const constantSetId of [undefined, "einstein-1905-light-quanta-printed"] as const) {
      test(`an archived ${constantSetId ?? "legacy modern"} experiment preserves settings, outputs and lineage`, () => {
        const id = `${laboratory.id}-archive-${constantSetId ?? "legacy"}`;
        const owner = laboratory.create(id);
        const parameters = {
          ...laboratory.defaults,
          ...laboratory.change,
          ...(constantSetId ? { constantSetId } : {}),
        };
        expect(owner.apply(parameters).kind).toBe("accepted");
        expect(owner.apply({ ...parameters, ...laboratory.describe }).kind).toBe("accepted");
        const accepted = owner.getSnapshot().accepted;
        const checkpoint = requireCheckpoint(owner.exportCheckpoint());
        owner.disconnect();
        const restored = laboratory.create(id);
        const server = restored.getServerSnapshot();
        expect(restored.restoreCheckpoint(checkpoint).kind).toBe("restored");
        expect(restored.getSnapshot().accepted).toEqual(accepted);
        expect(restored.getServerSnapshot()).toBe(server);
        expect(checkpointJson(restored.exportCheckpoint())).toBe(checkpointJson(checkpoint));
        expect(Object.hasOwn(restored.acceptedParameters(), "constantSetId")).toBe(
          constantSetId !== undefined,
        );
        expect(restored.startNewRun(restored.acceptedParameters()).kind).toBe("accepted");
        const next = restored.getSnapshot().accepted;
        expect(next?.parentRunId).toBe(accepted?.runId ?? null);
        expect(next?.actionIndex).toBe((accepted?.actionIndex ?? 0) + 1);
        expect(next?.snapshotVersion).toBe((accepted?.snapshotVersion ?? 0) + 1);
        expect(restored.restoreCheckpoint(checkpoint).kind).toBe("not-restored");
        expect(restored.getSnapshot().accepted).toBe(next);
        restored.disconnect();
        logger.log({ testId: `${id}-round-trip`, instrumentId: laboratory.id, outcome: "passed" });
      });
    }

    test("the untouched worked example and a typed scientific limit both have usable checkpoints", () => {
      const owner = laboratory.create(`${laboratory.id}-limit`);
      requireCheckpoint(owner.exportCheckpoint());
      expect(owner.apply({ ...laboratory.defaults, ...laboratory.limit }).kind).toBe("accepted");
      expect(
        owner.getSnapshot().accepted?.outputs.some((row) => row.status === "outside-domain"),
      ).toBe(true);
      const checkpoint = requireCheckpoint(owner.exportCheckpoint());
      const restored = laboratory.create(`${laboratory.id}-limit`);
      expect(restored.restoreCheckpoint(checkpoint).kind).toBe("restored");
      expect(restored.getSnapshot().accepted).toEqual(owner.getSnapshot().accepted);
      restored.disconnect();
      owner.disconnect();
    });

    test("forged outputs, malformed identities and inadmissible settings leave the fresh owner untouched", () => {
      const id = `${laboratory.id}-invalid`;
      const owner = laboratory.create(id);
      expect(owner.apply({ ...laboratory.defaults, ...laboratory.change }).kind).toBe("accepted");
      const checkpoint = requireCheckpoint(owner.exportCheckpoint());
      const originalOutput = checkpoint.accepted.outputs.find(
        (encoded) => JSON.parse(encoded).status === "value",
      );
      if (!originalOutput)
        throw new Error("The actual calculation needs a numeric output for this adversarial case.");
      const forgedOutput = JSON.stringify({ ...JSON.parse(originalOutput), value: 42 });
      const corruptions: InstanceCheckpoint[] = [
        {
          ...checkpoint,
          accepted: {
            ...checkpoint.accepted,
            outputs: checkpoint.accepted.outputs.map((row) =>
              row === originalOutput ? forgedOutput : row,
            ),
          },
        },
        { ...checkpoint, accepted: { ...checkpoint.accepted, instanceId: "another-instance" } },
        { ...checkpoint, accepted: { ...checkpoint.accepted, simulationTime: 1 } },
        { ...checkpoint, run: { ...checkpoint.run, forkedAtSimulatedTime: 1 } },
        {
          ...checkpoint,
          accepted: {
            ...checkpoint.accepted,
            snapshotVersion: checkpoint.accepted.snapshotVersion + 1,
          },
        },
        {
          ...checkpoint,
          accepted: {
            ...checkpoint.accepted,
            parameters: { ...checkpoint.accepted.parameters, constantSetId: "unknown" },
          },
        },
      ];
      const restored = laboratory.create(id);
      const before = restored.getSnapshot();
      for (const corrupted of corruptions) {
        expect(restored.restoreCheckpoint(corrupted).kind).toBe("not-restored");
        expect(restored.getSnapshot()).toBe(before);
      }
      expect(restored.restoreCheckpoint(checkpoint).kind).toBe("restored");
      restored.disconnect();
      owner.disconnect();
    });

    test("the original run starts at action one and notification errors are not reported as refused imports", () => {
      const id = `${laboratory.id}-notification`;
      const owner = laboratory.create(id);
      expect(owner.apply({ ...laboratory.defaults, ...laboratory.describe }).kind).toBe("accepted");
      const checkpoint = requireCheckpoint(owner.exportCheckpoint());
      const restored = laboratory.create(id);
      const before = restored.getSnapshot();
      expect(
        restored.restoreCheckpoint({
          ...checkpoint,
          run: { ...checkpoint.run, startedAtActionIndex: 2 },
        }).kind,
      ).toBe("not-restored");
      expect(restored.getSnapshot()).toBe(before);
      const notificationError = new Error("Subscriber failed after restoration");
      const unsubscribe = restored.subscribe(() => {
        throw notificationError;
      });
      expect(() => restored.restoreCheckpoint(checkpoint)).toThrow(notificationError);
      expect(restored.getSnapshot().accepted).toEqual(owner.getSnapshot().accepted);
      expect(checkpointJson(restored.exportCheckpoint())).toBe(checkpointJson(checkpoint));
      unsubscribe();
      expect(restored.restoreCheckpoint(checkpoint).kind).toBe("not-restored");
      restored.disconnect();
      owner.disconnect();
    });

    test("the real reader binding restores after disposal and rejects a forged result with a recomputed checksum", () => {
      const identity = {
        experimentId: laboratory.id,
        instanceId: `instrument-view:${laboratory.id}`,
        sourceDigest: laboratory.sourceDigest,
      };
      const placement = `["/papers/light-quanta/","instrument-view","${laboratory.id}"]`;
      const binding = createReaderCheckpointBinding(laboratory.tape);
      const owner = laboratory.create(`${identity.instanceId}/retained-1-9`);
      expect(owner.apply({ ...laboratory.defaults, ...laboratory.change }).kind).toBe("accepted");
      const accepted = owner.getSnapshot().accepted;
      const archive = binding.capture(owner, identity, placement);
      if (!accepted || !archive) throw new Error("The accepted experiment needs a reader archive.");
      const reference: LabReference = {
        instanceId: accepted.instanceId,
        experimentId: laboratory.id,
        modelIdentity: laboratory.sourceDigest,
        runId: accepted.runId,
        ...archive,
      };
      owner.disconnect();
      const restored = binding.restore(reference, identity, placement, (id) => laboratory.create(id));
      expect(restored.kind).toBe("restored");
      if (restored.kind !== "restored") throw new Error(restored.notice);
      expect(restored.session.getSnapshot().accepted).toEqual(accepted);
      restored.session.disconnect();
      const parsed: ReaderCheckpointArchive = JSON.parse(reference.compactTape);
      const forged: ReaderCheckpointArchive = {
        ...parsed,
        checkpoint: {
          ...parsed.checkpoint,
          accepted: {
            ...parsed.checkpoint.accepted,
            outputs: parsed.checkpoint.accepted.outputs.map((encoded) => {
              const output = JSON.parse(encoded);
              return output.status === "value"
                ? checkpointJson({ ...output, value: 42 })
                : encoded;
            }),
          },
        },
      };
      expect(
        binding.restore(
          {
            ...reference,
            compactTape: checkpointJson(forged, MAX_READER_CHECKPOINT_BYTES),
            checkpointDigest: readerCheckpointDigest(forged),
          },
          identity,
          placement,
          (id) => laboratory.create(id),
        ).kind,
      ).toBe("not-restored");
    });

    test("a rejected draft never enters the saved accepted settings", () => {
      const id = `${laboratory.id}-draft`;
      const owner = laboratory.create(id);
      expect(owner.apply({ ...laboratory.defaults, ...laboratory.change }).kind).toBe("accepted");
      const accepted = owner.getSnapshot().accepted;
      const before = requireCheckpoint(owner.exportCheckpoint());
      expect(owner.apply({ ...owner.acceptedParameters(), ...laboratory.invalid }).kind).toBe(
        "refused",
      );
      expect(owner.getSnapshot().accepted).toBe(accepted);
      const after = requireCheckpoint(owner.exportCheckpoint());
      expect(checkpointJson(after)).toBe(checkpointJson(before));
      const restored = laboratory.create(id);
      expect(restored.restoreCheckpoint(after).kind).toBe("restored");
      expect(restored.getSnapshot().accepted).toEqual(accepted);
      restored.disconnect();
      owner.disconnect();
    });
  });
}
