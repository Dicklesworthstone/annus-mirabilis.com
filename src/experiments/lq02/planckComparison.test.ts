import { describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { replayTapeOnSession, tapeForSettings } from "../permalink/sessionTape.ts";
import { createLq02Session } from "./owner.ts";
import { DEFAULT_LQ02_INPUTS } from "./session.ts";
import { LQ02_TAPE } from "./tape.ts";

const planckOutputs = [
  "planckEnergyUpToCutoff",
  "planckTenfoldWidenedEnergy",
  "planckTotal",
] as const;

describe("LQ-02's optional Planck comparison shares one accepted state", () => {
  test("published scalar readings agree with the detailed calculation and name their owners", () => {
    const session = createLq02Session("planck-allocation");
    const calculation = session.getCalculation();
    const accepted = session.getSnapshot().accepted;
    assert.ok(accepted);
    for (const id of planckOutputs) {
      const output = accepted.outputs.find((entry) => entry.quantityId === id);
      expect(output).toMatchObject({
        status: "value",
        unit: "J/m^3",
        value: calculation[id].status === "value" ? calculation[id].value : undefined,
      });
      expect(output?.ownerId).toStartWith("radiation.planck");
    }
    expect(accepted.outputs.find((entry) => entry.quantityId === "classicalTotal")).toMatchObject({
      status: "outside-domain",
      condition: "classical-total-diverges",
    });
  });

  test("changing the probe keeps both spectra, their total and physical run fixed", () => {
    const session = createLq02Session("planck-probe");
    const before = session.getSnapshot().accepted;
    const calculation = session.getCalculation();
    expect(session.apply({ probeFrequency: 5e13 }).kind).toBe("accepted");
    expect(session.getSnapshot().accepted?.runId).toBe(before?.runId);
    for (const id of planckOutputs) expect(session.getCalculation()[id]).toEqual(calculation[id]);
  });

  test("widening updates the cumulative energies and preserves the temperature-owned total", () => {
    const session = createLq02Session("planck-cutoff");
    const before = session.getCalculation();
    expect(session.apply({ nuCutoff: 1e15 }).kind).toBe("accepted");
    const after = session.getCalculation();
    expect(after.planckEnergyUpToCutoff).toEqual(before.planckTenfoldWidenedEnergy);
    expect(after.planckTotal).toEqual(before.planckTotal);
    expect(after.classicalTotal).toEqual(before.classicalTotal);
  });

  test("a rejected edit and the divergence question keep all accepted comparison readings", () => {
    const session = createLq02Session("planck-refused");
    const before = session.getSnapshot();
    const calculation = session.getCalculation();
    expect(session.apply({ T: -1 }).kind).toBe("refused");
    expect(session.removeUpperLimit().status).toBe("outside-domain");
    expect(session.getSnapshot()).toBe(before);
    expect(session.getCalculation()).toBe(calculation);
  });

  test("an extreme but finite temperature retains computable bands beside an unavailable total", () => {
    const session = createLq02Session("planck-large-temperature");
    expect(session.apply({ T: 1e300 }).kind).toBe("accepted");
    const calculation = session.getCalculation();
    expect(calculation.energyUpToCutoff.status).toBe("value");
    expect(calculation.planckEnergyUpToCutoff.status).toBe("value");
    expect(calculation.planckTotal).toMatchObject({
      status: "outside-domain",
      domainKind: "numerical",
    });
    expect(session.getSnapshot().accepted?.parameters.T).toBe(1e300);
  });

  test("a current tape restores the comparison but an older artifact cannot borrow its identity", () => {
    const settings = { ...DEFAULT_LQ02_INPUTS, T: 3000, nuCutoff: 2e14 };
    const tape = tapeForSettings(LQ02_TAPE, settings);
    assert.ok(tape);
    const session = createLq02Session("planck-tape");
    expect(replayTapeOnSession(LQ02_TAPE, session, tape).kind).toBe("success");
    expect(session.acceptedParameters()).toEqual(settings);
    expect(session.getCalculation().planckTotal).toMatchObject({ status: "value" });
    const before = session.getSnapshot();
    const olderArtifact = {
      ...tape,
      modelIdentity: { ...tape.modelIdentity, artifactDigest: `host:sha256:${"0".repeat(64)}` },
    };
    const refused = replayTapeOnSession(LQ02_TAPE, session, olderArtifact);
    expect(refused).toMatchObject({ kind: "refusal", refusalCode: "tape-artifact-mismatch" });
    expect(session.getSnapshot()).toBe(before);
  });
});
