import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { strictParse } from "../../content/schemas/strictParse.ts";
import { tapeIdentityReport } from "../../content/teachingTapes.ts";
import sessionReplay from "../../generated/session-replay.json";
import { ELECTRON_MASS, ELEMENTARY_CHARGE } from "../../physics/reference/electron.ts";
import { C_SI } from "../../physics/reference/fields.ts";
import { createSr08Session } from "../sr08/session.ts";
import { SR08_TAPE } from "../sr08/tape.ts";
import { createSr12Session } from "../sr12/session.ts";
import { SR12_TAPE } from "../sr12/tape.ts";
import { createSr13Session } from "../sr13/session.ts";
import { SR13_TAPE } from "../sr13/tape.ts";
import type { AcceptedSnapshot, PublishedResult } from "../store/instanceStore.ts";
import { validateControlTape } from "../tapes/schema.ts";
import { playWalkthrough } from "./playWalkthrough.ts";
import { restoreTape } from "./sessionTape.ts";
import { resolveTeachingTape } from "./teachingTapeCatalogue.ts";
import { WALKTHROUGH_CATALOGUE } from "./walkthroughCatalogue.ts";

const recordings = [
  {
    id: "compare-electric-magnetic-fields-2026-12-01",
    archived: "field-frame-change",
    binding: SR08_TAPE,
    create: createSr08Session,
  },
  {
    id: "compare-charge-current-2026-12-01",
    archived: "charge-current",
    binding: SR12_TAPE,
    create: createSr12Session,
  },
  {
    id: "compare-electron-conventions-2026-12-01",
    archived: "electron-dynamics",
    binding: SR13_TAPE,
    create: createSr13Session,
  },
] as const;

function recording(id: string) {
  const path = `content/experiments/tapes/${id}.yaml`;
  return validateControlTape(strictParse(readFileSync(path, "utf8"), "yaml", path), path);
}

function walkthrough(id: string) {
  const found = WALKTHROUGH_CATALOGUE.walkthroughs.find((item) => item.tapeId === id);
  assert.ok(found, `${id} must reach the reader's checkpoint player`);
  return found;
}

function output(snapshot: AcceptedSnapshot, id: string): PublishedResult {
  const found = snapshot.outputs.find((item) => item.quantityId === id);
  assert.ok(found, `Missing accepted output ${id}`);
  return found;
}

function scalar(snapshot: AcceptedSnapshot, id: string): number {
  const found = output(snapshot, id);
  assert.ok(found.status === "value" && typeof found.value === "number", id);
  return found.value;
}

function vector(snapshot: AcceptedSnapshot, id: string): number[] {
  const found = output(snapshot, id);
  assert.ok(found.status === "value" && typeof found.value !== "number", id);
  return Array.from(found.value.copy());
}

function component(snapshot: AcceptedSnapshot, id: string, axis: 0 | 1 | 2): number {
  const values = vector(snapshot, id);
  expect(values).toHaveLength(3);
  const value = values[axis];
  assert.ok(value !== undefined);
  return value;
}

function scientificOutputs(snapshot: AcceptedSnapshot) {
  return snapshot.outputs.map((item) =>
    item.status === "value" && typeof item.value !== "number"
      ? { ...item, value: Array.from(item.value.copy()) }
      : item,
  );
}

/** Relative error matters even for an electron's mass or force; an absolute 1e-12 would pass zero. */
function close(actual: number, expected: number) {
  expect(Number.isFinite(actual)).toBe(true);
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.abs(expected) * 1e-12);
}

