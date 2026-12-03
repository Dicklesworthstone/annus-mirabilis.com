import { describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { getQuantityRegistry } from "../../content/quantities/registry.ts";
import { getConstantSet } from "../../physics/reference/constants.ts";
import { spectralConstantsSI } from "../../physics/reference/radiation/spectralConstants.ts";
import { planckFrequencyEnergyDensity } from "../../physics/reference/radiation.ts";
import { PrintedOperationReference } from "../../reader/faces/PrintedOperationReference.tsx";
import { withinTolerance } from "../../units/tolerance.ts";
import type { Expression } from "../ast.ts";
import { evaluateExpression } from "../derivations/spotCheck.ts";
import { type CheckedDisplay, compilePrintedDisplay } from "./displayTerms.ts";
import { LIGHT_QUANTA_STATISTICAL_GUIDES } from "./lightQuantaStatisticalOperations.ts";
import { checkPaperDisplays } from "./paperDisplays.ts";
import { parseSourceExpression, sourceNodes } from "./sourceExpression.ts";
import { compilePrintedSourceSemantics } from "./sourceSemantics.ts";

const IDS = ["eq-s2-d1", "eq-s5-d1", "eq-s5-d2", "eq-s5-d4", "eq-s5-d10", "eq-s6-d5"];
const checked = await checkPaperDisplays(process.cwd(), "light-quanta");
assert(checked && checked.problems.length === 0, "The real source records must check cleanly.");
const quantities = getQuantityRegistry().quantities;
function display(id: string): CheckedDisplay {
  const source = checked?.displays.find((item) => item.display === id);
  assert(source, `The actual paper must contain ${id}.`);
  return source;
}
function parse(source: CheckedDisplay) {
  const guide = LIGHT_QUANTA_STATISTICAL_GUIDES[source.display];
  assert(guide);
  return parseSourceExpression(source, guide.symbolIndices ?? {}, guide.allowChainedRelations, {
    ...(guide.functionArities ? { functionArities: guide.functionArities } : {}),
    allowCalculus: guide.allowCalculus ?? false,
    allowExponentials: guide.allowExponentials ?? false,
  });
}
function compile(source: CheckedDisplay) {
  const result = compilePrintedSourceSemantics(source, compilePrintedDisplay(source), quantities);
  assert(result, "An admitted source relation needs its operation readings.");
  return result;
}
function close(actual: number, expected: number, relative = 2e-12) {
  expect(Number.isFinite(actual)).toBe(true);
  expect(withinTolerance(actual, expected, { relative }).ok).toBe(true);
}
function values(source: CheckedDisplay, given: Readonly<Record<string, number>>) {
  return Object.fromEntries(
    source.terms.map((term) => {
      const value = given[term.quantityId];
      assert(value !== undefined, `Independent input missing: ${term.quantityId}`);
      return [term.termId, value];
    }),
  );
}
function firstRelation(source: CheckedDisplay) {
  const tree = parse(source).rows[0]?.tree;
  assert(tree?.kind === "relation");
  return tree;
}
/** Move physical spans with a changed unbound operator; stale offsets cannot cause a refusal. */
function replace(source: CheckedDisplay, from: string, to: string, occurrence = 0): CheckedDisplay {
  let at = source.latex.indexOf(from);
  for (let i = 0; i < occurrence && at >= 0; i++) at = source.latex.indexOf(from, at + from.length);
  assert(at >= 0, "The negative must actually replace a source operator.");
  const end = at + from.length;
  assert(source.terms.every((term) => term.end <= at || term.start >= end));
  const delta = to.length - from.length;
  return {
    ...source,
    latex: source.latex.slice(0, at) + to + source.latex.slice(end),
    terms: source.terms.map((term) =>
      term.start >= end ? { ...term, start: term.start + delta, end: term.end + delta } : term,
    ),
  };
}
function refuses(action: () => unknown, code: string) {
  let caught: unknown;
  try {
    action();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(Error);
  expect(caught).toMatchObject({ code });
}

describe("the printed statistical bridge from the full spectrum to quantum energy", () => {
  test("every selected source relation compiles with unchanged MathML and exact physical occurrences", () => {
    expect(Object.keys(LIGHT_QUANTA_STATISTICAL_GUIDES).sort()).toEqual([...IDS].sort());
    let operations = 0;
    let terms = 0;
    for (const id of IDS) {
      const source = display(id);
      const before = JSON.stringify(source);
      const original = compilePrintedDisplay(source);
      const built = compile(source);
      const mathml = (html: string) => html.slice(0, html.indexOf('<span class="katex-html"'));
      expect(mathml(built.html)).toBe(mathml(original.html));
      expect(JSON.stringify(source)).toBe(before);
      expect(built.semantics.dimensionStatus).toBe("consistent");
      expect(built.semantics.operations.length).toBeGreaterThan(0);
      const physical = sourceNodes(parse(source)).flatMap(({ node }) =>
        node.tree.kind === "symbol" ? [node.tree.termId] : [],
      );
      expect(physical.sort()).toEqual(source.terms.map((term) => term.termId).sort());
      expect(new Set(physical).size).toBe(source.terms.length);
      for (const operation of built.semantics.operations)
        expect(built.html).toContain(`data-op="${operation.id}"`);
      for (const term of source.terms) expect(built.html).toContain(`data-term="${term.termId}"`);
      operations += built.semantics.operations.length;
      terms += source.terms.length;
    }
    console.info(
      JSON.stringify({
        event: "printed-statistical-source-coverage",
        displays: IDS.length,
        operations,
        terms,
      }),
    );
  });

  test("the printed full spectrum matches the independent Planck owner at low, middle and high frequency", () => {
    const source = display("eq-s2-d1");
    const tree = firstRelation(source);
    for (const id of ["modern-si-2019", "einstein-1905-light-quanta-printed"]) {
      const constants = getConstantSet(id);
      const { A, B } = spectralConstantsSI(constants);
      for (const temperature of [1000, 5000]) {
        for (const x of [0.001, 1, 10]) {
          const frequency = (x * temperature) / B;
          const owned = planckFrequencyEnergyDensity(frequency, temperature, constants);
          assert(owned.status === "value");
          const bindings = values(source, {
            frequencyEnergyDensity: owned.value,
            wienConstantAlpha: A,
            wienConstantBeta: B,
            frequency,
            temperature,
          });
          close(evaluateExpression(tree.right, bindings), owned.value);
          if (x === 1) {
            const wien = A * frequency ** 3 * Math.exp(-x);
            expect(Math.abs(owned.value - wien)).toBeGreaterThan(owned.value * 0.3);
          }
        }
      }
    }
  });

  test("the entropy functions keep distinct system identities and apply to a joint probability", () => {
    const separate = compile(display("eq-s5-d1")).semantics.rows;
    expect(separate).toHaveLength(2);
    for (const [index, tree] of separate.entries()) {
      assert(tree.kind === "relation");
      expect(tree.left).toMatchObject({
        kind: "symbol",
        quantityId: "entropy",
        index: String(index + 1),
      });
      expect(tree.right).toMatchObject({
        kind: "symbol",
        quantityId: "entropy",
        index: String(index + 1),
        at: { kind: "symbol", quantityId: "configurationProbability", index: String(index + 1) },
      });
    }
    const joined = compile(display("eq-s5-d2")).semantics;
    expect(joined.rows).toHaveLength(2);
    expect(joined.continuationRows).toEqual([1]);
    const [first, second] = joined.rows;
    assert(first?.kind === "relation" && second?.kind === "relation");
    expect(second.left).toEqual(first.left);
    const source = display("eq-s5-d4");
    const relation = firstRelation(source);
    assert(relation.left.kind === "symbol" && relation.left.at?.kind === "product");
    assert(relation.right.kind === "sum");
    expect(relation.left.at.args.map((arg) => (arg.kind === "symbol" ? arg.index : null))).toEqual([
      "1",
      "2",
    ]);
    for (const [w1, w2] of [
      [0.2, 0.4],
      [0.9, 0.3],
      [1, 0.5],
    ]) {
      assert(w1 !== undefined && w2 !== undefined);
      const bindings = Object.fromEntries(
        source.terms.map((term) => [
          term.termId,
          term.glyph === "W_1" ? w1 : term.glyph === "W_2" ? w2 : 0,
        ]),
      );
      const joint = evaluateExpression(relation.left.at, bindings);
      close(joint, w1 * w2);
      // A logarithmic witness of the source's composition rule. It would not hold for W1+W2.
      close(Math.log(joint), Math.log(w1) + Math.log(w2));
    }
  });

  test("the gas-law count conversion has amount dimensions and retains the extensive thermal energy", () => {
    const source = display("eq-s5-d10");
    const built = compile(source).semantics;
    expect(
      built.operations.find((op) => op.path === "row1.right.args.1")?.dimensionExponents,
    ).toEqual(["0", "0", "0", "0", "0", "1"]);
    const tree = firstRelation(source);
    const base = {
      pressure: 1,
      volume: 1,
      molarGasConstant: 8.31446261815324,
      avogadroConstant: 6.02214076e23,
      independentPointCount: 3e20,
      temperature: 300,
    };
    const expected =
      (base.independentPointCount / base.avogadroConstant) *
      base.molarGasConstant *
      base.temperature;
    close(evaluateExpression(tree.right, values(source, base)), expected);
    close(
      evaluateExpression(tree.right, values(source, { ...base, independentPointCount: 6e20 })),
      2 * expected,
    );
  });

  test("the parsed Wien integrands independently give the count-weighted mean of three R T over N", () => {
    const source = display("eq-s6-d5");
    const relation = firstRelation(source);
    assert(relation.left.kind === "quotient");
    const numerator = relation.left.numerator;
    const denominator = relation.left.denominator;
    assert(numerator.kind === "integral" && denominator.kind === "integral");
    const integrate = (expression: Expression, temperature: number) => {
      const beta = 3;
      const n = 4000;
      const limit = 48;
      const h = limit / n;
      let total = 0;
      for (let i = 0; i <= n; i++) {
        // The complete integrands approach zero here; evaluating their un-cancelled 1/nu factor at zero is undefined.
        const value =
          i === 0
            ? 0
            : evaluateExpression(
                expression,
                values(source, {
                  wienConstantAlpha: 2,
                  wienConstantBeta: beta,
                  frequency: (i * h * temperature) / beta,
                  temperature,
                  avogadroConstant: 5,
                  molarGasConstant: 11,
                }),
              );
        total += value * (i === 0 || i === n ? 1 : i % 2 === 0 ? 2 : 4);
      }
      return (total * h * temperature) / beta / 3;
    };
    for (const temperature of [2, 7]) {
      const mean =
        integrate(numerator.expression, temperature) /
        integrate(denominator.expression, temperature);
      close(mean, (3 * 11 * temperature) / 5, 1e-8);
    }
    const built = compile(source).semantics;
    expect(
      built.operations.find((op) => op.path === "row1.left.numerator")?.dimensionExponents,
    ).toEqual(["-1", "1", "-2", "0", "0", "0"]);
    expect(
      built.operations.find((op) => op.path === "row1.left.denominator")?.dimensionExponents,
    ).toEqual(["-3", "0", "0", "0", "0", "0"]);
    expect(built.operations.find((op) => op.path === "row1.left")?.dimensionExponents).toEqual([
      "2",
      "1",
      "-2",
      "0",
      "0",
      "0",
    ]);
  });

  test("dimensionally plausible wrong signs, coefficients, probabilities and integration limits are refused", () => {
    const planck = display("eq-s2-d1");
    refuses(() => compile(replace(planck, "- 1", "+ 1")), "printed-source-operation");
    refuses(() => compile(replace(planck, "- 1", "- 2")), "printed-source-operation");
    refuses(() => compile(replace(planck, "^3", "^2")), "printed-source-operation");
    refuses(() => compile(replace(planck, "e^{", "e^{-")), "printed-source-operation");
    const composition = display("eq-s5-d4");
    refuses(() => compile(replace(composition, "\\cdot", "+")), "printed-source-operation");
    refuses(() => compile(replace(composition, ") + ", ") - ")), "printed-source-operation");
    const mean = display("eq-s6-d5");
    refuses(() => compile(replace(mean, "= 3", "= 2")), "printed-source-operation");
    for (const occurrence of [0, 1]) {
      refuses(() => compile(replace(mean, "e^{-", "e^{", occurrence)), "printed-source-operation");
      refuses(() => compile(replace(mean, "_0", "_1", occurrence)), "printed-source-operation");
      refuses(() => compile(replace(mean, "^3", "^2", occurrence)), "printed-source-operation");
    }
  });

  test("entropy function arguments and canonical physical dimensions are checked independently", () => {
    const source = display("eq-s5-d1");
    const wrongArgument = {
      ...source,
      terms: source.terms.map((term) =>
        term.glyph === "W_1" ? { ...term, quantityId: "temperature" } : term,
      ),
    };
    refuses(() => compile(wrongArgument), "printed-source-operation");
    const quantity = quantities.get("avogadroConstant");
    assert(quantity);
    const wrong = new Map(quantities);
    wrong.set(quantity.id, {
      ...quantity,
      dimension: [0, 0, 0, 0, 0, 0].map((num) => ({ num, den: 1 })),
    });
    const gas = display("eq-s5-d10");
    refuses(
      () => compilePrintedSourceSemantics(gas, compilePrintedDisplay(gas), wrong),
      "printed-source-dimension",
    );
  });

  test("the static reference teaches the premises and leads back to the argument without running a laboratory", () => {
    for (const id of IDS) {
      const source = display(id);
      const html = renderToStaticMarkup(
        <PrintedOperationReference reading={compile(source).semantics} spoken={source.spoken} />,
      );
      expect(html).toContain("What each operation does");
      expect(html).toContain('href="/foundations/');
      expect(html).toContain(LIGHT_QUANTA_STATISTICAL_GUIDES[id]?.next.href ?? "missing guide");
    }
    const mean = compile(display("eq-s6-d5")).semantics;
    expect(mean.premise).toContain("formal extension");
    expect(mean.premise).toContain("not the exact mean quantum energy of the full Planck spectrum");
    expect(compile(display("eq-s5-d4")).semantics.premise).toContain("correlated configurations");
  });
});
