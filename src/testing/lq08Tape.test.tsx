import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { PhotoelectricLab } from "../components/lab/lq08/PhotoelectricLab.tsx";
import { strictParse } from "../content/schemas/strictParse.ts";
import {
  LQ08_DEFAULTS,
  LQ08_DISTRIBUTIONS,
  type Lq08Parameters,
} from "../experiments/lq08/definition.ts";
import { createLq08Session } from "../experiments/lq08/session.ts";
import {
  createLq08ReplayRunner,
  LQ08_TAPE_ENVIRONMENT,
  lq08TapeFor as lq08TapeOrNull,
  restoreLq08FromUrl,
  restoreLq08Tape,
} from "../experiments/lq08/tape.ts";
import { decodeTapePermalink, encodeTapePermalink } from "../experiments/permalink/codec.ts";
import { replayTape } from "../experiments/permalink/replay.ts";
import type { TapeV2 } from "../experiments/permalink/types.ts";
import { createContainer, installDom, removeContainer, uninstallDom } from "./reactDom.ts";

/**
 * LQ-08 restores its accepted state from ?tape= (am-inst-permalink-tape-s677).
 *
 * Reopened because 0 of 33 laboratories read a tape: the codec compressed with node:zlib, and no
 * laboratory had a runner. LQ-08 is the first. Every case runs the laboratory's real session, so the
 * validator, owner and store that accept a setting by hand are the ones that restore it.
 */
const SHARED: Lq08Parameters = Object.freeze({
  incidentPower: 0.004,
  frequency: 9.1e14,
  workFunction: 2.9,
  quantumEfficiency: 0.25,
  collectorPotential: -0.5,
  distributionModel: "none",
  transferModel: "complete",
});

/** The tape for these settings; every settings object in this file can travel in one. */
const lq08TapeFor = (p: Lq08Parameters): TapeV2 => {
  const tape = lq08TapeOrNull(p);
  expect(tape).not.toBeNull();
  return tape as TapeV2;
};

const url = (tape: TapeV2) =>
  `https://annus-mirabilis.com/lab/lq-08/?tape=${encodeTapePermalink(tape)}`;