for (const { id, archived, binding, create } of recordings) {
  test(`${id} is offered as a verified walkthrough and replays every recorded reading backward`, () => {
    const authored = recording(id);
    const current = walkthrough(id);
    expect(tapeIdentityReport().undeclared).not.toContain(id);
    expect((sessionReplay as Record<string, boolean>)[id]).toBe(true);
    expect(Object.keys(authored.initialConditions).sort()).toEqual(
      Object.keys(binding.defaults).sort(),
    );
    expect(authored.events.length).toBeGreaterThan(0);
    for (const event of authored.events) {
      assert.equal(event.kind, "control");
      // The old records' single event repeated their opening value. Every new step changes one.
      expect(event.value).not.toBe(event.previousValue);
    }
    expect(current.checkpoints.map((stop) => stop.actionIndex)).toEqual([0, 1, 2, 3]);
    const owner = create(`electrodynamics-play-${id}`);
    const complete = playWalkthrough(binding, owner, id);
    assert.equal(complete.kind, "played");
    expect(complete.isNewRun).toBe(false);
    expect(complete.steps).toBe(authored.events.length);

    let readings = 0;
    for (const stop of [...current.checkpoints].reverse()) {
      assert.ok(stop.tape);
      expect(restoreTape(binding, owner, stop.tape).kind).toBe("restored");
      const accepted = owner.getSnapshot().accepted;
      assert.ok(accepted);
      assert.ok(stop.expectedDisplayValues?.length);
      for (const recorded of stop.expectedDisplayValues) {
        assert.ok(recorded.outputId);
        const actual = output(accepted, recorded.outputId);
        assert.ok(actual.status === "value" && typeof actual.value === "number");
        expect(actual.unit).toBe(recorded.unit);
        expect(recorded.constantSetId).toBe(binding.environment.constantSetId);
        close(actual.value, recorded.value);
        readings++;
      }
    }
    console.log(
      `[electrodynamics walkthrough] ${id}: 4 accepted stops, ${readings} recorded readings`,
    );

    // Preserve the earlier record's source identity; a new recording cannot silently relabel it.
    const before = owner.getSnapshot();
    const old = playWalkthrough(binding, owner, archived);
    assert.equal(old.kind, "refused");
    expect(old.code).toBe("tape-artifact-mismatch");
    expect(owner.getSnapshot()).toBe(before);
  });

  test(`${id} refuses a changed executable or damaged checkpoint before changing the live lab`, () => {
    const owner = create(`electrodynamics-negative-${id}`);
    const tape = resolveTeachingTape(id);
    assert.ok(tape);
    const before = owner.getSnapshot();
    const changedExecutable = {
      ...tape,
      modelIdentity: {
        ...tape.modelIdentity,
        artifactDigest: `host:sha256:${"0".repeat(64)}`,
      },
    };
    const identityFailure = playWalkthrough(binding, owner, id, {
      resolve: () => changedExecutable,
    });
    assert.equal(identityFailure.kind, "refused");
    expect(identityFailure.code).toBe("tape-artifact-mismatch");
    expect(owner.getSnapshot()).toBe(before);

    const brokenCheckpoint = {
      ...tape,
      acceptedCheckpoint: { ...tape.acceptedCheckpoint, digest: "host:0000000000000000" },
    };
    const checkpointFailure = playWalkthrough(binding, owner, id, {
      resolve: () => brokenCheckpoint,
    });
    assert.equal(checkpointFailure.kind, "refused");
    expect(checkpointFailure.code).toBe("tape-checkpoint-mismatch");
    expect(owner.getSnapshot()).toBe(before);
  });
}

test("the field walkthrough changes the description, preserves the source and does not equate forces across frames", () => {
  const owner = createSr08Session("recorded-field-science");
  const stops = walkthrough(recordings[0].id).checkpoints;
  let physicalRun: string | undefined;
  const snapshots: AcceptedSnapshot[] = [];
  for (const stop of stops) {
    assert.ok(stop.tape);
    expect(restoreTape(SR08_TAPE, owner, stop.tape).kind).toBe("restored");
    const accepted = owner.getSnapshot().accepted;
    assert.ok(accepted);
    snapshots.push(accepted);
    physicalRun ??= accepted.runId;
    expect(accepted.runId).toBe(physicalRun);
    const beta = owner.acceptedParameters().boost / C_SI;
    const gamma = 1 / Math.sqrt(1 - beta * beta);
    expect(vector(accepted, "electricFieldStationary")).toEqual([0, 1, 0]);
    expect(vector(accepted, "magneticFieldStationary")).toEqual([0, 0, 0]);
    expect(vector(accepted, "chargeVelocityStationary")).toEqual([0, 0, 0]);
    close(component(accepted, "electricFieldMoving", 1), gamma);
    close(component(accepted, "magneticFieldMoving", 2), (-gamma * beta) / C_SI);
    close(component(accepted, "chargeVelocityMoving", 0), -beta * C_SI);
    close(component(accepted, "transverseForceLaboratory", 1), ELEMENTARY_CHARGE);
    close(component(accepted, "transverseForceComoving", 1), ELEMENTARY_CHARGE / gamma);
    close(scalar(accepted, "fieldInvariantE2MinusC2B2Moving"), 1);
    close(scalar(accepted, "particleTimeJacobian"), gamma);
  }
  const forward = snapshots[1];
  const selected = snapshots[2];
  const reversed = snapshots[3];
  assert.ok(forward && selected && reversed);
  expect(vector(forward, "magneticFieldMoving")[2]).toBeLessThan(0);
  expect(vector(reversed, "magneticFieldMoving")[2]).toBeGreaterThan(0);
  expect(scientificOutputs(selected)).toEqual(scientificOutputs(forward));
  expect(component(forward, "transverseForceComoving", 1)).toBeLessThan(
    component(forward, "transverseForceLaboratory", 1),
  );
});

