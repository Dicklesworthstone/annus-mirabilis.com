import { describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import {
  clearAnnouncement,
  getLastAnnouncement,
  setLiveRegionElement,
} from "../../a11y/announce.ts";
import { checkDimensions } from "../../content/dimensions/check.ts";
import { getQuantityRegistry } from "../../content/quantities/registry.ts";
import { PrintedDisplayTerms } from "../../reader/faces/PrintedDisplayTerms.tsx";
import { PrintedOperationReference } from "../../reader/faces/PrintedOperationReference.tsx";
import { installDom, uninstallDom } from "../../testing/reactDom.ts";
import type { Expression } from "../ast.ts";
import { evaluateExpression } from "../derivations/spotCheck.ts";
import { type CheckedDisplay, compilePrintedDisplay } from "./displayTerms.ts";
import { checkPaperDisplays, printedDisplays } from "./paperDisplays.ts";
import { RELATIVITY_MIRROR_GUIDES } from "./relativityMirrorOperations.ts";
import { parseSourceExpression, sourceNodes } from "./sourceExpression.ts";
import { compilePrintedSourceSemantics, sourceDimensionRegistry } from "./sourceSemantics.ts";

const ROOT = process.cwd();
const checked = await checkPaperDisplays(ROOT, "special-relativity");
assert(checked && checked.problems.length === 0, "The actual source records must check cleanly.");
const quantities = getQuantityRegistry().quantities;
const IDS = Array.from({ length: 9 }, (_, index) => "eq-s8-d" + (index + 6));
const selected = checked.displays.filter((value) => IDS.includes(value.display));
const mathml = (html: string) => html.slice(0, html.indexOf('<span class="katex-html"'));

function display(id: string): CheckedDisplay {
  const value = selected.find((entry) => entry.display === id);
  assert(value, "The real source contains " + id);
  return value;
}

function parse(value: CheckedDisplay) {
  const guide = RELATIVITY_MIRROR_GUIDES[value.display];
  assert(guide);
  return parseSourceExpression(value, guide.symbolIndices, guide.allowChainedRelations);
}

function compile(value: CheckedDisplay) {
  const result = compilePrintedSourceSemantics(value, compilePrintedDisplay(value), quantities);
  assert(result, "The moving-mirror source must have authored operation readings.");
  return result;
}

function evaluate(id: string, path: string, values: Readonly<Record<string, number>>): number {
  const value = display(id);
  const node = sourceNodes(parse(value)).find((entry) => entry.path === path)?.node;
  assert(node, "The source contains " + path);
  const bindings = Object.fromEntries(
    value.terms.flatMap((term): [string, number][] => {
      const assigned = values[term.glyph];
      return assigned === undefined ? [] : [[term.termId, assigned]];
    }),
  );
  const result = evaluateExpression(node.tree, bindings);
  assert(Number.isFinite(result), "A numeric source check must have a finite result.");
  return result;
}

function dimension(tree: Expression) {
  const result = checkDimensions(tree, sourceDimensionRegistry(quantities), {
    context: "gaussian-cgs",
  });
  assert(result.status === "consistent");
  return result.dimension.map(({ num, den }) =>
    String(den) === "1" ? String(num) : String(num) + "/" + String(den),
  );
}

function close(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThan(1e-11 * Math.max(1, Math.abs(expected)));
}

function refuses(action: () => unknown, code: string): void {
  let caught: unknown;
  try {
    action();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(Error);
  expect(caught).toMatchObject({ code });
}

/** Preserve checked term spans so a planted arithmetic error reaches the semantic guard. */
function replace(value: CheckedDisplay, from: string, to: string): CheckedDisplay {
  const at = value.latex.indexOf(from);
  assert(at >= 0, "The planted mutation must change actual source.");
  const end = at + from.length;
  assert(value.terms.every((term) => term.end <= at || term.start >= end));
  const delta = to.length - from.length;
  return {
    ...value,
    latex: value.latex.slice(0, at) + to + value.latex.slice(end),
    terms: value.terms.map((term) =>
      term.start >= end ? { ...term, start: term.start + delta, end: term.end + delta } : term,
    ),
  };
}

/** Independent photon four-momentum boosts, with a rest-frame momentum reversal between them. */
function reflectPhoton(speedRatio: number, angle: number) {
  const gamma = 1 / Math.sqrt(1 - speedRatio * speedRatio);
  const incomingX = Math.cos(angle);
  const mirrorEnergy = gamma * (1 - speedRatio * incomingX);
  const mirrorX = gamma * (incomingX - speedRatio);
  const reflectedMirrorX = -mirrorX;
  const returnedEnergy = gamma * (mirrorEnergy + speedRatio * reflectedMirrorX);
  const returnedX = gamma * (reflectedMirrorX + speedRatio * mirrorEnergy);
  return {
    incidentFactor: mirrorEnergy,
    incidentCosine: mirrorX / mirrorEnergy,
    reflectedCosine: reflectedMirrorX / mirrorEnergy,
    returnedFactor: returnedEnergy,
    returnedCosine: returnedX / returnedEnergy,
    pressurePerDensity: (incomingX - speedRatio) * (incomingX - returnedX),
  };
}

describe("the printed moving-mirror operation argument", () => {
  test("all nine displays retain source bytes, MathML, distinct physical terms and operation spans", () => {
    expect(Object.keys(RELATIVITY_MIRROR_GUIDES).sort()).toEqual([...IDS].sort());
    expect([...new Set(selected.map((value) => value.display))].sort()).toEqual([...IDS].sort());
    let operationCount = 0;
    let termCount = 0;
    for (const value of selected) {
      const before = JSON.stringify(value);
      const original = compilePrintedDisplay(value);
      const built = compile(value);
      const nodes = sourceNodes(parse(value));
      const symbols = nodes.filter(({ node }) => node.tree.kind === "symbol");
      expect(
        symbols
          .map(({ node }) => {
            assert(node.tree.kind === "symbol");
            return [node.tree.termId, node.tree.quantityId];
          })
          .sort(),
      ).toEqual(value.terms.map((term) => [term.termId, term.quantityId]).sort());
      for (const { path, node } of symbols) {
        assert(node.tree.kind === "symbol");
        expect(RELATIVITY_MIRROR_GUIDES[value.display]?.primary[path]).toMatchObject({
          kind: "symbol",
          quantities: [node.tree.quantityId],
        });
      }
      expect(JSON.stringify(value)).toBe(before);
      expect(mathml(built.html)).toBe(mathml(original.html));
      const operations = built.semantics.operations;
      expect(operations.length).toBeGreaterThan(0);
      expect(operations.length).toBe(nodes.filter(({ node }) => node.marker).length);
      expect(new Set(operations.map((operation) => operation.id)).size).toBe(operations.length);
      for (const operation of operations)
        expect(built.html).toContain('data-op="' + operation.id + '"');
      for (const term of value.terms)
        expect(built.html).toContain('data-term="' + term.termId + '"');
      expect(built.semantics.roundTrip.canonicalLatex.length).toBeGreaterThan(0);
      if (built.semantics.roundTrip.status !== "identical")
        expect(built.semantics.roundTrip.reason).toContain("original source typography");
      operationCount += operations.length;
      termCount += symbols.length;
    }
    console.info(
      JSON.stringify({
        event: "printed-mirror-source-coverage",
        displays: selected.length,
        operations: operationCount,
        physicalTerms: termCount,
      }),
    );
  });

  test("the three return chains reuse the source's left side without duplicating its printed terms", () => {
    for (const id of ["eq-s8-d10", "eq-s8-d11", "eq-s8-d12"]) {
      const value = display(id);
      refuses(() => parseSourceExpression(value), "printed-expression-unsupported");
      const parsed = parse(value);
      expect(parsed.continuationRows).toEqual([1]);
      const [first, second] = parsed.rows;
      assert(first?.tree.kind === "relation" && second?.tree.kind === "relation");
      expect(second.tree.left).toBe(first.tree.left);
      expect(second.parts.map((part) => part.name)).toEqual(["right"]);
      expect(sourceNodes(parsed).some(({ path }) => path.startsWith("row2.left"))).toBe(false);
    }
  });

  test("amplitude, frequency, direction and pressure retain their different Gaussian dimensions", () => {
    const amplitude = ["-1/2", "1/2", "-1", "0", "0", "0"];
    const frequency = ["0", "0", "-1", "0", "0", "0"];
    const angle = ["0", "0", "0", "0", "0", "0"];
    const pressure = ["-1", "1", "-2", "0", "0", "0"];
    const expected = [
      [amplitude],
      [angle],
      [frequency],
      [amplitude, angle, frequency],
      [amplitude, amplitude],
      [angle, angle],
      [frequency, frequency],
      [pressure],
      [pressure],
    ];
    for (const [index, id] of IDS.entries())
      expect(parse(display(id)).rows.map(({ tree }) => dimension(tree))).toEqual(expected[index]);
    const amplitudeQuantity = quantities.get("lightAmplitudeStationary");
    assert(amplitudeQuantity?.gaussianDimension);
    const { gaussianDimension: omitted, ...withoutGaussian } = amplitudeQuantity;
    assert(omitted);
    const value = display("eq-s8-d13");
    refuses(
      () =>
        compilePrintedSourceSemantics(
          value,
          compilePrintedDisplay(value),
          new Map(quantities).set(amplitudeQuantity.id, withoutGaussian),
        ),
      "printed-source-dimension",
    );
  });

  test("the actual source transformations agree with independent photon boosts at signed speeds and oblique angles", () => {
    for (const speedRatio of [-0.6, -0.2, 0, 0.3, 0.6]) {
      for (const angle of [0, Math.PI / 6, Math.PI / 3]) {
        if (Math.cos(angle) <= speedRatio) continue;
        const photon = reflectPhoton(speedRatio, angle);
        const values = { V: 10, v: speedRatio * 10, A: 2, "\\nu": 5, "\\varphi": angle };
        close(evaluate("eq-s8-d6", "row1.right", values), 2 * photon.incidentFactor);
        close(evaluate("eq-s8-d7", "row1.right", values), photon.incidentCosine);
        close(evaluate("eq-s8-d8", "row1.right", values), 5 * photon.incidentFactor);
        const inMirror = {
          ...values,
          "A'": 2 * photon.incidentFactor,
          "\\nu'": 5 * photon.incidentFactor,
          "\\varphi'": Math.acos(photon.incidentCosine),
        };
        close(evaluate("eq-s8-d9", "row1.right", inMirror), inMirror["A'"]);
        close(evaluate("eq-s8-d9", "row2.right", inMirror), photon.reflectedCosine);
        close(evaluate("eq-s8-d9", "row3.right", inMirror), inMirror["\\nu'"]);
        const afterReflection = {
          ...values,
          "A''": inMirror["A'"],
          "\\nu''": inMirror["\\nu'"],
          "\\varphi''": Math.acos(photon.reflectedCosine),
        };
        close(evaluate("eq-s8-d10", "row1.right", afterReflection), 2 * photon.returnedFactor);
        close(evaluate("eq-s8-d10", "row2.right", values), 2 * photon.returnedFactor);
        close(evaluate("eq-s8-d11", "row1.right", afterReflection), photon.returnedCosine);
        close(evaluate("eq-s8-d11", "row2.right", values), photon.returnedCosine);
        close(evaluate("eq-s8-d12", "row1.right", afterReflection), 5 * photon.returnedFactor);
      }
    }
  });

  test("oblique reflected light can still travel in positive x while separating from the mirror", () => {
    const values = { V: 1, v: 0.3, "\\varphi": Math.PI / 3 };
    const cosine = evaluate("eq-s8-d11", "row2.right", values);
    expect(cosine).toBeGreaterThan(0);
    expect(cosine).toBeLessThan(values.v);
    expect(Math.abs(cosine + Math.cos(values["\\varphi"]))).toBeGreaterThan(0.5);
  });

  test("the recorded frequency misprint stays printed and cannot be mistaken for a corrected equality", async () => {
    const value = display("eq-s8-d12");
    expect(value.latex).toContain("{\\left( 1 - \\frac{v}{V} \\right)^2}");
    const values = { V: 1, v: 0.6, "\\varphi": 0, "\\varphi''": Math.PI, "\\nu": 5, "\\nu''": 2.5 };
    close(evaluate(value.display, "row1.right", values), 1.25);
    close(evaluate(value.display, "row2.right", values), 5);
    const built = compile(value);
    expect(built.semantics.premise).toContain("misprint");
    expect(built.semantics.premise).toContain("1 - (v/V)^2");
    const lastEquality = built.semantics.operations.find((operation) => operation.path === "row2");
    const denominator = built.semantics.operations.find(
      (operation) => operation.path === "row2.right.args.1.denominator",
    );
    assert(lastEquality && denominator);
    expect(lastEquality.why).toContain("matching dimensions do not make the last equality true");
    expect(denominator.why).toContain("same dimensions but different values");
    const receipt = await readFile(ROOT + "/docs/provenance/ap-17-891.md", "utf8");
    expect(receipt).toContain("id: err-typo-p915-1");
    expect(receipt).toContain("eq-s8-d12");
  });

  test("pressure agrees with boundary interception and photon momentum transfer, including the stationary limit", () => {
    const amplitude = Math.sqrt(8 * Math.PI);
    for (const speedRatio of [-0.6, 0, 0.3, 0.6]) {
      for (const angle of [0, Math.PI / 6, Math.PI / 3]) {
        if (Math.cos(angle) <= speedRatio) continue;
        const photon = reflectPhoton(speedRatio, angle);
        const pressure = evaluate("eq-s8-d13", "row1.right", {
          A: amplitude,
          V: 1,
          v: speedRatio,
          "\\varphi": angle,
        });
        close(pressure, photon.pressurePerDensity);
        const incidentPower = Math.cos(angle) - speedRatio;
        close(incidentPower * (1 - photon.returnedFactor), pressure * speedRatio);
        if (speedRatio === 0)
          close(pressure, evaluate("eq-s8-d14", "row1.right", { A: amplitude, "\\varphi": angle }));
      }
    }
    close(evaluate("eq-s8-d13", "row1.right", { A: amplitude, V: 1, v: 0.6, "\\varphi": 0 }), 0.5);
    close(evaluate("eq-s8-d13", "row1.right", { A: amplitude, V: 1, v: -0.6, "\\varphi": 0 }), 8);
    const oblique = { A: amplitude, "\\varphi": Math.PI / 3 };
    close(evaluate("eq-s8-d14", "row1.right", oblique), 0.5);
    expect(
      Math.abs(
        evaluate("eq-s8-d14", "row1.right", oblique) - 2 * Math.cos(oblique["\\varphi"] ** 2),
      ),
    ).toBeGreaterThan(0.1);
    expect(compile(display("eq-s8-d13")).semantics.premise).toContain("cos(phi) > v/V");
    expect(compile(display("eq-s8-d14")).semantics.premise).toContain(
      "not an approximation retaining the linear correction",
    );
  });

  test("same-unit primed stages and speed numerator/denominator cannot be silently exchanged", () => {
    for (const [id, first, second] of [
      ["eq-s8-d6", "lightAmplitudeMoving", "lightAmplitudeStationary"],
      ["eq-s8-d8", "waveFrequencyMoving", "waveFrequencyStationary"],
      ["eq-s8-d9", "propagationAngleReflectedMoving", "propagationAngleMoving"],
      ["eq-s8-d10", "lightAmplitudeReflectedStationary", "lightAmplitudeReflectedMoving"],
      ["eq-s8-d11", "propagationAngleReflectedStationary", "propagationAngleReflectedMoving"],
      ["eq-s8-d12", "waveFrequencyReflectedStationary", "waveFrequencyReflectedMoving"],
      ["eq-s8-d13", "frameSpeed", "speedOfLight"],
    ] as const) {
      const original = display(id);
      assert(original.terms.some((term) => term.quantityId === first));
      assert(original.terms.some((term) => term.quantityId === second));
      const changed = {
        ...original,
        terms: original.terms.map((term) => ({
          ...term,
          quantityId:
            term.quantityId === first
              ? second
              : term.quantityId === second
                ? first
                : term.quantityId,
        })),
      };
      expect(parse(changed).rows.map(({ tree }) => dimension(tree))).toEqual(
        parse(original).rows.map(({ tree }) => dimension(tree)),
      );
      refuses(() => compile(changed), "printed-source-operation");
    }
  });

  test("boost signs, reflection reversal, doubled terms, Gaussian units and cosine cannot change unnoticed", () => {
    for (const [id, from, to] of [
      ["eq-s8-d6", " - ", " + "],
      ["eq-s8-d9", "= - ", "= "],
      ["eq-s8-d10", " + ", " - "],
      ["eq-s8-d10", "2 \\frac", "1 \\frac"],
      ["eq-s8-d11", "= - ", "= "],
      ["eq-s8-d12", " + ", " - "],
      ["eq-s8-d13", "8\\pi", "4\\pi"],
      ["eq-s8-d14", "\\cos", "\\sin"],
    ] as const) {
      const changed = replace(display(id), from, to);
      expect(() => compilePrintedDisplay(changed)).not.toThrow();
      refuses(() => compile(changed), "printed-source-operation");
    }
  });
});

describe("readers can inspect the source reflection and pressure operations", () => {
  test("every mirror equation has a permanent no-JavaScript explanation with foundation and next-step links", async () => {
    const result = await printedDisplays(ROOT, ["special-relativity"], []);
    expect(result.problems).toEqual([]);
    const mirrors = result.displays.filter((value) => IDS.includes(value.display));
    expect([...new Set(mirrors.map((value) => value.display))].sort()).toEqual([...IDS].sort());
    for (const value of mirrors) {
      assert(value.semantics);
      const html = renderToStaticMarkup(
        <PrintedDisplayTerms display={value} inline={false}>
          <span>Source equation</span>
        </PrintedDisplayTerms>,
      );
      expect(html).toContain(
        'href="/equations/special-relativity/' + value.display + '/#operations"',
      );
      expect(html).not.toContain("<select");
      const reference = renderToStaticMarkup(
        <PrintedOperationReference reading={value.semantics} spoken={value.spoken} />,
      );
      expect(reference).toContain("Why this is allowed.");
      for (const operation of value.semantics.operations) {
        expect(reference).toContain('id="operation-' + operation.id + '"');
        expect(reference).toContain('href="/foundations/' + operation.foundation + '/"');
      }
      expect(reference).toContain(value.semantics.next.href);
      if (value.display === "eq-s8-d12") expect(reference).toContain("misprint");
    }
  });

  test("the explorer selects the historical denominator and squared cosine with their exact physical terms", async () => {
    const result = await printedDisplays(ROOT, ["special-relativity"], []);
    await installDom();
    setLiveRegionElement(null);
    clearAnnouncement();
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      for (const [id, path, owners] of [
        ["eq-s8-d12", "row2.right.args.1.denominator", ["frameSpeed", "speedOfLight"]],
        ["eq-s8-d14", "row1.right.args.2", ["propagationAngleStationary"]],
      ] as const) {
        const value = result.displays.find((item) => item.display === id);
        assert(value?.semantics);
        const operation = value.semantics.operations.find((item) => item.path === path);
        assert(operation);
        await act(async () =>
          root.render(
            <PrintedDisplayTerms key={id} display={value} inline={false}>
              {/* biome-ignore lint/security/noDangerouslySetInnerHtml: trusted checked source compiler output is the subject of this reader test. */}
              <span dangerouslySetInnerHTML={{ __html: value.html }} />
            </PrintedDisplayTerms>,
          ),
        );
        const toggle = container.querySelector<HTMLAnchorElement>(".printed-operation-toggle");
        assert(toggle);
        await act(async () => {
          toggle.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        });
        const select = container.querySelector<HTMLSelectElement>(
          ".printed-operation-choice select",
        );
        assert(select);
        await act(async () => {
          select.value = operation.id;
          select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        expect(
          container.querySelector("[data-operation-note]")?.getAttribute("data-operation-note"),
        ).toBe(operation.id);
        expect(getLastAnnouncement()).toContain(operation.does);
        const termIds = [...container.querySelectorAll("[data-term][data-operation-selected]")].map(
          (element) => element.getAttribute("data-term"),
        );
        expect(termIds.sort()).toEqual([...operation.termIds].sort());
        expect(
          value.terms
            .filter((term) => termIds.includes(term.termId))
            .map((term) => term.quantityId)
            .sort(),
        ).toEqual([...owners].sort());
        if (id === "eq-s8-d12")
          expect(container.textContent).toContain("same dimensions but different values");
        else expect(container.textContent).toContain("not cos(phi squared)");
      }
    } finally {
      await act(async () => root.unmount());
      clearAnnouncement();
      setLiveRegionElement(null);
      await uninstallDom();
    }
  });
});
