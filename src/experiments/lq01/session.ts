import { decodeLabHello, decodeLabResponse, LQ01_PROTOCOL } from "../../workers/protocol/lq01.ts";
import { createAcceptedPublicationReader } from "../../workers/scheduler/acceptedPublication.ts";
import { createHostScheduler, type WorkerChannel } from "../../workers/scheduler/hostScheduler.ts";
import {
  createVerifiedWorkerChannel,
  type PublicationVerifier,
} from "../../workers/scheduler/verifiedChannel.ts";
import { createSchedulingPause } from "../lifecycle/schedulingPause.ts";
import { parseResult } from "../results/codec.ts";
import { executionOutcomeRegistry } from "../results/outcomes.ts";
import { createInstanceStore, type RequestToken } from "../store/instanceStore.ts";
import { LQ01_OUTPUTS, LQ01_PARAMETER_CLASSES, type Lq01Parameters } from "./definition.ts";
import { validateLq01Parameters } from "./parameters.ts";

export type PreparedLq01Example = Readonly<{
  sourceDigest: string;
  parameters: Lq01Parameters;
  results: readonly string[];
  stepIndex: number;
  simulationTime: number;
}>;

/** Pure construction: SSR and hydration receive the same precomputed result; no worker starts here. */
export function createLq01Session(
  instanceId: string,
  example: PreparedLq01Example,
  workerFactory: () => WorkerChannel = () => {
    throw new Error("Worker factory not provided for interactive session.");
  },
) {
  const store = createInstanceStore({
    experimentId: "lq-01",
    instanceId,
    initialParameters: example.parameters,
    parameterClasses: LQ01_PARAMETER_CLASSES,
    outputs: LQ01_OUTPUTS,
    allowPartial: true,
  });
  const token = store.issue("setup-change");
  const response = decodeLabResponse(
    {
      messageKind: "result",
      protocolVersion: LQ01_PROTOCOL,
      sourceDigest: example.sourceDigest,
      token,
      result: {
        kind: "accepted",
        data: {
          outputs: example.results.map(parseResult),
          stepIndex: example.stepIndex,
          simulationTime: example.simulationTime,
        },
      },
    },
    token,
    example.sourceDigest,
  );
  if (
    response.result.kind !== "accepted" ||
    !store.publish({ ...token, ...response.result.data, final: true }).accepted
  ) {
    throw new Error("Invalid prepared laboratory example.");
  }
  const serverSnapshot = store.getSnapshot();
  let scheduler: ReturnType<typeof createHostScheduler> | null = null;
  const schedulingPause = createSchedulingPause((paused) => scheduler?.setSchedulingPaused(paused));
  const verifiers = new WeakMap<RequestToken, PublicationVerifier>();
  const publication = createAcceptedPublicationReader(
    store.getSnapshot,
    "lq-01",
    Object.keys(LQ01_OUTPUTS),
  );
  const ownerProtocol = {
    version: LQ01_PROTOCOL,
    decodeHello: decodeLabHello,
    decodeResponse: decodeLabResponse,
  };
  function apply(input: unknown, newRun = false, verify?: PublicationVerifier) {
    const validated = validateLq01Parameters(input);
    if (validated.kind !== "accepted") return validated;
    const parameters = validated.data;
    const previous = store.getSnapshot().requested?.parameters ?? example.parameters;
    const setup: Record<string, number | string | boolean> = {};
    const intervention: Record<string, number | string | boolean> = {};
    for (const key of Object.keys(parameters) as (keyof Lq01Parameters)[]) {
      if (Object.is(parameters[key], previous[key])) continue;
      if (key === "delta" || key === "P" || key === "r") intervention[key] = parameters[key];
      else setup[key] = parameters[key];
    }
    const superseded = () => ({
      kind: "outcome" as const,
      outcome: { outcome: "superseded" as const, ...executionOutcomeRegistry.superseded },
    });
    let request = newRun ? store.issue("setup-change", parameters) : null;
    if (request && store.getSnapshot().requested !== request) return superseded();
    if (!newRun) {
      if (Object.keys(intervention).length) {
        request = store.issue("physical-intervention", intervention, { atSimulatedTime: 0 });
        if (store.getSnapshot().requested !== request) return superseded();
      }
      if (Object.keys(setup).length) {
        request = store.issue("setup-change", setup);
        if (store.getSnapshot().requested !== request) return superseded();
      }
    }
    request ??= store.issue("continue");
    if (store.getSnapshot().requested !== request) return superseded();
    if (verify) verifiers.set(request, verify);
    scheduler ??= createHostScheduler(
      store,
      () =>
        createVerifiedWorkerChannel(workerFactory(), ownerProtocol, example.sourceDigest, (token) =>
          verifiers.get(token),
        ),
      example.sourceDigest,
      {
        ...ownerProtocol,
        decodeResponse(message, token, digest) {
          const response = decodeLabResponse(message, token, digest);
          if (response.result.kind === "accepted")
            publication.remember(token, response.result.data);
          return response;
        },
      },
    );
    scheduler.setSchedulingPaused(schedulingPause.getSchedulingPaused());
    scheduler.request(request);
    return { kind: "accepted" as const, data: request };
  }
  return Object.freeze({
    getSnapshot: store.getSnapshot,
    acceptedPublication: publication.read,
    getServerSnapshot: () => serverSnapshot,
    subscribe: store.subscribe,
    apply: (input: unknown) => apply(input),
    applyVerified: (input: unknown, verify: PublicationVerifier) => apply(input, false, verify),
    /** An explicit new calculation keeps its own identity even when only the phase changes. */
    startNewRun: (input: unknown) => apply(input, true),
    ...schedulingPause,
    stop() {
      scheduler?.cancel();
    },
    /** Safe to reconnect after a StrictMode cleanup or an explicit stop. */
    disconnect() {
      scheduler?.dispose();
      scheduler = null;
    },
    acceptedParameters: () =>
      (store.getSnapshot().accepted?.parameters ?? example.parameters) as unknown as Lq01Parameters,
  });
}