describe("an LQ-08 tape restores the settings it was recorded with", () => {
  test("partial transfer restores bounds and the retained distribution through the real URL codec", async () => {
    const parameters: Lq08Parameters = {
      ...SHARED,
      distributionModel: "uniform",
      transferModel: "partial",
    };
    const tape = lq08TapeFor(parameters);
    expect(tape.initialConditions.transferModel).toBe("partial");
    expect(tape.initialConditions.distributionModel).toBe("uniform");
    const session = createLq08Session("lq08-partial-tape");
    expect(await restoreLq08FromUrl(session, url(tape))).toMatchObject({ kind: "restored", tape });
    expect(session.acceptedParameters()).toEqual(parameters);
    const view = session.getSnapshot();
    expect(view.energyBudget?.transferModel).toBe("partial");
    expect(view.energyBudget?.maxKineticEnergy.status).toBe("underdetermined");
    expect(view.energyBudget?.stoppingPotentialMagnitude.status).toBe("underdetermined");
    expect(view.collectorSweep?.operatingPoint.result.status).toBe("underdetermined");
    expect(view.energyBudget?.snapshotVersion).toBe(view.accepted?.snapshotVersion);
    expect(view.collectorSweep?.snapshotVersion).toBe(view.energyBudget?.snapshotVersion);
    expect(
      view.accepted?.outputs.find((output) => output.quantityId === "maxKineticEnergy")?.status,
    ).toBe("underdetermined");
  });

  test("previous distribution settings explicitly record complete transfer when shared again", async () => {
    const { transferModel: _transfer, ...sixFields } = {
      ...SHARED,
      distributionModel: "uniform" as const,
    };
    const tape = lq08TapeOrNull(sixFields);
    expect(tape).not.toBeNull();
    if (!tape) throw new Error("Expected admitted six-field distribution settings.");
    expect(tape.initialConditions).toEqual({ ...sixFields, transferModel: "complete" });
    const session = createLq08Session("lq08-complete-six-field-tape");
    expect(await restoreLq08FromUrl(session, url(tape))).toMatchObject({ kind: "restored", tape });
    expect(session.acceptedParameters()).toEqual({ ...sixFields, transferModel: "complete" });
    expect(session.getSnapshot().energyBudget?.maxKineticEnergy.status).toBe("value");
  });

  test("every declared distribution restores its own accepted current and curve", async () => {
    for (const distributionModel of LQ08_DISTRIBUTIONS) {
      const parameters = { ...SHARED, distributionModel };
      const tape = lq08TapeFor(parameters);
      expect(tape.initialConditions.distributionModel).toBe(distributionModel);
      const session = createLq08Session("lq08-distribution-tape");
      const initialCurve = session.getSnapshot().collectorSweep;
      expect(await restoreLq08FromUrl(session, url(tape))).toMatchObject({ kind: "restored", tape });
      expect(session.acceptedParameters()).toEqual(parameters);
      const restored = session.getSnapshot();
      expect(restored.collectorSweep).not.toBe(initialCurve);
      expect(restored.collectorSweep).toMatchObject({
        distributionModel,
        snapshotVersion: restored.accepted?.snapshotVersion,
        actionIndex: restored.accepted?.actionIndex,
      });
      expect(restored.collectorSweep?.operatingPoint.collectorPotential).toBe(
        parameters.collectorPotential,
      );
      const ownerCurrent = restored.accepted?.outputs.find(
        (output) => output.quantityId === "photocurrent",
      );
      expect(restored.collectorSweep?.operatingPoint.result.status).toBe(ownerCurrent?.status);
      if (ownerCurrent?.status === "value") {
        expect(restored.collectorSweep?.operatingPoint.result).toMatchObject({
          value: ownerCurrent.value,
        });
      }
    }
  });

  test("a newly shared legacy settings record declares none without rewriting an old artifact", () => {
    const { distributionModel: _model, transferModel: _transfer, ...legacy } = SHARED;
    const tape = lq08TapeOrNull(legacy);
    expect(tape).not.toBeNull();
    if (!tape) throw new Error("Expected an admitted legacy settings record.");
    expect(tape.initialConditions).toEqual(SHARED);
    expect(tape.modelIdentity.artifactDigest).toBe(LQ08_TAPE_ENVIRONMENT.artifactDigest);
    const session = createLq08Session("lq08-old-artifact");
    const before = session.getSnapshot();
    const restored = restoreLq08Tape(session, {
      ...tape,
      modelIdentity: { ...tape.modelIdentity, artifactDigest: `host:sha256:${"0".repeat(64)}` },
      initialConditions: legacy,
    });
    expect(restored.kind).toBe("not-restored");
    expect(session.getSnapshot()).toBe(before);
  });

  test("the link a reader shares restores exactly those settings, and the recorded checkpoint", async () => {
    const tape = lq08TapeFor(SHARED);
    // The tape round-trips through the codec unchanged.
    const decoded = decodeTapePermalink(url(tape));
    expect(decoded.kind).toBe("success");
    const session = createLq08Session("lq08-tape-restore");
    expect(session.acceptedParameters()).toEqual(LQ08_DEFAULTS);
    const restored = await restoreLq08FromUrl(session, url(tape));
    expect(restored).toMatchObject({ kind: "restored", tape });
    expect(session.acceptedParameters()).toEqual(SHARED);
    // A fresh laboratory replaying the tape reaches the checkpoint the tape carries.
    const fresh = createLq08Session("lq08-tape-replay");
    const replayed = replayTape(tape, createLq08ReplayRunner(fresh));
    expect(replayed.kind).toBe("success");
    if (replayed.kind === "success")
      expect(replayed.acceptedCheckpoint).toEqual(tape.acceptedCheckpoint);
  });

  test("the tape's model identity is the manifest's tapeModel", () => {
    const manifest = strictParse(
      readFileSync(
        resolve(dirname(fileURLToPath(import.meta.url)), "../../content/experiments/lq-08.yaml"),
        "utf8",
      ),
      "yaml",
    ) as { tapeModel: { modelId: string; modelVersion: number } };
    expect(LQ08_TAPE_ENVIRONMENT.modelId).toBe(manifest.tapeModel.modelId);
    expect(LQ08_TAPE_ENVIRONMENT.modelVersion).toBe(manifest.tapeModel.modelVersion);
  });

  test("no link leaves the laboratory as it was", async () => {
    const session = createLq08Session("lq08-tape-absent");
    expect(await restoreLq08FromUrl(session, "https://annus-mirabilis.com/lab/lq-08/")).toEqual({
      kind: "absent",
    });
    expect(session.acceptedParameters()).toEqual(LQ08_DEFAULTS);
  });
});

