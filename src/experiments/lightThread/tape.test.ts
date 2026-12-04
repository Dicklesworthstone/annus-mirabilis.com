import { afterAll, describe, expect, test } from "bun:test";
import { TestLogger } from "../../testing/log/logger.ts";
import { decodeTapePermalink, encodeTapePermalink } from "../permalink/codec.ts";
import {
  calculateNewRun,
  calculateTapeAsNewRun,
  restoreTape,
  restoreTapeFromUrl,
  tapeForSettings,
  tapeStateDigestV2,
} from "../permalink/sessionTape.ts";
import type { TapeV2 } from "../permalink/types.ts";
import type { AcceptedSnapshot } from "../store/instanceStore.ts";
import {
  LIGHT_THREAD_CONSTANT_SETS,
  LIGHT_THREAD_DEFAULTS,
  type LightThreadConstantSetId,
  type LightThreadParameters,
} from "./definition.ts";
import { LIGHT_THREAD_READER_CHECKPOINT } from "./readerCheckpoint.ts";
import { createLightThreadSession } from "./session.ts";
import { LIGHT_THREAD_TAPE } from "./tape.ts";

const logger = new TestLogger("light-thread-permalink");
afterAll(() => logger.flush());

function parameters(constantSetId: LightThreadConstantSetId): LightThreadParameters {
  return {
    ...LIGHT_THREAD_DEFAULTS,
    frequencyHz: 8e14,
    pulseEnergyJ: 2,
    beta: -0.6,
    constantSetId,
  };
}

function accepted(session: ReturnType<typeof createLightThreadSession>): AcceptedSnapshot {
  const snapshot = session.getSnapshot().accepted;
  if (!snapshot) throw new Error("The real light-thread owner has no accepted result.");
  return snapshot;
}

function scalar(snapshot: AcceptedSnapshot, quantityId: string): number {
  const output = snapshot.outputs.find((entry) => entry.quantityId === quantityId);
  if (output?.status !== "value" || typeof output.value !== "number")
    throw new Error(`The real light-thread owner has no scalar ${quantityId}.`);
  return output.value;
}

function tapeFor(input: LightThreadParameters): TapeV2 {
  const tape = tapeForSettings(LIGHT_THREAD_TAPE, input);
  if (!tape) throw new Error("The accepted pulse could not be recorded.");
  return tape;
}

function close(actual: number, expected: number) {
  expect(Math.abs(actual / expected - 1)).toBeLessThan(2e-12);
}

