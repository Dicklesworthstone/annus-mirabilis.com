import { afterAll, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { TestLogger } from "../../testing/log/logger.ts";
import { AVOGADRO_TAPE } from "../avogadro/tape.ts";
import { BM02_TAPE } from "../bm02/tape.ts";
import { BM03_TAPE } from "../bm03/tape.ts";
import { LIGHT_THREAD_TAPE } from "../lightThread/tape.ts";
import { LQ02_TAPE } from "../lq02/tape.ts";
import { LQ03_TAPE } from "../lq03/tape.ts";
import { LQ04_TAPE } from "../lq04/tape.ts";
import { LQ05_TAPE } from "../lq05/tape.ts";
import { LQ06_TAPE } from "../lq06/tape.ts";
import { LQ07_TAPE } from "../lq07/tape.ts";
import { LQ08_TAPE } from "../lq08/tape.ts";
import { LQ09_TAPE } from "../lq09/tape.ts";
import { ME01_TAPE } from "../me01/tape.ts";
import { ME02_TAPE } from "../me02/tape.ts";
import { ME03_TAPE } from "../me03/tape.ts";
import { HISTORICAL_SHELF_TAPES } from "../shelf/tape.ts";
import { SHELF_TAPES } from "../shelfOptics/tape.ts";
import { SR01_TAPE } from "../sr01/tape.ts";
import { SR02_TAPE } from "../sr02/tape.ts";
import { SR04_TAPE } from "../sr04/tape.ts";
import { SR05_TAPE } from "../sr05/tape.ts";
import { SR06_TAPE } from "../sr06/tape.ts";
import { SR07_TAPE } from "../sr07/tape.ts";
import { SR08_TAPE } from "../sr08/tape.ts";
import { SR09_TAPE } from "../sr09/tape.ts";
import { SR10_TAPE } from "../sr10/tape.ts";
import { SR11_TAPE } from "../sr11/tape.ts";
import { SR12_TAPE } from "../sr12/tape.ts";
import { SR13_TAPE } from "../sr13/tape.ts";
import type { ExperimentView, PublishedResult } from "../store/instanceStore.ts";
import type { LabTapeBinding } from "./sessionTape.ts";
import {
  captureSynchronousScientificTape,
  restoreSynchronousScientificTape,
  type SynchronousScientificSession,
} from "./synchronousScientificTape.ts";
import type { TapeV2 } from "./types.ts";

const logger = new TestLogger("synchronous-scientific-recordings");
afterAll(() => logger.flush());
const bindings: readonly LabTapeBinding[] = [
  AVOGADRO_TAPE,
  LIGHT_THREAD_TAPE,
  BM02_TAPE,
  BM03_TAPE,
  LQ02_TAPE,
  LQ03_TAPE,
  LQ04_TAPE,
  LQ05_TAPE,
  LQ06_TAPE,
  LQ07_TAPE,
  LQ08_TAPE,
  LQ09_TAPE,
  ME01_TAPE,
  ME02_TAPE,
  ME03_TAPE,
  SR01_TAPE,
  SR02_TAPE,
  SR04_TAPE,
  SR05_TAPE,
  SR06_TAPE,
  SR07_TAPE,
  SR08_TAPE,
  SR09_TAPE,
  SR10_TAPE,
  SR11_TAPE,
  SR12_TAPE,
  SR13_TAPE,
  ...Object.values(SHELF_TAPES),
  ...Object.values(HISTORICAL_SHELF_TAPES),
];

let serial = 0;
function owner(binding: LabTapeBinding): SynchronousScientificSession {
  return binding.createSession(binding.environment.experimentId + "-receipt-test-" + ++serial);
}

async function captured(binding: LabTapeBinding, session = owner(binding)): Promise<TapeV2> {
  const result = await captureSynchronousScientificTape(binding, session);
  assert(result.kind === "captured", JSON.stringify(result));
  return result.tape;
}

function readout(
  session: SynchronousScientificSession,
  change: (view: ExperimentView) => ExperimentView,
) {
  return { ...session, getSnapshot: () => change(session.getSnapshot() as ExperimentView) };
}

function withOutputs(
  session: SynchronousScientificSession,
  change: (rows: readonly PublishedResult[]) => readonly PublishedResult[],
) {
  return readout(session, (view) => ({
    ...view,
    accepted: view.accepted && { ...view.accepted, outputs: change(view.accepted.outputs) },
  }));
}

describe("synchronous scientific checkpoints", () => {
  for (const binding of bindings) {
    test(
      binding.environment.mode +
        " reproduces a complete calculation with a different owner and action history",
      async () => {
        const source = owner(binding);
        for (let i = 0; i < 2; i++)
          expect(source.apply(source.acceptedParameters()).kind).toBe("accepted");
        const tape = await captured(binding, source);
        expect(tape.acceptedCheckpoint.digest).toMatch(/^host:sha256:[a-f0-9]{64}$/);
        expect(tape.acceptedCheckpoint).toEqual({
          acceptedActionIndex: 0,
          acceptedInputRevision: 0,
          digest: tape.acceptedCheckpoint.digest,
        });
        expect(tape.events).toEqual([]);
        expect(tape.seed).toBe("0");
        const target = owner(binding);
        const restored = await restoreSynchronousScientificTape(
          binding,
          target,
          JSON.parse(JSON.stringify(tape)),
        );
        assert(restored.kind === "restored", JSON.stringify(restored));
        expect(restored.state.identity.runId).not.toBe(source.getSnapshot().accepted?.runId);
        expect(target.acceptedParameters()).toEqual(source.acceptedParameters());
        expect((await captured(binding, target)).acceptedCheckpoint.digest).toBe(
          tape.acceptedCheckpoint.digest,
        );
        logger.log({
          testId: binding.environment.mode + "-verified",
          instrumentId: binding.environment.experimentId,
          outcome: "passed",
        });
      },
    );
  }

  test("optional historical constants and boolean controls survive JSON", async () => {
    const binding = LQ03_TAPE;
    const source = owner(binding);
    const settings = {
      ...binding.defaults,
      T: 4100,
      constantSetId: "einstein-1905-light-quanta-printed",
      coordinate: "wavelength",
      convention: "per-m",
      showClassical: false,
    };
    expect(source.apply(settings).kind).toBe("accepted");
    const tape = await captured(binding, source);
    expect(tape.constantSetId).toBe(settings.constantSetId);
    expect(tape.initialConditions.showClassical).toBe("false");
    const target = owner(binding);
    expect((await restoreSynchronousScientificTape(binding, target, tape)).kind).toBe("restored");
    expect(target.acceptedParameters()).toEqual(settings);
    const unchanged = target.getSnapshot();
    const changed = {
      ...tape,
      initialConditions: { ...tape.initialConditions, showClassical: "true" },
    };
    const result = await restoreSynchronousScientificTape(binding, target, changed);
    assert(result.kind === "not-restored");
    expect(result.notice).toContain("complete results do not match");
    expect(target.getSnapshot()).toBe(unchanged);
  });

  test("scalar, symbolic, semantic and missing output changes all fail before touching the live owner", async () => {
    const binding = ME01_TAPE;
    const tape = await captured(binding);
    const corruptions: ((rows: readonly PublishedResult[]) => readonly PublishedResult[])[] = [
      (rows) =>
        rows.map((r) =>
          r.status === "value" && typeof r.value === "number" ? { ...r, value: r.value + 0.25 } : r,
        ),
      (rows) =>
        rows.map((r) =>
          r.status === "symbolic" ? { ...r, expressionRef: r.expressionRef + ".altered" } : r,
        ),
      (rows) => rows.map((r) => ({ ...r, unit: r.unit + ".altered" })),
      (rows) => rows.map((r) => ({ ...r, ownerId: r.ownerId + ".altered" })),
      (rows) => rows.map((r) => ({ ...r, semanticKind: r.semanticKind + ".altered" })),
      (rows) => rows.slice(1),
    ];
    for (const corrupt of corruptions) {
      const target = owner(binding);
      const before = target.getSnapshot();
      const changed = {
        ...binding,
        createSession: (id: string) => withOutputs(binding.createSession(id), corrupt),
      };
      const result = await restoreSynchronousScientificTape(changed, target, tape);
      assert(result.kind === "not-restored");
      expect(result.notice).toContain("complete results do not match");
      expect(result.newRun?.tape).toEqual(tape);
      expect(target.getSnapshot()).toBe(before);
    }
  });

  test("a changed vector coordinate is detected while every scalar remains identical", async () => {
    const binding = SR08_TAPE;
    const source = owner(binding);
    const original = await captured(binding, source);
    const snapshot = source.getSnapshot() as ExperimentView;
    assert(snapshot.accepted);
    const vector = snapshot.accepted.outputs.find(
      (r) => r.status === "value" && typeof r.value !== "number",
    );
    assert(
      vector?.status === "value" && typeof vector.value !== "number" && vector.value.length > 1,
    );
    const coordinates = vector.value.copy();
    coordinates[1] = (coordinates[1] as number) + 0.125;
    const modified = withOutputs(source, (rows) =>
      rows.map((row) =>
        row === vector
          ? {
              ...vector,
              value: {
                length: coordinates.length,
                at: (i: number) => coordinates[i] as number,
                copy: () => coordinates.slice(),
              },
            }
          : row,
      ),
    );
    const changed = await captured(binding, modified);
    expect(changed.acceptedCheckpoint.digest).not.toBe(original.acceptedCheckpoint.digest);
    const target = owner(binding);
    const before = target.getSnapshot();
    expect((await restoreSynchronousScientificTape(binding, target, changed)).kind).toBe(
      "not-restored",
    );
    expect(target.getSnapshot()).toBe(before);
  });

  test("a truncated numerical view or unsupported published field cannot become a scientific checkpoint", async () => {
    const binding = SR08_TAPE;
    const source = owner(binding);
    const incomplete = withOutputs(source, (rows) =>
      rows.map((row) => {
        if (row.status !== "value" || typeof row.value === "number") return row;
        const view = row.value;
        return { ...row, value: { ...view, copy: () => view.copy().subarray(1) } };
      }),
    );
    const unsupported = withOutputs(source, (rows) =>
      rows.map((row) => ({ ...row, reading: Symbol("unpublished") })),
    );
    for (const session of [incomplete, unsupported]) {
      const result = await captureSynchronousScientificTape(binding, session);
      assert(result.kind === "unavailable");
      expect(result.notice).toContain("incomplete or unsupported");
    }
  });

  test("an unsupported partial stop or mismatched binding never alters accepted work", async () => {
    const binding = ME01_TAPE;
    const tape = await captured(binding);
    const key = Object.keys(tape.initialConditions)[0];
    assert(key);
    const without = Object.fromEntries(
      Object.entries(tape.initialConditions).filter(([k]) => k !== key),
    );
    const records: TapeV2[] = [
      { ...tape, initialConditions: without },
      { ...tape, mode: tape.mode + ".other" },
      { ...tape, seed: "7" as TapeV2["seed"] },
      { ...tape, constantSetId: "other" },
      {
        ...tape,
        modelIdentity: { ...tape.modelIdentity, artifactDigest: "host:sha256:" + "d".repeat(64) },
      },
      {
        ...tape,
        events: [{ actionIndex: 1, commandClass: "setup-change", paramId: key, value: 4 }],
      },
      { ...tape, teachingTapeRef: { tapeId: "the-two-pulses", stepIndex: 0 } },
      { ...tape, acceptedCheckpoint: { ...tape.acceptedCheckpoint, acceptedInputRevision: 2 } },
      {
        ...tape,
        acceptedCheckpoint: { ...tape.acceptedCheckpoint, digest: "host:" + "f".repeat(16) },
      },
      { ...tape, description: "x".repeat(33000) },
    ];
    for (const record of records) {
      const target = owner(binding);
      const before = target.getSnapshot();
      expect((await restoreSynchronousScientificTape(binding, target, record)).kind).toBe(
        "not-restored",
      );
      expect(target.getSnapshot()).toBe(before);
    }
  });

  test("a malformed, partial or superseded publication cannot start recording", async () => {
    const binding = ME01_TAPE;
    const session = owner(binding);
    for (const transform of [
      (view: ExperimentView) => ({ ...view, pending: true }),
      (view: ExperimentView) => ({
        ...view,
        accepted: view.accepted && { ...view.accepted, final: false },
      }),
      (view: ExperimentView) => ({
        ...view,
        requested: view.requested && {
          ...view.requested,
          actionIndex: view.requested.actionIndex + 1,
        },
      }),
      (view: ExperimentView) => ({
        ...view,
        requested: view.requested && {
          ...view.requested,
          revisions: {
            ...view.requested.revisions,
            measurement: view.requested.revisions.measurement + 1,
          },
        },
      }),
    ])
      expect(
        (await captureSynchronousScientificTape(binding, readout(session, transform))).kind,
      ).toBe("unavailable");
  });

  test("refused controls retain the last exact accepted calculation, even while hashing", async () => {
    const binding = LQ03_TAPE;
    const source = owner(binding);
    const first = await captured(binding, source);
    const saving = captureSynchronousScientificTape(binding, source);
    expect(source.apply({ ...source.acceptedParameters(), T: -1 }).kind).toBe("refused");
    expect(source.getSnapshot().status).toBe("refused");
    const capturedAfterRefusal = await saving;
    assert(capturedAfterRefusal.kind === "captured");
    expect(capturedAfterRefusal.tape.acceptedCheckpoint.digest).toBe(
      first.acceptedCheckpoint.digest,
    );
    expect((await captured(binding, source)).acceptedCheckpoint.digest).toBe(
      first.acceptedCheckpoint.digest,
    );
  });

  test("capturing refuses an accepted signed zero whose bit would be lost on JSON transport", async () => {
    const binding = LQ08_TAPE;
    const source = owner(binding);
    expect(source.apply({ ...binding.defaults, collectorPotential: 1 }).kind).toBe("accepted");
    expect(source.apply({ ...binding.defaults, collectorPotential: -0 }).kind).toBe("accepted");
    expect(
      Object.is((source.acceptedParameters() as Record<string, unknown>).collectorPotential, -0),
    ).toBe(true);
    expect((await captureSynchronousScientificTape(binding, source)).kind).toBe("unavailable");
  });

  test("cancellation and newer accepted work supersede isolated verification and old captures", async () => {
    const binding = ME01_TAPE;
    const tape = await captured(binding);
    const target = owner(binding);
    const before = target.getSnapshot();
    const controller = new AbortController();
    const restoring = restoreSynchronousScientificTape(binding, target, tape, {
      signal: controller.signal,
    });
    controller.abort();
    expect((await restoring).kind).toBe("not-restored");
    expect(target.getSnapshot()).toBe(before);
    const superseded = restoreSynchronousScientificTape(binding, target, tape);
    const saving = captureSynchronousScientificTape(binding, target);
    assert(target.startNewRun);
    expect(target.startNewRun(target.acceptedParameters()).kind).toBe("accepted");
    const newer = target.getSnapshot();
    expect((await superseded).kind).toBe("not-restored");
    expect((await saving).kind).toBe("unavailable");
    expect(target.getSnapshot()).toBe(newer);
  });

  for (const [binding, patch] of [
    [LQ08_TAPE, { frequency: 9.1e14 }],
    [SR05_TAPE, { speed: 0.8 }],
    [ME03_TAPE, { emittedEnergy: 4 }],
  ] as const) {
    test(`${binding.environment.experimentId} preserves the entire owner when an unfinished form changes during verification`, async () => {
      const source = owner(binding);
      expect(source.apply({ ...binding.defaults, ...patch }).kind).toBe("accepted");
      const tape = await captured(binding, source);
      const target = owner(binding);
      const before = target.getSnapshot();
      let revision = 0;
      const startingRevision = revision;
      const pending = restoreSynchronousScientificTape(binding, target, tape, {
        isCurrent: () => revision === startingRevision,
      });
      // Typing away and back still represents newer work, although no accepted input changed.
      revision += 2;
      const refused = await pending;
      assert(refused.kind === "not-restored");
      expect(refused.notice).toContain("unfinished edits have been kept");
      expect(refused.newRun).toBeUndefined();
      expect(target.getSnapshot()).toBe(before);

      const currentRevision = revision;
      const restored = await restoreSynchronousScientificTape(binding, target, tape, {
        isCurrent: () => revision === currentRevision,
      });
      expect(restored.kind).toBe("restored");
      expect(target.acceptedParameters()).toEqual(source.acceptedParameters());
      logger.log({
        testId: binding.environment.experimentId + "-newer-form-preserved",
        instrumentId: binding.environment.experimentId,
        outcome: "passed",
      });
    });
  }
});
