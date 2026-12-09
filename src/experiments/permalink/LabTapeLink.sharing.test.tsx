import { afterEach, beforeEach, expect, test } from "bun:test";
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { withPredictions } from "../../components/lab/PredictGate.tsx";
import { installDom, uninstallDom } from "../../testing/reactDom.ts";
import { createLq03Session } from "../lq03/session.ts";
import { LQ03_TAPE } from "../lq03/tape.ts";
import { createMe03Session } from "../me03/session.ts";
import { ME03_TAPE } from "../me03/tape.ts";
import { decodeTapePermalink, encodeTapePermalink } from "./codec.ts";
import { type LabTapeLinkState, useLabTapeLink } from "./LabTapeLink.tsx";
import { tapeForSettings, tapeStateDigestV2, tapeStateOf } from "./sessionTape.ts";
import type { TapeV2 } from "./types.ts";

let root: Root | null = null;
const privatePredictions: NonNullable<TapeV2["predictions"]> = [
  { promptId: "boundary-prediction", form: "candidate", payload: { candidateId: "matter" } },
];
beforeEach(async () => installDom());
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  await uninstallDom();
});

function recordedBoundary(): TapeV2 {
  const opening = tapeForSettings(ME03_TAPE, ME03_TAPE.defaults);
  const settings = tapeStateOf({ ...ME03_TAPE.defaults, boundary: "radiation" });
  if (!opening || !settings) throw new Error("The real boundary laboratory must accept its tape.");
  return {
    ...opening,
    predictions: [
      { promptId: "boundary-prediction", form: "candidate", payload: { candidateId: "radiation" } },
    ],
    events: [
      {
        actionIndex: 1,
        commandClass: "measurement-change",
        paramId: "boundary",
        value: "radiation",
      },
    ],
    acceptedCheckpoint: {
      acceptedActionIndex: 1,
      acceptedInputRevision: 1,
      digest: tapeStateDigestV2(settings, 1),
    },
  };
}

async function waitFor(check: () => boolean) {
  const deadline = Date.now() + 2000;
  while (!check()) {
    if (Date.now() >= deadline) throw new Error("The shared tape did not finish restoring.");
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function mountShared(source: "url" | "walkthrough", copySnapshots = false) {
  const owner = createMe03Session(`retained-tape-${source}-${copySnapshots}`);
  const session = copySnapshots
    ? {
        ...owner,
        getSnapshot() {
          const view = owner.getSnapshot();
          return {
            ...view,
            accepted: view.accepted
              ? { ...view.accepted, revisions: { ...view.accepted.revisions } }
              : null,
          };
        },
        acceptedParameters: () => ({ ...owner.acceptedParameters() }),
      }
    : owner;
  const tape = recordedBoundary();
  const callbacks: object[] = [];
  let current: LabTapeLinkState | null = null;
  function Probe() {
    const view = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getServerSnapshot);
    current = useLabTapeLink(ME03_TAPE, session, view.accepted?.parameters, true, (parameters) => {
      callbacks.push(parameters);
    });
    return null;
  }
  const link = () => {
    if (!current) throw new Error("The laboratory link must mount before it can share.");
    return current;
  };
  window.history.replaceState(
    {},
    "",
    source === "url" ? `/lab/me-03/?tape=${encodeTapePermalink(tape)}` : "/lab/me-03/",
  );
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<Probe />));
  if (source === "url") {
    await waitFor(() => callbacks.length > 0 || Boolean(link().notice));
  } else {
    const target = link().walkthrough;
    if (!target || target.kind !== "session") throw new Error("Expected a session walkthrough.");
    await act(async () => {
      expect(target.restore(tape)).toEqual({ kind: "restored" });
    });
  }
  expect(link().notice).toBe("");
  expect(callbacks).toEqual([{ ...ME03_TAPE.defaults, boundary: "radiation" }]);
  await waitFor(() => Boolean(link().recordingTape));
  return { owner, tape, link, render: () => root?.render(<Probe />) };
}

for (const source of ["url", "walkthrough"] as const) {
  test(`${source} restores keep the complete record for sharing and a fresh recorder baseline`, async () => {
    const { owner, tape, link } = await mountShared(source);
    expect(link().shareTape).toEqual(tape);
    expect(link().shareTapeIsRecorded).toBe(true);
    const shared = link().shareTape;
    if (!shared) throw new Error("A restored record must be available to share.");
    const decorated = withPredictions(link(), { predictions: privatePredictions });
    expect(decorated.shareTape).toBe(shared);
    expect(decorated.shareTape?.predictions).toEqual(tape.predictions);
    const decoded = decodeTapePermalink(encodeTapePermalink(shared));
    expect(decoded.kind).toBe("success");
    if (decoded.kind !== "success") throw new Error("The shared record must decode.");
    expect(decoded.tape).toEqual(tape);
    expect(link().recordingTape?.events).toEqual([]);
    expect(link().recordingTape?.predictions).toBeUndefined();
    expect(link().recordingTape?.acceptedCheckpoint.acceptedActionIndex).toBe(0);
    expect(link().recordingTape?.initialConditions).toEqual(
      tapeStateOf(owner.acceptedParameters()),
    );

    const accepted = owner.getSnapshot().accepted;
    await act(async () => {
      expect(owner.apply({ ...owner.acceptedParameters(), emittedEnergy: -1 }).kind).toBe(
        "refused",
      );
    });
    expect(owner.getSnapshot().accepted).toBe(accepted);
    expect(link().shareTape).toBe(shared);
  });

  for (const change of ["new run", "away and back"] as const) {
    test(`${source} shares retire after a ${change} with the same final settings`, async () => {
      const { owner, tape, link } = await mountShared(source);
      const before = owner.getSnapshot().accepted;
      const parameters = { ...owner.acceptedParameters() };
      await act(async () => {
        if (change === "new run") {
          expect(owner.startNewRun(parameters).kind).toBe("accepted");
        } else {
          expect(owner.apply({ ...parameters, boundary: "matter" }).kind).toBe("accepted");
          expect(owner.apply(parameters).kind).toBe("accepted");
        }
      });
      expect(owner.acceptedParameters()).toEqual(parameters);
      expect(owner.getSnapshot().accepted?.snapshotVersion).toBeGreaterThan(
        before?.snapshotVersion ?? 0,
      );
      await waitFor(() => Boolean(link().recordingTape));
      expect(link().shareTape).not.toEqual(tape);
      expect(link().shareTape).toBe(link().recordingTape);
      expect(link().shareTapeIsRecorded).toBe(false);
      expect(link().shareTape?.events).toEqual([]);
      expect(link().shareTape?.predictions).toBeUndefined();
      expect(link().shareTape?.initialConditions).toEqual(tapeStateOf(parameters));
      const decorated = withPredictions(link(), { predictions: privatePredictions });
      expect(decorated.shareTape?.predictions).toEqual(privatePredictions);
      expect(decorated.recordingTape).toBe(decorated.shareTape);
      expect(decorated.recordingTape?.acceptedCheckpoint).toBe(
        link().recordingTape?.acceptedCheckpoint,
      );
      expect(link().recordingTape?.predictions).toBeUndefined();
    });
  }
}