describe("cross-paper light-thread recordings", () => {
  for (const constantSetId of LIGHT_THREAD_CONSTANT_SETS) {
    test(`${constantSetId}: the URL restores the pulse and computes the selected constants`, () => {
      const input = parameters(constantSetId);
      const source = createLightThreadSession("light-source", input);
      const tape = tapeFor(source.acceptedParameters());
      expect(tape.constantSetId).toBe(constantSetId);
      expect(tape.initialConditions.constantSetId).toBe(constantSetId);
      expect(tape.modelIdentity).toEqual({
        modelId: "light-thread-v2",
        modelVersion: 2,
        artifactDigest: LIGHT_THREAD_TAPE.environment.artifactDigest,
      });
      const decoded = decodeTapePermalink(`?tape=${encodeTapePermalink(tape)}`);
      if (decoded.kind !== "success") throw new Error("The pulse URL did not decode.");
      const target = createLightThreadSession("light-recipient");
      expect(restoreTape(LIGHT_THREAD_TAPE, target, decoded.tape).kind).toBe("restored");
      expect(target.acceptedParameters()).toEqual(input);
      expect(accepted(target).outputs).toEqual(accepted(source).outputs);

      // Independent SI and printed-CGS oracles, not another call to the composition owner.
      const historical = constantSetId === "einstein-1905-light-quanta-printed";
      const action = historical ? (8.31e7 / 6.17e23) * 4.866e-11 * 1e-7 : 6.62607015e-34;
      const c = historical ? 3e8 : 299792458;
      const result = accepted(target);
      close(scalar(result, "frequencyMoving"), 1.6e15);
      close(scalar(result, "energyMoving"), 4);
      close(scalar(result, "quantumEnergyStationary"), action * input.frequencyHz);
      close(scalar(result, "quantumRatioStationary"), 2 / (action * input.frequencyHz));
      close(scalar(result, "bodyMassLoss"), 4 / (c * c));
      close(scalar(result, "pairEnergyMoving"), 5);
      logger.log({
        testId: `roundtrip-${constantSetId}`,
        beadId: "am-disc-light-thread-7wm4",
        instrumentId: "light-thread",
        instanceId: result.instanceId,
        runId: result.runId,
        extra: { constantSetId },
        outcome: "passed",
        message:
          "A decoded pulse recording computes its frequency, energy, quantum scale and balanced-emission mass loss using the selected constants.",
      });
    });

    test(`${constantSetId}: an observer-only restore preserves the pulse and physical run`, () => {
      const input = parameters(constantSetId);
      const target = createLightThreadSession("light-observer", { ...input, beta: 0 });
      const before = accepted(target);
      expect(restoreTape(LIGHT_THREAD_TAPE, target, tapeFor(input)).kind).toBe("restored");
      const after = accepted(target);
      expect(after.runId).toBe(before.runId);
      expect(after.revisions.input).toBe(before.revisions.input);
      expect(after.revisions.observer).toBe(before.revisions.observer + 1);
      for (const id of [
        "frequencyStationary",
        "energyStationary",
        "quantumRatioStationary",
        "bodyMassLoss",
      ])
        expect(scalar(after, id)).toBe(scalar(before, id));
      expect(scalar(after, "energyMoving")).not.toBe(scalar(before, "energyMoving"));
    });
  }

  test("reader checkpoints and public recordings use the same binding", () => {
    expect(LIGHT_THREAD_READER_CHECKPOINT.tape).toBe(LIGHT_THREAD_TAPE);
    const session = createLightThreadSession(
      "light-initial",
      parameters("einstein-1905-light-quanta-printed"),
    );
    expect(session.acceptedParameters()).toBe(accepted(session).parameters);
    expect(Object.isFrozen(session.acceptedParameters())).toBe(true);
  });

  test("an explicit new run forks unchanged settings and can reset the complete calculation", () => {
    const input = parameters("einstein-1905-light-quanta-printed");
    const session = createLightThreadSession("light-new-run", input);
    const before = accepted(session);
    const server = session.getServerSnapshot();
    expect(calculateNewRun(LIGHT_THREAD_TAPE, session, input).kind).toBe("calculated");
    const next = accepted(session);
    expect(next.runId).not.toBe(before.runId);
    expect(next.parentRunId).toBe(before.runId);
    expect(next.outputs).toEqual(before.outputs);
    expect(next.revisions.input).toBe(before.revisions.input + 1);
    expect(calculateNewRun(LIGHT_THREAD_TAPE, session, LIGHT_THREAD_DEFAULTS).kind).toBe(
      "calculated",
    );
    expect(session.acceptedParameters()).toEqual(LIGHT_THREAD_DEFAULTS);
    expect(accepted(session).parentRunId).toBe(next.runId);
    close(scalar(accepted(session), "energyMoving"), 0.5);
    expect(session.getServerSnapshot()).toBe(server);
  });

  test("incompatible or corrupted recordings leave the complete accepted state untouched", () => {
    const valid = tapeFor(parameters("einstein-1905-light-quanta-printed"));
    const target = createLightThreadSession("light-kept", {
      ...LIGHT_THREAD_DEFAULTS,
      pulseEnergyJ: 7,
    });
    const before = target.getSnapshot();
    const archive = target.exportCheckpoint();
    for (const bad of [
      {
        ...valid,
        modelIdentity: { ...valid.modelIdentity, artifactDigest: `host:sha256:${"f".repeat(64)}` },
      },
      { ...valid, modelIdentity: { ...valid.modelIdentity, modelVersion: 999 } },
      { ...valid, constantSetId: "modern-si-2019" },
      {
        ...valid,
        acceptedCheckpoint: { ...valid.acceptedCheckpoint, digest: "host:0000000000000000" },
      },
    ]) {
      expect(restoreTape(LIGHT_THREAD_TAPE, target, bad).kind).toBe("not-restored");
      expect(target.getSnapshot()).toBe(before);
      expect(target.exportCheckpoint()).toEqual(archive);
    }
  });

  test("a matching settings digest cannot admit an invalid observer or unknown constants", () => {
    const valid = tapeFor(LIGHT_THREAD_DEFAULTS);
    const target = createLightThreadSession("light-invalid");
    const before = target.getSnapshot();
    for (const patch of [{ beta: 1 }, { constantSetId: "unregistered-constants" }]) {
      const initialConditions = { ...valid.initialConditions, ...patch };
      expect(tapeForSettings(LIGHT_THREAD_TAPE, initialConditions)).toBeNull();
      expect(
        restoreTape(LIGHT_THREAD_TAPE, target, {
          ...valid,
          initialConditions,
          acceptedCheckpoint: {
            ...valid.acceptedCheckpoint,
            digest: tapeStateDigestV2(initialConditions, 0),
          },
        }).kind,
      ).toBe("not-restored");
      expect(target.getSnapshot()).toBe(before);
    }
  });

  test("a refused old artifact can be calculated only by explicitly beginning a new run", () => {
    const input = parameters("einstein-1905-light-quanta-printed");
    const valid = tapeFor(input);
    const target = createLightThreadSession("light-current-model", input);
    const before = accepted(target);
    const refused = restoreTape(LIGHT_THREAD_TAPE, target, {
      ...valid,
      modelIdentity: { ...valid.modelIdentity, artifactDigest: `host:sha256:${"e".repeat(64)}` },
    });
    if (refused.kind !== "not-restored" || !refused.newRun)
      throw new Error("An artifact mismatch must offer an explicitly new calculation.");
    expect(accepted(target)).toBe(before);
    expect(calculateTapeAsNewRun(LIGHT_THREAD_TAPE, target, refused.newRun).kind).toBe(
      "calculated",
    );
    expect(accepted(target).runId).not.toBe(before.runId);
    expect(accepted(target).parentRunId).toBe(before.runId);
    expect(target.acceptedParameters()).toEqual(input);
    expect(accepted(target).outputs).toEqual(before.outputs);
  });

  test("the browser URL path restores a historical pulse without borrowing the default constants", async () => {
    const input = parameters("einstein-1905-light-quanta-printed");
    const tape = tapeFor(input);
    const target = createLightThreadSession("light-url");
    const result = await restoreTapeFromUrl(
      LIGHT_THREAD_TAPE,
      target,
      `https://annus-mirabilis.com/lab/light-thread/?tape=${encodeTapePermalink(tape)}`,
    );
    expect(result.kind).toBe("restored");
    expect(target.acceptedParameters()).toEqual(input);
    close(scalar(accepted(target), "bodyMassLoss"), 4 / 3e8 ** 2);
  });
});
