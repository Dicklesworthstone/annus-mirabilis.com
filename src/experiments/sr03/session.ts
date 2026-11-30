import { decodeLabHello, decodeLabResponse, SR03_PROTOCOL } from "../../workers/protocol/sr03.ts";
import { createAcceptedPublicationReader } from "../../workers/scheduler/acceptedPublication.ts";
import { createHostScheduler, type WorkerChannel } from "../../workers/scheduler/hostScheduler.ts";
import {
  createVerifiedWorkerChannel,
  type PublicationVerifier,
} from "../../workers/scheduler/verifiedChannel.ts";
import { createSchedulingPause } from "../lifecycle/schedulingPause.ts";
import { parseResult } from "../results/codec.ts";
import { executionOutcomeRegistry } from "../results/outcomes.ts";
import { createInstanceStore, type Parameters, type RequestToken } from "../store/instanceStore.ts";
import { SR03_OUTPUTS, SR03_PARAMETER_CLASSES, type Sr03Parameters } from "./definition.ts";
import { validateSr03Parameters } from "./parameters.ts";

export type PreparedSr03Example = Readonly<{
  sourceDigest: string;
  parameters: Sr03Parameters;
  results: readonly string[];
  stepIndex: number;
  simulationTime: number;
}>;

export function createSr03Session(
  instanceId: string,
  example: PreparedSr03Example,
  workerFactory: () => WorkerChannel = () => {
    throw new Error("Worker factory not provided for interactive session.");
  },
) {
  const store = createInstanceStore({
    experimentId: "sr-03",
    instanceId,
    initialParameters: example.parameters as unknown as Parameters,
    parameterClasses: SR03_PARAMETER_CLASSES,
    outputs: SR03_OUTPUTS,
    allowPartial: true,
  });
  const token = store.issue("setup-change");
  const response = decodeLabResponse(
    {
      messageKind: "result",
      protocolVersion: SR03_PROTOCOL,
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
    "sr-03",
    Object.keys(SR03_OUTPUTS),
  );
  const ownerProtocol = {
    version: SR03_PROTOCOL,
    decodeHello: decodeLabHello,
    decodeResponse: decodeLabResponse,
  };
  function apply(input: unknown, newRun = false, verify?: PublicationVerifier) {
    const validated = validateSr03Parameters(input);
    if (validated.kind !== "accepted") return validated;
    const parameters = validated.data;
    const previous = store.getSnapshot().requested?.parameters ?? example.parameters;
    const setup: Record<string, number | string | boolean> = {};
    const observer: Record<string, number | string | boolean> = {};
    const measurement: Record<string, number | string | boolean> = {};

    for (const key of Object.keys(parameters) as (keyof Sr03Parameters)[]) {
      if (Object.is(parameters[key], previous[key])) continue;
      const val = parameters[key];
      if (val === undefined) continue;
      const cls = SR03_PARAMETER_CLASSES[key];
      if (cls === "observer") observer[key] = val;
      else if (cls === "measurement") measurement[key] = val;
      else setup[key] = val;
    }

    const superseded = () => ({
      kind: "outcome" as const,
      outcome: { outcome: "superseded" as const, ...executionOutcomeRegistry.superseded },
    });
    let request = Object.keys(measurement).length
      ? store.issue("measurement-change", measurement)
      : null;
    if (request && store.getSnapshot().requested !== request) return superseded();
    if (Object.keys(observer).length) {
      request = store.issue("observer-change", observer);
      if (store.getSnapshot().requested !== request) return superseded();
    }
    if (newRun || Object.keys(setup).length) {
      request = store.issue("setup-change", setup);
      if (store.getSnapshot().requested !== request) return superseded();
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
    /** An explicitly new calculation has a fresh run identity even at unchanged settings. */
    startNewRun: (input: unknown) => apply(input, true),
    ...schedulingPause,
    stop() {
      scheduler?.cancel();
    },
    disconnect() {
      scheduler?.dispose();
      scheduler = null;
    },
    acceptedParameters: () =>
      (store.getSnapshot().accepted?.parameters ?? example.parameters) as unknown as Sr03Parameters,
  });
}
