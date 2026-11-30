/** Keep the accepted cross-paper pulse and observer when its reader view has been evicted. */
import sourceDigests from "../../generated/lab-source-digests.json";
import {
  LIGHT_THREAD_DEFAULTS,
  validateLightThreadParameters,
} from "../../physics/reference/lightThread.ts";
import {
  createReaderCheckpointBinding,
  type ReaderCheckpointTapeBinding,
} from "../store/readerCheckpoint.ts";
import { createLightThreadSession } from "./session.ts";

const tape: ReaderCheckpointTapeBinding = Object.freeze({
  environment: Object.freeze({
    experimentId: "light-thread",
    mode: "light-thread:default",
    modelId: "light-thread-v2",
    modelVersion: 2,
    artifactDigest: sourceDigests["light-thread"].replace(/^source:/, "host:"),
    constantSetId: LIGHT_THREAD_DEFAULTS.constantSetId,
    streamVersion: "deterministic",
    allocationId: "deterministic",
  }),
  defaults: LIGHT_THREAD_DEFAULTS,
  validate(input: unknown) {
    const checked = validateLightThreadParameters(input);
    return checked.kind === "accepted" ? { ...checked, data: checked.parameters } : checked;
  },
  constantSetIdForSettings: (settings) => String(settings.constantSetId),
  createSession(instanceId: string) {
    const session = createLightThreadSession(instanceId);
    return Object.freeze({
      ...session,
      acceptedParameters: () => session.getSnapshot().accepted?.parameters ?? LIGHT_THREAD_DEFAULTS,
    });
  },
});

export const LIGHT_THREAD_READER_CHECKPOINT = createReaderCheckpointBinding(tape);