test("the wire walkthrough reverses observed charge without reversing the source current or creating a new trial", () => {
  const owner = createSr12Session("recorded-current-science");
  const stops = walkthrough(recordings[1].id).checkpoints;
  let physicalRun: string | undefined;
  const observedCharges: number[] = [];
  for (const stop of stops) {
    assert.ok(stop.tape);
    expect(restoreTape(SR12_TAPE, owner, stop.tape).kind).toBe("restored");
    const accepted = owner.getSnapshot().accepted;
    assert.ok(accepted);
    physicalRun ??= accepted.runId;
    expect(accepted.runId).toBe(physicalRun);
    const beta = owner.acceptedParameters().boost / C_SI;
    const gamma = 1 / Math.sqrt(1 - beta * beta);
    const rho = scalar(accepted, "chargeDensityMoving");
    const current = vector(accepted, "currentDensityMoving");
    const currentX = component(accepted, "currentDensityMoving", 0);
    observedCharges.push(rho);
    expect(scalar(accepted, "chargeDensityStationary")).toBe(0);
    expect(vector(accepted, "currentDensityStationary")).toEqual([1, 0, 0]);
    close(rho, (-gamma * beta) / C_SI);
    close(currentX, gamma);
    close((C_SI * rho) ** 2 - current.reduce((sum, v) => sum + v * v, 0), -1);
    if (beta !== 0) {
      // This is a two-population current, not a single-carrier velocity J/rho.
      expect(Math.abs(currentX / rho)).toBeGreaterThan(C_SI);
    }
  }
  expect(observedCharges[1]).toBeLessThan(0);
  expect(observedCharges[3]).toBeGreaterThan(0);
});

test("the electron walkthrough compares physical energies and keeps every path point through the force-convention change", () => {
  const owner = createSr13Session("recorded-electron-science");
  const stops = walkthrough(recordings[2].id).checkpoints;
  for (const stop of stops) {
    assert.ok(stop.tape);
    expect(restoreTape(SR13_TAPE, owner, stop.tape).kind).toBe("restored");
    const accepted = owner.getSnapshot().accepted;
    assert.ok(accepted);
    const p = owner.acceptedParameters();
    const beta = p.initialSpeed;
    const gamma = 1 / Math.sqrt(1 - beta * beta);
    close(scalar(accepted, "transverseMassComoving"), ELECTRON_MASS * gamma ** 2);
    close(scalar(accepted, "transverseMassLaboratory"), ELECTRON_MASS * gamma);
    close(scalar(accepted, "kineticEnergy"), ELECTRON_MASS * C_SI ** 2 * (gamma - 1));
    close(scalar(accepted, "kineticEnergyNewtonian"), 0.5 * ELECTRON_MASS * (beta * C_SI) ** 2);
    close(
      scalar(accepted, "radiusCurvatureElectric"),
      (gamma * ELECTRON_MASS * (beta * C_SI) ** 2) / (ELEMENTARY_CHARGE * p.electricFieldY),
    );
    expect(scalar(accepted, "kineticEnergy")).toBeGreaterThan(
      scalar(accepted, "kineticEnergyNewtonian"),
    );
  }
  const atSixTenths = stops.find((stop) => stop.actionIndex === 1);
  assert.ok(atSixTenths?.tape);
  expect(restoreTape(SR13_TAPE, owner, atSixTenths.tape).kind).toBe("restored");
  const source = owner.getSnapshot().accepted;
  assert.ok(source);
  const path = vector(source, "trajectoryPositions");
  expect(path.length).toBeGreaterThan(4);
  expect(path.some((value, index) => index % 2 === 1 && value < 0)).toBe(true);
  close(
    scalar(source, "transverseMassComoving") / scalar(source, "transverseMassLaboratory"),
    1.25,
  );
  expect(owner.apply({ ...owner.acceptedParameters(), forceConvention: "laboratory" }).kind).toBe(
    "accepted",
  );
  const laboratory = owner.getSnapshot().accepted;
  assert.ok(laboratory);
  expect(laboratory.runId).toBe(source.runId);
  expect(scientificOutputs(laboratory)).toEqual(scientificOutputs(source));
  expect(vector(laboratory, "trajectoryPositions")).toEqual(path);
  expect(owner.apply({ ...owner.acceptedParameters(), initialSpeed: 0.9 }).kind).toBe("accepted");
  expect(owner.getSnapshot().accepted?.runId).not.toBe(laboratory.runId);
});
