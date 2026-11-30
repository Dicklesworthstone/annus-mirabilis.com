import labDigests from "../../generated/lab-source-digests.json";
import type { LabTapeBinding } from "../permalink/sessionTape.ts";
import { createReaderCheckpointBinding } from "../store/readerCheckpoint.ts";
import { type ShelfId, shelfDefaults, validateShelfInput } from "./definition.ts";
import { createShelfSession } from "./session.ts";

/** The 1904 owner has its own source closure and no measured light-speed constant set. */
function historicalBinding(id: ShelfId): LabTapeBinding {
  return Object.freeze({
    environment: Object.freeze({
      experimentId: id,
      mode: `${id}:1904`,
      modelId: `${id}:1904`,
      modelVersion: 1,
      artifactDigest: labDigests[`${id}:1904`].replace(/^source:/, "host:"),
      constantSetId: "none",
      streamVersion: "deterministic",
      allocationId: "deterministic",
    }),
    defaults: shelfDefaults(id, "1904"),
    validate(input: unknown) {
      const checked = validateShelfInput(id, "1904", input);
      return checked.kind === "accepted"
        ? { kind: "accepted", data: checked.parameters }
        : { kind: "refused", refusal: { details: { requirements: checked.message } } };
    },
    createSession: (instanceId: string) => createShelfSession(id, "1904", instanceId),
  });
}

export const HISTORICAL_SHELF_TAPES = Object.freeze({
  "shelf-michelson-morley": historicalBinding("shelf-michelson-morley"),
  "shelf-fizeau": historicalBinding("shelf-fizeau"),
  "shelf-maxwell-galilean": historicalBinding("shelf-maxwell-galilean"),
});

export const HISTORICAL_SHELF_CHECKPOINTS = Object.freeze({
  "shelf-michelson-morley": createReaderCheckpointBinding(
    HISTORICAL_SHELF_TAPES["shelf-michelson-morley"],
  ),
  "shelf-fizeau": createReaderCheckpointBinding(HISTORICAL_SHELF_TAPES["shelf-fizeau"]),
  "shelf-maxwell-galilean": createReaderCheckpointBinding(
    HISTORICAL_SHELF_TAPES["shelf-maxwell-galilean"],
  ),
});
