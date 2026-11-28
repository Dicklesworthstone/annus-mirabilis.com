/**
 * Hand-written owner bindings for registered catalogue ids
 * (am-inst-registry-dispatcher-66l0). "A reusable physical or numerical law
 * belongs in FrankenSim... Kernels own the law" (AGENTS.md); this module
 * names, per instrument, which kind of owner computed its numbers. No
 * FrankenSim WASM artifact is used anywhere in this repository yet (every
 * number is a labeled host calculation), so every binding below is
 * `reference-evaluator`, pointing at that instrument's real session entry
 * point (`src/experiments/bm0N/session.ts`'s `createBm0NSession`), not a
 * placeholder.
 */

import type { CatalogueId } from "./catalogue.ts";

export type OwnerBinding =
  | Readonly<{ kind: "reference-evaluator"; module: string; function: string }>
  | Readonly<{
      kind: "frankensim";
      capability: string;
      export: string;
      fallback: Readonly<{ module: string; function: string }>;
    }>
  | Readonly<{ kind: "static" }>;

export const OWNER_BINDINGS: Readonly<Partial<Record<CatalogueId, OwnerBinding>>> = Object.freeze({
  "avogadro-lab": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/avogadro/session.ts",
    function: "createAvogadroSession",
  }),
  "shelf-michelson-morley": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/shelfOptics/evaluation.ts",
    function: "evaluateShelfOptics",
  }),
  "shelf-fizeau": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/shelfOptics/evaluation.ts",
    function: "evaluateShelfOptics",
  }),
  "shelf-maxwell-galilean": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/shelfOptics/evaluation.ts",
    function: "evaluateShelfOptics",
  }),

  "lq-01": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/lq01/session.ts",
    function: "createLq01Session",
  }),
  "lq-02": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/lq02/session.ts",
    function: "computeLq02Snapshot",
  }),
  "lq-03": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/lq03/session.ts",
    function: "createLq03Session",
  }),
  "lq-04": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/lq04/session.ts",
    function: "createLq04Session",
  }),
  "lq-05": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/lq05/session.ts",
    function: "createLq05Session",
  }),
  "lq-06": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/lq06/session.ts",
    function: "createLq06Session",
  }),
  "lq-07": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/lq07/session.ts",
    function: "createLq07Session",
  }),
  "lq-08": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/lq08/session.ts",
    function: "createLq08Session",
  }),
  "lq-09": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/lq09/session.ts",
    function: "createLq09Session",
  }),
  "bm-01": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/bm01/session.ts",
    function: "createBm01Session",
  }),
  "bm-02": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/bm02/session.ts",
    function: "computeBm02Snapshot",
  }),
  "bm-03": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/bm03/session.ts",
    function: "createBm03Session",
  }),
  "bm-04": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/bm04/session.ts",
    function: "createBm04Session",
  }),
  "bm-05": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/bm05/session.ts",
    function: "createBm05Session",
  }),
  "bm-06": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/bm06/session.ts",
    function: "createBm06Session",
  }),
  "bm-07": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/bm07/session.ts",
    function: "createBm07Session",
  }),
  "bm-08": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/bm08/session.ts",
    function: "createBm08Session",
  }),
  "sr-01": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/sr01/session.ts",
    function: "createSr01Session",
  }),
  "sr-02": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/sr02/session.ts",
    function: "createSr02Session",
  }),
  "sr-03": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/sr03/session.ts",
    function: "createSr03Session",
  }),
  "sr-04": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/sr04/session.ts",
    function: "createSr04Session",
  }),
  "sr-05": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/sr05/session.ts",
    function: "createSr05Session",
  }),
  "sr-06": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/sr06/session.ts",
    function: "createSr06Session",
  }),
  "sr-07": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/sr07/session.ts",
    function: "createSr07Session",
  }),
  "sr-08": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/sr08/session.ts",
    function: "createSr08Session",
  }),
  "sr-09": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/sr09/session.ts",
    function: "createSr09Session",
  }),
  "sr-10": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/sr10/session.ts",
    function: "createSr10Session",
  }),
  "sr-11": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/sr11/session.ts",
    function: "createSr11Session",
  }),
  "sr-12": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/sr12/session.ts",
    function: "createSr12Session",
  }),
  "sr-13": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/sr13/session.ts",
    function: "createSr13Session",
  }),
  "me-01": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/me01/session.ts",
    function: "createMe01Session",
  }),
  "me-02": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/me02/session.ts",
    function: "createMe02Session",
  }),
  "me-03": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/me03/session.ts",
    function: "createMe03Session",
  }),
  "light-thread": Object.freeze({
    kind: "reference-evaluator",
    module: "src/experiments/lightThread/session.ts",
    function: "createLightThreadSession",
  }),
});

export class MissingOwnerError extends Error {
  readonly id: CatalogueId;
  constructor(id: CatalogueId) {
    super(
      `Registered catalogue id "${id}" has no owner binding. An entry without an owner or ` +
        `explicit static status fails the build (am-inst-registry-dispatcher-66l0 requirements).`,
    );
    this.name = "MissingOwnerError";
    this.id = id;
  }
}

/** Throws `MissingOwnerError` for a registered id with no binding; this is the build-failing check the acceptance criteria require. */
export function assertOwnerBinding(
  id: CatalogueId,
  status: "registered" | "in-preparation",
): OwnerBinding | null {
  if (status === "in-preparation") return null;
  const binding = OWNER_BINDINGS[id];
  if (!binding) throw new MissingOwnerError(id);
  return binding;
}
