import { fullExplanation } from "../../equations/printed/fullExplanations.ts";
import { printedDisplayById } from "../../equations/printed/printedDisplays.ts";
import { EquationLevels } from "../../reader/faces/EquationExplainer.tsx";
import { PrintedOperationReference } from "../../reader/faces/PrintedOperationReference.tsx";
import { sourceUnitLabel } from "../../reader/facsimile/sourceUnitLabel.ts";
import { OFFLINE_ENGLISH_PREFIX, OfflineSourceError } from "./sourceProjection.ts";

/** Use the native MathML the equation compiler already produced. Repeating the alternate
 * KaTeX visual tree for every intermediate formula would exceed the chapter byte budget. */
function nativeMath(compiled: string): string {
  const start = compiled.indexOf("<math ");
  const end = compiled.indexOf("</math>", start);
  if (start < 0 || end < 0)
    throw new OfflineSourceError(
      "offline-source-markup",
      "A compiled equation step has no MathML.",
    );
  return compiled.slice(start, end + "</math>".length);
}

/** Keep one copy of the online equation reading for both languages in a downloaded chapter. */
export function ChapterEquations({
  paper,
  addresses,
  translations,
}: {
  paper: string;
  addresses: ReadonlySet<string>;
  translations: ReadonlyMap<string, string>;
}) {
  const readings = [...addresses].flatMap((id) => {
    if (!id.startsWith("eq-")) return [];
    const explanation = fullExplanation(paper, id);
    return explanation?.display === id
      ? [
          {
            id,
            explanation,
            display: printedDisplayById(paper, id),
            englishUnit: translations.get(id),
          },
        ]
      : [];
  });
  if (readings.length === 0) return null;
  return (
    <section className="offline-equations" aria-label="Printed equations explained">
      <h2>Printed equations explained</h2>
      {readings.map(({ id, explanation, display, englishUnit }) => (
        <section key={id} id={`explain-${id}`}>
          <h3>{sourceUnitLabel(id, "equation", paper !== "mass-energy")}</h3>
          <EquationLevels explanation={explanation} formulaMarkup={nativeMath} />
          <p>
            <a href={`#${id}`}>Return to the printed equation in German</a>
            {englishUnit && (
              <>
                {" · "}
                <a href={`#${OFFLINE_ENGLISH_PREFIX}${englishUnit}`}>
                  Return to the English translation
                </a>
              </>
            )}
          </p>
          {display?.semantics && (
            <PrintedOperationReference
              reading={display.semantics}
              spoken={display.spoken}
              idPrefix={`explain-${id}-`}
              headingAs="h4"
            />
          )}
        </section>
      ))}
    </section>
  );
}
