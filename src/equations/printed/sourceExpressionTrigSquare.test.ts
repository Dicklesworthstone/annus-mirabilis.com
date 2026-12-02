import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { checkDimensions } from "../../content/dimensions/check.ts";
import { strictParse } from "../../content/schemas/strictParse.ts";
import { evaluateExpression } from "../derivations/spotCheck.ts";
import { glyphSignature, printedAtoms } from "../latex/printedAtoms.ts";
import type { CheckedDisplay, DisplayTermBinding, DisplayTermsFile } from "./displayTerms.ts";
import { parseSourceExpression, SourceExpressionError, sourceNodes } from "./sourceExpression.ts";

const path = "content/display-terms/special-relativity.yaml";
const records = strictParse(readFileSync(path, "utf8"), "yaml", path) as DisplayTermsFile;
const mirror = records.displays.find((entry) => entry.display === "eq-s8-d14");
if (!mirror) throw new Error("The stationary mirror pressure must have its printed source.");

function fixture(
  latex: string,
  bindings: readonly DisplayTermBinding[] = mirror!.terms,
): CheckedDisplay {
  const byGlyph = new Map(bindings.map((term) => [glyphSignature(term.glyph), term]));
  return {
    paper: "special-relativity",
    display: "eq-s8-d14",
    latex,
    spoken: mirror!.spoken,
    terms: printedAtoms(latex).flatMap((atom) => {
      // Pi remains the parser's mathematical constant, never an invented physical term.
      if (atom.text === "\\pi") return [];
      const term = byGlyph.get(atom.signature);
      if (!term) throw new Error("Unbound fixture glyph: " + atom.text);
      return [
        {
          termId: "mirror." + atom.start,
          quantityId: term.quantityId,
          glyph: term.glyph,
          start: atom.start,
          end: atom.markEnd,
          ...(atom.bare ? { braced: true } : {}),
        },
      ];
    }),
  };
}

function expression(latex: string) {
  const source = fixture(latex);
  return { source, parsed: parseSourceExpression(source) };
}

describe("squared trigonometric functions in printed source equations", () => {
  for (const command of ["\\cos", "\\sin"]) {
    for (const exponent of ["^2", "^{2}"]) {
      test(command + exponent + " squares the function value and preserves the angle once", () => {
        const { source, parsed } = expression(command + exponent + " \\varphi");
        const row = parsed.rows[0]!;
        expect(row.tree).toMatchObject({
          kind: "power",
          exponent: { num: 2, den: 1 },
          base: { kind: "function", name: command === "\\cos" ? "cos" : "sin" },
        });
        const angle = command === "\\cos" ? Math.PI / 3 : Math.PI / 6;
        const values = Object.fromEntries(source.terms.map((term) => [term.termId, angle]));
        expect(evaluateExpression(row.tree, values)).toBeCloseTo(0.25, 12);
        const nodes = sourceNodes(parsed);
        expect(
          nodes.flatMap(({ node }) => (node.tree.kind === "symbol" ? [node.tree.termId] : [])),
        ).toEqual(source.terms.map((term) => term.termId));
        const applied = nodes.find(({ path }) => path === "row1.base")!.node;
        expect(source.latex.slice(applied.marker!.start, applied.marker!.end)).toBe(command);
        expect(source.latex.slice(row.marker!.start, row.marker!.end)).toBe(source.latex);
        expect(row.operationId).not.toBe(applied.operationId);
      });
    }
  }

  test("the stationary mirror law retains the oblique-incidence square and pressure dimensions", () => {
    const source = fixture(mirror.latex);
    const before = JSON.stringify(source);
    const parsed = parseSourceExpression(source);
    const row = parsed.rows[0]!.tree;
    if (row.kind !== "relation") throw new Error("The mirror source must remain an equality.");
    for (const angle of [0, Math.PI / 4, Math.PI / 2]) {
      const values = Object.fromEntries(
        source.terms.map((term) => [term.termId, term.glyph === "A" ? 3 : angle]),
      );
      expect(evaluateExpression(row.right, values)).toBeCloseTo(
        (18 / (8 * Math.PI)) * Math.cos(angle) ** 2,
        12,
      );
    }
    const quantities = {
      radiationPressureMirror: {
        id: "radiationPressureMirror",
        dimension: ["-1", "1", "-2", "0", "0", "0"],
      },
      lightAmplitudeStationary: {
        id: "lightAmplitudeStationary",
        dimension: ["-1/2", "1/2", "-1", "0", "0", "0"],
      },
      propagationAngleStationary: {
        id: "propagationAngleStationary",
        dimension: ["0", "0", "0", "0", "0", "0"],
      },
    };
    const dimension = checkDimensions(row, quantities);
    expect(dimension.status).toBe("consistent");
    if (dimension.status === "consistent")
      expect(dimension.dimension.map(({ num, den }) => `${num}/${den}`)).toEqual([
        "-1/1",
        "1/1",
        "-2/1",
        "0/1",
        "0/1",
        "0/1",
      ]);
    expect(JSON.stringify(source)).toBe(before);
    expect(source.latex).toBe(mirror.latex);
  });

  test("squaring an angle remains a different operation from squaring its cosine", () => {
    const result = (latex: string) => {
      const { source, parsed } = expression(latex);
      return evaluateExpression(
        parsed.rows[0]!.tree,
        Object.fromEntries(source.terms.map((term) => [term.termId, Math.PI / 3])),
      );
    };
    expect(result("\\cos \\varphi^2")).toBeCloseTo(Math.cos((Math.PI / 3) ** 2), 12);
    expect(result("\\cos^2 \\varphi")).toBeCloseTo(0.25, 12);
    expect(result("-\\cos^{2} \\varphi")).toBeCloseTo(-0.25, 12);
    expect(result("\\cos^2 \\varphi^2")).toBeCloseTo(Math.cos((Math.PI / 3) ** 2) ** 2, 12);
  });

  for (const latex of [
    "\\cos^{-1} \\varphi",
    "\\cos^3 \\varphi",
    "\\cos^{2+2} \\varphi",
    "\\cos^2",
    "\\sin^{2}",
    "\\lg^2 \\varphi",
  ])
    test("refuses unsupported or incomplete notation: " + latex, () => {
      expect(() => parseSourceExpression(fixture(latex))).toThrow(SourceExpressionError);
    });
});
