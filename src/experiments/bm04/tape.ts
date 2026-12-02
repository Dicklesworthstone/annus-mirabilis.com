import type { WorkerChannel } from "../../workers/scheduler/bm04Scheduler.ts";
import { createDeterministicScientificTape } from "../permalink/deterministicWorkerTape.ts";
import type { WorkerWalkthroughTarget } from "../permalink/walkthroughActions.ts";
import type { WorkerTapeBinding, WorkerTapeSession } from "../permalink/workerSessionTape.ts";
import { createWorkerWalkthroughTarget } from "../permalink/workerWalkthrough.ts";
import { BM04_MODEL, BM04_OUTPUTS, type Bm04Parameters } from "./definition.ts";
import { BM04_DRAFT_TAPE } from "./draftTape.ts";
import { createBm04Session, type PreparedBm04Example } from "./session.ts";

/** Ordinary shared links load the form; explicit playback uses this exact worker source. */
export function createBm04TapeBinding(
  example: PreparedBm04Example,
  workerFactory: () => WorkerChannel,
): WorkerTapeBinding {
  return createDeterministicScientificTape(
    {
      ...BM04_DRAFT_TAPE,
      environment: Object.freeze({
        ...BM04_DRAFT_TAPE.environment,
        artifactDigest: example.sourceDigest.replace(/^source:/, "host:"),
      }),
      createSession: (instanceId: string) => createBm04Session(instanceId, example, workerFactory),
    },
    {
      sourceDigest: example.sourceDigest,
      modelId: BM04_MODEL.id,
      label: "drift-diffusion",
      outputIds: Object.keys(BM04_OUTPUTS),
    },
  );
}

export function createBm04WalkthroughTarget(
  binding: WorkerTapeBinding,
  session: WorkerTapeSession,
  onAccepted: (parameters: Bm04Parameters) => void,
  onStarting?: () => void,
): WorkerWalkthroughTarget {
  return createWorkerWalkthroughTarget(binding, session, onAccepted, onStarting);
}
