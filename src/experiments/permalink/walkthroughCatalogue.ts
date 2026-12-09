/** Loaded on demand by a reader opening the checkpoint player; never imports node:fs in a lab. */
import generated from "../../generated/walkthroughs.json";
import { type GeneratedCatalogueTape, readCatalogueTape } from "./catalogueWire.ts";
import type {
  CheckpointWalkthrough,
  WalkthroughCatalogue,
  WalkthroughCheckpoint,
} from "./walkthroughCheckpoints.ts";

type GeneratedCheckpoint = Omit<WalkthroughCheckpoint, "tape"> & {
  tape: GeneratedCatalogueTape | null;
};

const payload = generated as unknown as {
  problems: readonly string[];
  walkthroughs: readonly (Omit<CheckpointWalkthrough, "checkpoints"> & {
    checkpoints: readonly GeneratedCheckpoint[];
  })[];
};

export const WALKTHROUGH_CATALOGUE: WalkthroughCatalogue = {
  ...payload,
  walkthroughs: payload.walkthroughs.map((walkthrough) => ({
    ...walkthrough,
    checkpoints: walkthrough.checkpoints.map((checkpoint) => ({
      ...checkpoint,
      tape: checkpoint.tape && readCatalogueTape(checkpoint.tape),
    })),
  })),
};
