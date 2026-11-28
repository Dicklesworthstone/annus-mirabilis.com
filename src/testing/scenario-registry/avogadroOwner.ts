/** Scenario projection of the same comparison owner the reader and standalone lab run. */
import { fileURLToPath } from "node:url";
import { AVOGADRO_DEFAULTS } from "../../experiments/avogadro/definition.ts";
import { evaluateAvogadro } from "../../experiments/avogadro/session.ts";
import { nonNumericOr, type OwnerRecord } from "./owners.ts";

export const AVOGADRO_SCENARIO_OWNER: OwnerRecord = {
  id: "avogadro.comparison",
  sourcePath: fileURLToPath(new URL("../../experiments/avogadro/session.ts", import.meta.url)),
  fn: (context) => {
    const evaluated = evaluateAvogadro({ ...AVOGADRO_DEFAULTS, ...context.inputs });
    if (evaluated.kind !== "accepted") {
      const code =
        evaluated.kind === "refused" ? evaluated.refusal.code : evaluated.outcome.outcome;
      return { refused: { outputId: "comparison", status: code, reasonCode: code } };
    }
    const numbers: Record<string, number> = {};
    for (const output of evaluated.outputs) {
      const value = nonNumericOr(output, output.quantityId);
      if (typeof value !== "number") return value;
      numbers[output.quantityId] = value;
    }
    return numbers;
  },
};
