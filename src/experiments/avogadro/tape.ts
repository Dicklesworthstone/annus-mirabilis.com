/** One replay identity for the three-method laboratory and its retained reader view. */
import sourceDigests from "../../generated/lab-source-digests.json";
import type { LabTapeBinding } from "../permalink/sessionTape.ts";
import { AVOGADRO_BASES, avogadroBasis } from "./basis.ts";
import { AVOGADRO_DEFAULTS, validateAvogadroParameters } from "./definition.ts";
import { createAvogadroSession } from "./session.ts";

export const AVOGADRO_TAPE: LabTapeBinding = Object.freeze({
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
  // Radiation keeps its own pinned historical constants. This identity selects the gas constant
  // used by the two inverse problems, so a modern consistency check never becomes an atom count.
  constantSetIdForSettings: (settings) =>
    avogadroBasis({ constantBasis: Number(settings.constantBasis) }).setId,
  createSession: createAvogadroSession,
});
