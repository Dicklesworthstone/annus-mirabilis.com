/** Build-time source algebra, exact dimensions and operation markup for explicitly authored displays. */
import { renderToString } from "katex";
import equality from "../../../content/foundations/bridge-equals-sign-relationship.json";
import fractions from "../../../content/foundations/bridge-fractions-ratios.json";
import signs from "../../../content/foundations/bridge-negative-numbers-direction.json";
import diffusion from "../../../content/foundations/diffusion-equation.json";
import distributions from "../../../content/foundations/distributions.json";
import entropy from "../../../content/foundations/entropy-multiplicity.json";
import temperature from "../../../content/foundations/entropy-temperature.json";
import inference from "../../../content/foundations/error-and-inference.json";
import exponentials from "../../../content/foundations/exponentials.json";
import fields from "../../../content/foundations/fields-waves.json";
import frames from "../../../content/foundations/frames-events.json";
import functions from "../../../content/foundations/functions-graphs.json";
import gaussians from "../../../content/foundations/gaussian-distributions.json";
import integration from "../../../content/foundations/integration.json";
import logarithms from "../../../content/foundations/logarithms.json";
import rms from "../../../content/foundations/mean-variance-rms.json";
import partialDerivatives from "../../../content/foundations/partial-derivatives.json";
import independence from "../../../content/foundations/probability-independence.json";
import units from "../../../content/foundations/quantities-units.json";
import taylor from "../../../content/foundations/taylor-expansion.json";
import historicalUnits from "../../../content/foundations/unit-system-1905.json";
import viscosity from "../../../content/foundations/viscosity-stokes-drag.json";
import energy from "../../../content/foundations/work-energy.json";
import { checkDimensions } from "../../content/dimensions/check.ts";
import type { QuantityDescriptor } from "../../content/dimensions/unitSystems.ts";
import type { Quantity as RegisteredQuantity } from "../../content/schemas/argument.ts";
import { type Expression, nodeId, walk } from "../ast.ts";
import { wrapHtmlData } from "../latex/markers.ts";
import { renderLatex } from "../latex/render.ts";
import type { Quantity, QuantityRegistry } from "../quantities.ts";
import { dimensionText } from "../termFacts.ts";
import { withQuantityIds } from "../termQuantities.ts";
import { BROWNIAN_ARITHMETIC, BROWNIAN_OPERATION_GUIDES } from "./brownianOperations.ts";
import { type CheckedDisplay, type CompiledPrintedDisplay, FACE_KATEX } from "./displayTerms.ts";
import {
  LIGHT_QUANTA_BUDGET_ARITHMETIC,
  LIGHT_QUANTA_BUDGET_GUIDES,
} from "./lightQuantaBudgetOperations.ts";
import {
  LIGHT_QUANTA_ENTROPY_ARITHMETIC,
  LIGHT_QUANTA_ENTROPY_FUNCTIONS,
  LIGHT_QUANTA_ENTROPY_GUIDES,
} from "./lightQuantaEntropyOperations.ts";
import { LIGHT_QUANTA_ARITHMETIC, LIGHT_QUANTA_OPERATION_GUIDES } from "./lightQuantaOperations.ts";
import {
  LIGHT_QUANTA_RADIATION_ARITHMETIC,
  LIGHT_QUANTA_RADIATION_GUIDES,
} from "./lightQuantaRadiationOperations.ts";
import {
  MASS_ENERGY_ARITHMETIC,
  MASS_ENERGY_OPERATION_GUIDES,
  type OperationReading,
} from "./massEnergyOperations.ts";
import { RELATIVITY_ARITHMETIC, RELATIVITY_OPERATION_GUIDES } from "./relativityOperations.ts";
import { parseSourceExpression, type SourceExpression, sourceNodes } from "./sourceExpression.ts";

export type PrintedOperation = OperationReading &
  Readonly<{
    id: string;
    path: string;
    kind: Expression["kind"];
    primary: boolean;
    foundationTitle: string;
    /** Physical occurrences, not all occurrences of a similarly named quantity. */
    termIds: readonly string[];
    dimension: string;
    dimensionExponents: readonly string[];
  }>;

export type PrintedSourceSemantics = Readonly<{
  kind: "validated-source-binding";
  rows: readonly Expression[];
  continuationRows: readonly number[];
  roundTrip: Readonly<{
    status: "identical" | "typography-exception";
    canonicalLatex: string;
    reason: string;
  }>;
  dimensionStatus: "consistent";
  dimension: string;
  context: string;
  premise: string;
  next: Readonly<{ href: string; label: string }>;
  operations: readonly PrintedOperation[];
}>;

