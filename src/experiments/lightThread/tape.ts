/** One replay identity for shared light-thread calculations and retained reader checkpoints. */
import sourceDigests from "../../generated/lab-source-digests.json";
import {
  LIGHT_THREAD_DEFAULTS,
  validateLightThreadParameters,
} from "../../physics/reference/lightThread.ts";
import type { LabTapeBinding } from "../permalink/sessionTape.ts";
import { createLightThreadSession } from "./session.ts";

export const LIGHT_THREAD_TAPE: LabTapeBinding = Object.freeze({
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
  createSession: (instanceId: string) => createLightThreadSession(instanceId),
});