describe("a tape LQ-08 cannot honour is refused in words, and the reader's settings stay", () => {
  const refusedWith = async (tape: TapeV2 | string) => {
    const session = createLq08Session(`lq08-tape-refused-${Math.random()}`);
    const restored =
      typeof tape === "string"
        ? await restoreLq08FromUrl(session, tape)
        : restoreLq08Tape(session, tape);
    expect(restored.kind).toBe("not-restored");
    expect(session.acceptedParameters()).toEqual(LQ08_DEFAULTS);
    return restored.kind === "not-restored" ? restored.notice : "";
  };

  test("a tape recorded under another model version", async () => {
    const tape = lq08TapeFor(SHARED);
    const notice = await refusedWith({
      ...tape,
      modelIdentity: { modelId: "lq-08", modelVersion: 2 },
    });
    expect(notice).toContain('"lq-08@v2"');
  });

  test("settings outside what LQ-08 accepts, named by the laboratory's own sentence", async () => {
    const tape = lq08TapeFor(SHARED);
    const notice = await refusedWith({
      ...tape,
      initialConditions: { ...tape.initialConditions, quantumEfficiency: 7 },
    });
    expect(notice).toMatch(/^This shared state could not be restored\. /);
    expect(notice).not.toContain("Error");
  });

  test("a checkpoint that replay does not reproduce", async () => {
    const tape = lq08TapeFor(SHARED);
    const notice = await refusedWith({
      ...tape,
      acceptedCheckpoint: { ...tape.acceptedCheckpoint, digest: "host:00000000" },
    });
    expect(notice).toContain("consistency checks");
  });

  test("a recorded change LQ-08 refuses stops the replay with parameters-rejected, in the lab's words", async () => {
    // The initial conditions are checked before replay; a recorded change is not, so the runner's
    // parameters-rejected refusal is what stops it. The reader gets the laboratory's sentence, not
    // the error it travels in.
    //
    // THE PLANTED CONTROL IS NUMBERED AT THE CHECKPOINT, or it is never reached. A replay stops
    // where its checkpoint was taken, so a control numbered past it is filtered out before the
    // laboratory can refuse it and the link restores cleanly -- which is how this test went red
    // while nothing it protects had changed. `lq08TapeFor` records no events, so its checkpoint
    // names action 0; that is asserted below rather than believed, and the checkpoint is moved to
    // the control's own index so the replay executes it.
    const tape = lq08TapeFor(SHARED);
    expect(tape.acceptedCheckpoint.acceptedActionIndex).toBe(0);
    const notice = await refusedWith({
      ...tape,
      acceptedCheckpoint: { ...tape.acceptedCheckpoint, acceptedActionIndex: 1 },
      events: [
        { actionIndex: 1, commandClass: "setup-change", paramId: "quantumEfficiency", value: 7 },
      ],
    });
    expect(notice).toMatch(/^This shared state could not be restored\. Enter /);
    expect(notice).not.toContain("parameters-rejected");
    expect(notice).not.toContain("Error");
  });

  test("a tape recorded in another laboratory", async () => {
    const notice = await refusedWith({ ...lq08TapeFor(SHARED), experimentId: "lq-07" });
    expect(notice).toContain("another laboratory, lq-07");
  });

  test("a truncated link", async () => {
    const notice = await refusedWith(url(lq08TapeFor(SHARED)).slice(0, -12));
    expect(notice).toMatch(/^This shared state could not be restored/);
  });
});

describe("the LQ-08 page reads ?tape= from its address", () => {
  beforeEach(async () => {
    await installDom();
  });
  afterEach(async () => {
    await uninstallDom();
  });

  test("opening a shared link shows the shared settings", async () => {
    window.history.replaceState(
      null,
      "",
      `/lab/lq-08/?tape=${encodeTapePermalink(lq08TapeFor(SHARED))}`,
    );
    const container = createContainer();
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(createElement(PhotoelectricLab, {}));
      });
      let status = "";
      for (let i = 0; i < 50 && !status.includes("910 THz"); i++) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
        status = container.querySelector('[role="status"].status-line')?.textContent ?? "";
      }
      // 9.1 × 10¹⁴ Hz is 910 THz; the default is 600.
      expect(status).toContain("a quantum of 910 THz light");
      expect(container.querySelector("[data-tape-notice]")).toBeNull();
    } finally {
      await act(async () => {
        root.unmount();
      });
      removeContainer(container);
      window.history.replaceState(null, "", "/");
    }
  });
});