export type PrintedOperationReading = Pick<
  PrintedSourceSemantics,
  "context" | "premise" | "next" | "operations" | "dimension"
>;

type SemanticsCode =
  | "printed-source-binding"
  | "printed-source-dimension"
  | "printed-source-operation"
  | "printed-source-marks";

export class SourceSemanticsError extends Error {
  constructor(
    readonly code: SemanticsCode,
    readonly display: string,
    message: string,
  ) {
    super(display + ": " + message);
    this.name = "SourceSemanticsError";
  }
}

const exponent = ({ num, den }: { num: number | bigint; den: number | bigint }) =>
  String(den) === "1" ? String(num) : String(num) + "/" + String(den);

/** Preserve the canonical registry's exact rational dimensions and explicit unsupported status. */
export function sourceDimensionRegistry(
  quantities: ReadonlyMap<string, RegisteredQuantity>,
): Record<string, QuantityDescriptor> {
  return Object.fromEntries(
    [...quantities].map(([id, q]) => [
      id,
      {
        id,
        dimension: q.dimension?.map(exponent) ?? [],
        dimensionStatus: q.dimensionStatus,
        ...(q.gaussianDimension ? { gaussianDimension: q.gaussianDimension.map(exponent) } : {}),
        ...(q.emuDimension ? { emuDimension: q.emuDimension.map(exponent) } : {}),
        ...(q.dimensionlessKind ? { dimensionlessKind: q.dimensionlessKind } : {}),
      },
    ]),
  );
}

/** Canonical AST output is measured BEFORE retaining source typography as an exception. */
export function canonicalSourceLatex(display: CheckedDisplay, parsed: SourceExpression): string {
  const indices = new Map(
    parsed.rows.flatMap(({ tree }) =>
      walk(tree).flatMap((node) =>
        node.kind === "symbol" ? [[node.termId, node.index] as const] : [],
      ),
    ),
  );
  const components: Record<string, string> = {};
  const entries = new Map<string, Quantity>();
  for (const { termId, quantityId, glyph } of display.terms) {
    const index = indices.get(termId);
    if (index !== undefined) components[`${quantityId}#${index}`] = glyph;
    // An indexed reference keeps its checked glyph, while the unindexed state keeps its own.
    // A shared quantity id must not turn v/v0 into v0/v0 or duplicate a printed subscript.
    const quantity: Quantity = {
      id: quantityId,
      name: quantityId,
      glyph,
      dimension: [],
      unit: "",
      displayUnit: "",
      displayPower: 0,
      semanticKind: "source-binding",
      role: "input",
      definition: "Glyph projection only; dimensions come from the canonical quantity registry.",
    };
    if (!entries.has(quantityId) || index === undefined) entries.set(quantityId, quantity);
  }
  const registry: QuantityRegistry = Object.fromEntries(entries);
  return parsed.rows
    .map(({ tree }) =>
      renderLatex(tree, { registry, componentGlyphs: components, strictConcordance: false }),
    )
    .join(" \\\\ ");
}

export type SourceMark = Readonly<{
  start: number;
  end: number;
  id: string;
  kind: "term" | "op";
  braced?: boolean | undefined;
}>;

/**
 * Splice trusted markers around complete parsed constructs. Nested spans are permitted, crossing
 * spans are not. Source bytes between markers are copied exactly, never rewritten or renamed.
 */
export function markSourceOperations(latex: string, marks: readonly SourceMark[]): string {
  const ordered = [...marks].sort(
    (a, b) => a.start - b.start || b.end - a.end || a.id.localeCompare(b.id),
  );
  const stack: SourceMark[] = [];
  const ids = new Set<string>();
  for (const mark of ordered) {
    while (stack.length && mark.start >= stack.at(-1)!.end) stack.pop();
    if (
      !Number.isSafeInteger(mark.start) ||
      !Number.isSafeInteger(mark.end) ||
      mark.start < 0 ||
      mark.end <= mark.start ||
      mark.end > latex.length ||
      (stack.length > 0 && mark.end > stack.at(-1)!.end) ||
      !/^[a-zA-Z0-9_.-]+$/.test(mark.id) ||
      ids.has(mark.id)
    )
      throw new SourceSemanticsError(
        "printed-source-marks",
        mark.id,
        "Operation markers must have unique safe ids and non-crossing source spans.",
      );
    ids.add(mark.id);
    stack.push(mark);
  }
  function draw(start: number, end: number, list: readonly SourceMark[]): string {
    let out = "";
    let at = start;
    for (let i = 0; i < list.length; i++) {
      const mark = list[i]!;
      const nested: SourceMark[] = [];
      while (list[i + 1] && list[i + 1]!.start >= mark.start && list[i + 1]!.end <= mark.end)
        nested.push(list[++i]!);
      const wrapped = wrapHtmlData(mark.kind, mark.id, draw(mark.start, mark.end, nested));
      out += latex.slice(at, mark.start) + (mark.braced ? "{" + wrapped + "}" : wrapped);
      at = mark.end;
    }
    return out + latex.slice(at, end);
  }
  return draw(0, latex.length, ordered);
}

