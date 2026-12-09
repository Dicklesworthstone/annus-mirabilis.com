import { singleTapePayload } from "./codecCore.ts";
import { validateScientificCheckpoint } from "./schema.ts";
import type { TapeAcceptedCheckpoint, TapeScientificCheckpoint, TapeV2 } from "./types.ts";

type GeneratedScientificState =
  | TapeScientificCheckpoint
  | (Omit<TapeScientificCheckpoint, "streamPositions"> & {
      readonly streamPositionRanges: readonly unknown[];
    });

export type GeneratedCatalogueTape = Omit<TapeV2, "acceptedCheckpoint"> & {
  readonly acceptedCheckpoint: Omit<TapeAcceptedCheckpoint, "scientificState"> & {
    readonly scientificState?: GeneratedScientificState | undefined;
  };
};

/** JSON.stringify's replacer for the two build-owned catalogues. Keep the authored tape's keys
 * and their order, including fields whose omission or normalization is permitted in a URL. */
export function compactCatalogueTape(_key: string, value: unknown): unknown {
  if (!value || typeof value !== "object" || !("tapeVersion" in value) || value.tapeVersion !== 2)
    return value;
  const tape = value as TapeV2;
  if (!tape.acceptedCheckpoint.scientificState) return value;
  const wire = singleTapePayload(tape) as { acceptedCheckpoint: object };
  return { ...tape, acceptedCheckpoint: wire.acceptedCheckpoint };
}

/** Listing labels and settings should not allocate thousands of stream positions for other
 * instruments. A consumer selecting this checkpoint gets the same validated positions on each read. */
export function readCatalogueTape(tape: GeneratedCatalogueTape): TapeV2 {
  const state = tape.acceptedCheckpoint.scientificState;
  if (!state || !("streamPositionRanges" in state)) return tape as TapeV2;
  let scientificState: TapeScientificCheckpoint | undefined;
  return {
    ...tape,
    acceptedCheckpoint: {
      ...tape.acceptedCheckpoint,
      get scientificState() {
        scientificState ??= validateScientificCheckpoint(
          state,
          "tape.acceptedCheckpoint.scientificState",
        );
        return scientificState;
      },
    },
  };
}
