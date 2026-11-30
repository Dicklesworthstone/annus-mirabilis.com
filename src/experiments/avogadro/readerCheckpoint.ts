/** Restore the three-method comparison from its own bounded, synchronous scientific owners. */
import sourceDigests from "../../generated/lab-source-digests.json";
import {
  createReaderCheckpointBinding,
  type ReaderCheckpointTapeBinding,
} from "../store/readerCheckpoint.ts";
import { AVOGADRO_BASES, avogadroBasis } from "./basis.ts";
import { AVOGADRO_DEFAULTS, validateAvogadroParameters } from "./definition.ts";
import { createAvogadroSession } from "./session.ts";

const tape: ReaderCheckpointTapeBinding = Object.freeze({
  environment: Object.freeze({
    experimentId: "avogadro-lab",
    mode: "avogadro-lab:default",
    modelId: "avogadro-lab",
    modelVersion: 1,
    artifactDigest: sourceDigests["avogadro-lab"].replace(/^source:/, "host:"),
    constantSetId: AVOGADRO_BASES[0].setId,
    streamVersion: "deterministic",
    allocationId: "deterministic",
  }),
  defaults: AVOGADRO_DEFAULTS,
  validate(input: unknown) {
    const checked = validateAvogadroParameters(input);
    return checked.kind === "accepted" ? { ...checked, data: checked.parameters } : checked;
  },
  // The radiation route always uses its pinned 1905 constants. This field distinguishes the
  // reader-selected gas-constant basis used by both diffusion routes; the model pins the rest.
  constantSetIdForSettings: (settings) =>
    avogadroBasis({ constantBasis: Number(settings.constantBasis) }).setId,
  createSession(instanceId: string) {
    const session = createAvogadroSession(instanceId);
    return Object.freeze({
      ...session,
      acceptedParameters: () => session.getSnapshot().accepted?.parameters ?? AVOGADRO_DEFAULTS,
    });
  },
});

export const AVOGADRO_READER_CHECKPOINT = createReaderCheckpointBinding(tape);