const VISUAL_OPEN = '<span class="katex-html" aria-hidden="true">';
const DISPLAY_CLOSE = "</span></span>";

function visual(html: string): { start: number; end: number } | undefined {
  const start = html.indexOf(VISUAL_OPEN);
  return start >= 0 && html.endsWith(DISPLAY_CLOSE)
    ? { start, end: html.length - DISPLAY_CLOSE.length }
    : undefined;
}

/** Check the actual KaTeX output before replacing only the original display's visual span. */
export function mergeSourceOperationRendering(
  original: CompiledPrintedDisplay,
  markedHtml: string,
  marks: readonly Pick<SourceMark, "id" | "kind">[],
): string {
  for (const mark of marks)
    if (!markedHtml.includes("data-" + mark.kind + '="' + mark.id + '"'))
      throw new SourceSemanticsError(
        "printed-source-marks",
        original.display,
        "The visual rendering dropped " + mark.id + ".",
      );
  const oldVisual = visual(original.html);
  const newVisual = visual(markedHtml);
  if (!oldVisual || !newVisual)
    throw new SourceSemanticsError(
      "printed-source-marks",
      original.display,
      "The operation rendering must retain the original display structure.",
    );
  return (
    original.html.slice(0, oldVisual.start) +
    markedHtml.slice(newVisual.start, newVisual.end) +
    original.html.slice(oldVisual.end)
  );
}

const quantitiesIn = (tree: Expression): readonly string[] =>
  [...new Set(walk(tree).flatMap((n) => (n.kind === "symbol" ? [n.quantityId] : [])))].sort();

const FOUNDATION_TITLES = new Map(
  [
    fractions,
    signs,
    fields,
    functions,
    frames,
    taylor,
    energy,
    equality,
    entropy,
    temperature,
    logarithms,
    independence,
    historicalUnits,
    viscosity,
    rms,
    inference,
    diffusion,
    distributions,
    exponentials,
    gaussians,
    integration,
    partialDerivatives,
    units,
  ].map(({ id, title }) => [id, title]),
);

/**
 * The original printed-term compiler still verifies its exact MathML structure. Operation
 * wrappers group complete parsed constructs in the visual rendering only; the served MathML
 * and its TeX annotation are copied unchanged from that already checked original render.
 */