test("equivalent copied snapshots keep the verified shared record", async () => {
  const { tape, link, render } = await mountShared("url", true);
  const shared = link().shareTape;
  await act(async () => render());
  expect(link().shareTape).toBe(shared);
  expect(link().shareTape).toEqual(tape);
});

test("a newer run between replay and its promise callback keeps its own share state", async () => {
  const owner = createMe03Session("retained-tape-late-callback");
  const callbacks: object[] = [];
  let current: LabTapeLinkState | null = null;
  let scheduled = false;
  const stop = owner.subscribe(() => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => owner.startNewRun(owner.acceptedParameters()));
  });
  function Probe() {
    const view = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getServerSnapshot);
    current = useLabTapeLink(ME03_TAPE, owner, view.accepted?.parameters, true, (parameters) => {
      callbacks.push(parameters);
    });
    return null;
  }
  const link = () => {
    if (!current) throw new Error("The laboratory link must mount before it can share.");
    return current;
  };
  window.history.replaceState(
    {},
    "",
    `/lab/me-03/?tape=${encodeTapePermalink(recordedBoundary())}`,
  );
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  try {
    await act(async () => root?.render(<Probe />));
    await waitFor(() => Boolean(link().note));
    await waitFor(() => Boolean(link().recordingTape));
    expect(scheduled).toBe(true);
    expect(callbacks).toEqual([]);
    expect(link().note).toContain("current experiment has been kept");
    expect(link().shareTape).toBe(link().recordingTape);
    expect(link().shareTape?.predictions).toBeUndefined();
    expect(link().shareTape?.events).toEqual([]);
    expect(link().shareTape?.initialConditions).toEqual(tapeStateOf(owner.acceptedParameters()));
  } finally {
    stop();
  }
});

test("a pending worker capture and legacy state shares still offer current predictions", () => {
  const tape = recordedBoundary();
  const current: LabTapeLinkState = {
    notice: "",
    shareTape: tape,
    recordingTape: null,
    shareTapeIsRecorded: false,
  };
  expect(
    withPredictions(current, { predictions: privatePredictions }).shareTape?.predictions,
  ).toEqual(privatePredictions);
  const retained = { ...current, shareTapeIsRecorded: true };
  expect(withPredictions(retained, { predictions: privatePredictions })).toBe(retained);
  const legacy: LabTapeLinkState = { notice: "", shareTape: tape };
  expect(
    withPredictions(legacy, { predictions: privatePredictions }).shareTape?.predictions,
  ).toEqual(privatePredictions);
});

test("a spectrum input refusal keeps the verified accepted record available to share", async () => {
  const owner = createLq03Session("retained-spectrum-refusal");
  const tape = tapeForSettings(LQ03_TAPE, { ...LQ03_TAPE.defaults, T: 6000 });
  if (!tape) throw new Error("The real spectrum laboratory must accept its tape.");
  let current: LabTapeLinkState | null = null;
  function Probe() {
    const view = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getServerSnapshot);
    current = useLabTapeLink(LQ03_TAPE, owner, view.accepted?.parameters);
    return null;
  }
  const link = () => {
    if (!current) throw new Error("The spectrum link must mount before it can share.");
    return current;
  };
  window.history.replaceState({}, "", "/lab/lq-03/");
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<Probe />));
  const target = link().walkthrough;
  if (!target || target.kind !== "session") throw new Error("Expected a session walkthrough.");
  await act(async () => {
    expect(target.restore(tape)).toEqual({ kind: "restored" });
  });
  expect(link().shareTape).toBe(tape);
  const accepted = owner.getSnapshot().accepted;
  await act(async () => {
    expect(owner.apply({ ...owner.acceptedParameters(), T: -1 }).kind).toBe("refused");
  });
  expect(owner.getSnapshot().status).toBe("refused");
  expect(owner.getSnapshot().accepted).toBe(accepted);
  expect(link().shareTape).toBe(tape);
  expect(link().shareTapeIsRecorded).toBe(true);
});
