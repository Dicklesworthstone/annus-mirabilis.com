import { describe, expect, test } from "bun:test";
import labDigests from "../../generated/lab-source-digests.json";
import { withMode1904Guard } from "../../physics/reference/constants.ts";
import type { LabReference } from "../../reader/stack/stackStore.ts";
import { checkpointJson } from "../store/instanceCheckpoint.ts";
import type { Parameters } from "../store/instanceStore.ts";
import { type ReaderCheckpointArchive, readerCheckpointDigest } from "../store/readerCheckpoint.ts";
import { SHELF_IDS, type ShelfId, shelfDefaults } from "./definition.ts";
import { createShelfSession, evaluateShelf } from "./session.ts";
import { HISTORICAL_SHELF_CHECKPOINTS } from "./tape.ts";

function changed(id: ShelfId): Parameters {
  const defaults = shelfDefaults(id, "1904");
  switch (id) {
    case "shelf-michelson-morley":
      return { ...defaults, beta: -0.002, contraction: true, orientation: "90" };
    case "shelf-fizeau":
      return { ...defaults, waterSpeedFractionOfC: 0.9, reversal: true, hypothesis: "full-drag" };
    case "shelf-maxwell-galilean":
      return { ...defaults, wavenumber: 2.5, beta: -0.2, map: "lorentz" };
  }
}

function recorded(id: ShelfId) {
  const owner = withMode1904Guard(() => createShelfSession(id, "1904", `${id}/accepted`));
  expect(withMode1904Guard(() => owner.apply(changed(id))).kind).toBe("accepted");
  const checkpoint = owner.exportCheckpoint();
  const accepted = owner.getSnapshot().accepted;
  const identity = {
    experimentId: id,
    instanceId: `${id}/placement`,
    sourceDigest: labDigests[`${id}:1904`],
  };
  const binding = HISTORICAL_SHELF_CHECKPOINTS[id];
  const archive = binding.capture(owner, identity, "desk:1904");
  if (!checkpoint || !accepted || !archive) throw new Error("Expected a complete shelf record.");
  const reference: LabReference = {
    experimentId: id,
    instanceId: accepted.instanceId,
    modelIdentity: identity.sourceDigest,
    runId: accepted.runId,
    ...archive,
  };
  return { owner, checkpoint, accepted, identity, binding, reference };
}

describe("verified historical optical shelf retention", () => {
  for (const id of SHELF_IDS) {
    test(`${id} restores every reading, accepted setting and run counter under the 1904 guard`, () => {
      const { checkpoint, accepted, identity, binding, reference } = recorded(id);
      const restored = withMode1904Guard(() =>
        binding.restore(reference, identity, "desk:1904", (instanceId) =>
          createShelfSession(id, "1904", instanceId),
        ),
      );
      expect(restored.kind).toBe("restored");
      if (restored.kind !== "restored") throw new Error(restored.notice);
      expect(checkpointJson(restored.session.exportCheckpoint())).toBe(checkpointJson(checkpoint));
      expect(restored.session.acceptedParameters()).toEqual(changed(id));
      expect(restored.session.getSnapshot().accepted?.outputs).toEqual(
        evaluateShelf(id, "1904", changed(id)).outputs,
      );
      expect(reference.compactTape).not.toMatch(/modern-si-2019|laterSpeed|laterIncrement/);
      expect(restored.session.startNewRun(changed(id)).kind).toBe("accepted");
      expect(restored.session.getSnapshot().accepted?.parentRunId).toBe(accepted.runId);
      expect(restored.session.getSnapshot().accepted?.actionIndex).toBe(accepted.actionIndex + 1);
    });

    test(`${id} refuses missing readings and forged values without changing the fresh owner`, () => {
      const { checkpoint, accepted } = recorded(id);
      const output = JSON.parse(checkpoint.accepted.outputs[0] as string);
      expect(output.status).toBe("value");
      output.value += 1;
      for (const outputs of [
        checkpoint.accepted.outputs.slice(1),
        [checkpointJson(output), ...checkpoint.accepted.outputs.slice(1)],
      ]) {
        const fresh = createShelfSession(id, "1904", accepted.instanceId);
        const before = fresh.getSnapshot();
        const altered = { ...checkpoint, accepted: { ...checkpoint.accepted, outputs } };
        expect(fresh.restoreCheckpoint(altered).kind).toBe("not-restored");
        expect(fresh.getSnapshot()).toBe(before);
        expect(fresh.restoreCheckpoint(checkpoint).kind).toBe("restored");
      }
    });

    test(`${id} keeps sources, placements and later modes out of the historical archive`, () => {
      const { identity, binding, reference } = recorded(id);
      const create = (instanceId: string) => createShelfSession(id, "1904", instanceId);
      expect(
        binding.restore(
          reference,
          { ...identity, sourceDigest: labDigests[id] },
          "desk:1904",
          create,
        ).kind,
      ).toBe("not-restored");
      expect(binding.restore(reference, identity, "another:desk", create).kind).toBe(
        "not-restored",
      );
      const archive: ReaderCheckpointArchive = JSON.parse(reference.compactTape);
      for (const tape of [
        { ...archive.tape, mode: `${id}:default` },
        { ...archive.tape, constantSetId: "modern-si-2019" },
      ]) {
        const altered = { ...archive, tape };
        const forged = {
          ...reference,
          compactTape: checkpointJson(altered),
          checkpointDigest: readerCheckpointDigest(altered),
        };
        expect(binding.restore(forged, identity, "desk:1904", create).kind).toBe("not-restored");
      }
    });
  }

  test("a no-return Fizeau reading keeps its model boundary, not an invented interference value", () => {
    const { checkpoint, accepted } = recorded("shelf-fizeau");
    const target = accepted.outputs.find((output) => output.quantityId === "full-drag-shift");
    expect(target?.status).toBe("outside-domain");
    const fresh = createShelfSession("shelf-fizeau", "1904", accepted.instanceId);
    const altered = {
      ...checkpoint,
      accepted: {
        ...checkpoint.accepted,
        outputs: checkpoint.accepted.outputs.map((encoded) => {
          const output = JSON.parse(encoded);
          return output.quantityId === "full-drag-shift"
            ? checkpointJson({ ...output, reason: "An unrelated stored boundary." })
            : encoded;
        }),
      },
    };
    expect(fresh.restoreCheckpoint(altered).kind).toBe("not-restored");
    expect(fresh.restoreCheckpoint(checkpoint).kind).toBe("restored");
    expect(fresh.getSnapshot().accepted?.outputs).toEqual(accepted.outputs);
  });

  test("restoration publishes atomically and cannot overwrite an already active comparison", () => {
    const id = "shelf-maxwell-galilean";
    const { checkpoint, accepted } = recorded(id);
    const fresh = createShelfSession(id, "1904", accepted.instanceId);
    const attempts: string[] = [];
    const unsubscribe = fresh.subscribe(() => {
      expect(fresh.getSnapshot().accepted).toEqual(accepted);
      attempts.push(fresh.apply(shelfDefaults(id, "1904")).kind);
      attempts.push(fresh.restoreCheckpoint(checkpoint).kind);
    });
    expect(fresh.restoreCheckpoint(checkpoint).kind).toBe("restored");
    expect(attempts).toEqual(["refused", "not-restored"]);
    unsubscribe();
    const before = fresh.getSnapshot();
    expect(fresh.restoreCheckpoint(checkpoint).kind).toBe("not-restored");
    expect(fresh.getSnapshot()).toBe(before);
  });
});