export function compilePrintedSourceSemantics(
  display: CheckedDisplay,
  original: CompiledPrintedDisplay,
  quantities: ReadonlyMap<string, RegisteredQuantity>,
): Readonly<{ html: string; semantics: PrintedSourceSemantics }> | undefined {
  const lightQuanta =
    display.paper === "light-quanta" ? LIGHT_QUANTA_OPERATION_GUIDES[display.display] : undefined;
  const budget =
    display.paper === "light-quanta" ? LIGHT_QUANTA_BUDGET_GUIDES[display.display] : undefined;
  const radiation =
    display.paper === "light-quanta" ? LIGHT_QUANTA_RADIATION_GUIDES[display.display] : undefined;
  const spectralEntropy =
    display.paper === "light-quanta" ? LIGHT_QUANTA_ENTROPY_GUIDES[display.display] : undefined;
  const brownian =
    display.paper === "brownian-motion" ? BROWNIAN_OPERATION_GUIDES[display.display] : undefined;
  const relativity =
    display.paper === "special-relativity"
      ? RELATIVITY_OPERATION_GUIDES[display.display]
      : undefined;
  if (
    display.paper !== "mass-energy" &&
    !lightQuanta &&
    !budget &&
    !radiation &&
    !spectralEntropy &&
    !brownian &&
    !relativity
  )
    return undefined;
  const guide =
    relativity ??
    brownian ??
    budget ??
    radiation ??
    spectralEntropy ??
    lightQuanta ??
    MASS_ENERGY_OPERATION_GUIDES[display.display];
  if (!guide)
    throw new SourceSemanticsError(
      "printed-source-operation",
      display.display,
      "This mass-energy display has no authored operation guide.",
    );
  const indices =
    relativity?.symbolIndices ??
    brownian?.symbolIndices ??
    spectralEntropy?.symbolIndices ??
    lightQuanta?.symbolIndices ??
    {};
  const calculusGuide = brownian ?? spectralEntropy;
  const parsed = parseSourceExpression(
    display,
    indices,
    relativity?.allowChainedRelations ??
      brownian?.allowChainedRelations ??
      radiation?.allowChainedRelations ??
      spectralEntropy?.allowChainedRelations,
    {
      allowAlignedColumns: relativity?.allowAlignedColumns ?? false,
      allowExpressionList: relativity?.allowExpressionList ?? false,
      allowTerminalStrictBound: relativity?.allowTerminalStrictBound ?? false,
      ...(relativity?.functionQuantities
        ? { functionQuantities: relativity.functionQuantities }
        : {}),
      ...(calculusGuide?.functionArities ? { functionArities: calculusGuide.functionArities } : {}),
      allowCalculus: calculusGuide?.allowCalculus ?? false,
      allowTrajectoryDerivatives: relativity?.allowTrajectoryDerivatives ?? false,
      allowExponentials: calculusGuide?.allowExponentials ?? false,
    },
  );
  const expectedOperator =
    relativity?.standaloneExpression || relativity?.allowExpressionList || brownian?.relationOperator === null
      ? null
      : budget
        ? budget.relationOperator
        : "=";
  if (
    (relativity?.allowTerminalStrictBound && parsed.rows.length !== 2) ||
    parsed.rows.some(({ tree }, index) => {
      const operator = relativity?.allowTerminalStrictBound && index === 1 ? "<" : expectedOperator;
      return tree.kind === "relation" ? tree.operator !== operator : operator !== null;
    })
  )
    throw new SourceSemanticsError(
      "printed-source-operation",
      display.display,
      relativity?.allowTerminalStrictBound
        ? "The source must retain the equality followed by its strict upper bound."
        : "The source must retain the authored " +
          (expectedOperator === null ? "standalone expression." : expectedOperator + " relation."),
    );
  const nodes = sourceNodes(parsed);
  const printedTerms = nodes.flatMap(({ node }) =>
    node.tree.kind === "symbol" ? [node.tree] : [],
  );
  if (
    printedTerms.length !== display.terms.length ||
    new Set(printedTerms.map((term) => term.termId)).size !== printedTerms.length ||
    display.terms.some(
      (term) =>
        !printedTerms.some(
          (parsedTerm) =>
            parsedTerm.termId === term.termId &&
            parsedTerm.quantityId === term.quantityId &&
            parsedTerm.index === indices[term.glyph],
        ),
    ) ||
    Object.entries(indices).some(
      ([glyph, index]) =>
        !/^[a-z0-9]{1,2}$/.test(index) || !display.terms.some((term) => term.glyph === glyph),
    )
  )
    throw new SourceSemanticsError(
      "printed-source-binding",
      display.display,
      "The semantic tree must bind every printed term exactly once to its checked quantity.",
    );
  for (const [path, reading] of Object.entries(guide.primary)) {
    const node = nodes.find((n) => n.path === path)?.node;
    const operands = node ? walk(node.tree) : [];
    const symbolIndex = relativity?.primary[path]?.symbolIndex;
    const exponent = radiation?.primary[path]?.exponent ?? spectralEntropy?.primary[path]?.exponent;
    const calculus = brownian?.primary[path] ?? spectralEntropy?.primary[path];
    const functionName =
      relativity?.primary[path]?.functionName ?? spectralEntropy?.primary[path]?.functionName;
    const argumentsOfSymbol =
      node?.tree.kind === "symbol" ? (node.tree.args ?? (node.tree.at ? [node.tree.at] : [])) : [];
    if (
      !node ||
      node.tree.kind !== reading.kind ||
      (functionName !== undefined &&
        (node.tree.kind !== "function" || node.tree.name !== functionName)) ||
      (symbolIndex !== undefined &&
        (node.tree.kind !== "symbol" || node.tree.index !== symbolIndex)) ||
      (exponent !== undefined &&
        (node.tree.kind !== "power" ||
          node.tree.exponent.num !== exponent ||
          node.tree.exponent.den !== 1)) ||
      (calculus?.derivativeOrder !== undefined &&
        (node.tree.kind !== "derivative" ||
          !node.tree.partial ||
          node.tree.order !== calculus.derivativeOrder)) ||
      (calculus?.variableQuantity !== undefined &&
        ((node.tree.kind !== "derivative" && node.tree.kind !== "integral") ||
          node.tree.variable.kind !== "symbol" ||
          node.tree.variable.quantityId !== calculus.variableQuantity)) ||
      (calculus?.integralBounds === "all-real" &&
        (node.tree.kind !== "integral" ||
          node.tree.lower?.kind !== "negate" ||
          node.tree.lower.argument.kind !== "constant" ||
          node.tree.lower.argument.name !== "infinity" ||
          node.tree.upper?.kind !== "constant" ||
          node.tree.upper.name !== "infinity")) ||
      (calculus?.integralBounds === "nonnegative" &&
        (node.tree.kind !== "integral" ||
          node.tree.lower?.kind !== "number" ||
          node.tree.lower.value !== "0" ||
          node.tree.upper?.kind !== "constant" ||
          node.tree.upper.name !== "infinity")) ||
      (calculus?.functionArguments !== undefined &&
        (argumentsOfSymbol.length !== calculus.functionArguments.length ||
          argumentsOfSymbol.some((arg, i) => {
            const expected = calculus.functionArguments?.[i];
            const value =
              typeof expected !== "string" && arg.kind === "negate" ? arg.argument : arg;
            return (
              value.kind !== "symbol" ||
              value.at !== undefined ||
              value.args !== undefined ||
              value.quantityId !==
                (typeof expected === "string" ? expected : expected?.quantityId) ||
              (typeof expected !== "string" && arg.kind !== "negate")
            );
          }))) ||
      quantitiesIn(node.tree).join("\u0000") !== [...reading.quantities].sort().join("\u0000") ||
      (reading.literalNumbers !== undefined &&
        operands
          .flatMap((item) => (item.kind === "number" ? [item.value] : []))
          .sort()
          .join("\u0000") !== [...reading.literalNumbers].sort().join("\u0000")) ||
      (reading.constantNames !== undefined &&
        operands
          .flatMap((item) => (item.kind === "constant" ? [item.name] : []))
          .sort()
          .join("\u0000") !== [...reading.constantNames].sort().join("\u0000"))
    )
      throw new SourceSemanticsError(
        "printed-source-operation",
        display.display,
        "The authored operation no longer matches the source at " + path + ".",
      );
  }
  const registry = sourceDimensionRegistry(quantities);
  function dimensions(tree: Expression): { dimension: string; dimensionExponents: string[] } {
    const result = checkDimensions(tree, registry, {
      context: budget?.unitSystem ?? "gaussian-cgs",
    });
    if (result.status !== "consistent")
      throw new SourceSemanticsError(
        "printed-source-dimension",
        display.display,
        result.status + ": " + result.reason,
      );
    const dimensionExponents = result.dimension.map(exponent);
    return { dimension: dimensionText(dimensionExponents), dimensionExponents };
  }
  const rowDimensions = parsed.rows.map(({ tree }) => dimensions(tree));
  const expectedDimension = (brownian ?? budget ?? radiation ?? spectralEntropy ?? lightQuanta)
    ?.expectedDimension ?? ["2", "1", "-2", "0", "0", "0"];
  const expectedRows =
    relativity?.expectedRowDimensions ?? parsed.rows.map(() => expectedDimension);
  if (
    expectedRows.length !== rowDimensions.length ||
    rowDimensions.some(
      (d, index) => d.dimensionExponents.join(",") !== expectedRows[index]?.join(","),
    )
  )
    throw new SourceSemanticsError(
      "printed-source-dimension",
      display.display,
      "The authored display expects " +
        (relativity
          ? expectedRows
              .map((dimension, index) => `row ${index + 1}: ${dimensionText(dimension)}`)
              .join("; ")
          : lightQuanta || budget || radiation || spectralEntropy || brownian
            ? dimensionText(expectedDimension)
            : "energy") +
        " in the corresponding complete expression or relation sides.",
    );
  const operationMarks: SourceMark[] = [];
  const operations: PrintedOperation[] = nodes.flatMap(({ path, node }) => {
    if (!node.marker) return [];
    const id = node.operationId ?? nodeId(node.tree);
    const authored = guide.primary[path];
    const arithmetic = relativity
      ? RELATIVITY_ARITHMETIC
      : brownian
        ? BROWNIAN_ARITHMETIC
        : budget
          ? LIGHT_QUANTA_BUDGET_ARITHMETIC
          : radiation
            ? LIGHT_QUANTA_RADIATION_ARITHMETIC
            : spectralEntropy
              ? LIGHT_QUANTA_ENTROPY_ARITHMETIC
              : lightQuanta
                ? LIGHT_QUANTA_ARITHMETIC
                : MASS_ENERGY_ARITHMETIC;
    const functionReading =
      node.tree.kind === "function" && (relativity || brownian || spectralEntropy)
        ? spectralEntropy
          ? node.tree.name === "exp" || node.tree.name === "ln"
            ? LIGHT_QUANTA_ENTROPY_FUNCTIONS[node.tree.name]
            : undefined
          : (relativity ?? brownian)?.functions?.[node.tree.name]
        : undefined;
    const reading = authored ?? functionReading ?? arithmetic[node.tree.kind];
    const foundationTitle = reading ? FOUNDATION_TITLES.get(reading.foundation) : undefined;
    if (
      !id ||
      !reading ||
      !foundationTitle ||
      (node.tree.kind === "power" &&
        (node.tree.exponent.num !==
          (radiation || spectralEntropy
            ? (radiation ?? spectralEntropy)?.primary[path]?.exponent
            : 2) ||
          node.tree.exponent.den !== 1)) ||
      (node.tree.kind === "function" &&
        (relativity || brownian || spectralEntropy
          ? !functionReading
          : node.tree.name !==
            (lightQuanta ? "ln" : budget || radiation || brownian ? undefined : "cos")))
    )
      throw new SourceSemanticsError(
        "printed-source-operation",
        display.display,
        "No authored reading for the operation at " + path + ".",
      );
    operationMarks.push({ ...node.marker, id, kind: "op" });
    return [
      {
        id,
        path,
        kind: node.tree.kind,
        primary: authored !== undefined,
        foundationTitle,
        title: reading.title,
        does: reading.does,
        why: reading.why,
        foundation: reading.foundation,
        termIds: display.terms
          .filter((term) => term.start >= node.start && term.end <= node.end)
          .map((term) => term.termId),
        ...dimensions(node.tree),
      },
    ];
  });
  const marks: SourceMark[] = [
    ...operationMarks,
    ...display.terms.map(({ start, end, termId: id, braced }) => ({
      start,
      end,
      id,
      kind: "term" as const,
      braced,
    })),
  ];
  const allowed = new Map(marks.map((mark) => [mark.id, "data-" + mark.kind]));
  const markedHtml = renderToString(markSourceOperations(display.latex, marks), {
    ...FACE_KATEX,
    throwOnError: true,
    strict: (code: string) => (code === "htmlExtension" ? "ignore" : "warn"),
    trust: (context) => {
      if (context.command !== "\\htmlData") return false;
      const entries = Object.entries(context.attributes as Record<string, string>);
      const [only] = entries;
      return entries.length === 1 && only !== undefined && allowed.get(only[1]) === only[0];
    },
  });
  const html = withQuantityIds(
    mergeSourceOperationRendering(original, markedHtml, marks),
    original.terms,
  );
  const canonicalLatex = canonicalSourceLatex(display, parsed);
  return {
    html,
    semantics: {
      kind: "validated-source-binding",
      rows: parsed.rows.map(({ tree }) => tree),
      continuationRows: parsed.continuationRows,
      roundTrip: {
        status: canonicalLatex === display.latex ? "identical" : "typography-exception",
        canonicalLatex,
        reason:
          canonicalLatex === display.latex
            ? "The canonical AST renderer reproduces the printed display byte for byte."
            : "The AST renderer normalizes spacing, delimiters, powers, function spelling, relation spelling, punctuation and aligned rows. The original source typography is retained with validated term and operation spans.",
      },
      dimensionStatus: "consistent",
      dimension: rowDimensions.every((row) => row.dimension === rowDimensions[0]!.dimension)
        ? rowDimensions[0]!.dimension
        : rowDimensions.map((row, index) => `row ${index + 1}: ${row.dimension}`).join("; "),
      context: guide.context,
      premise: guide.premise,
      next: guide.next,
      operations,
    },
  };
}
