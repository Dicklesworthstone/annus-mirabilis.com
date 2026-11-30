import type { ParagraphBinding } from "../../content/bindings/paragraphBindings.ts";
import type { Misconception } from "../../content/schemas/argument.ts";
import { InlineMathText } from "../InlineMathText.tsx";
import { parseWhatIsTrue } from "./types.ts";

/** The same paragraph can support several arguments. Only explicit bindings place a correction. */
export function wrongTurnsByPassage(
  records: readonly Misconception[],
  bindings: readonly ParagraphBinding[],
): ReadonlyMap<string, readonly Misconception[]> {
  const passagesByUnit = new Map(
    bindings.filter((b) => !b.unexplained).map((b) => [b.unit, b.passages]),
  );
  const byPassage = new Map<string, Misconception[]>();
  for (const record of records) {
    const passages = new Set(record.anchors.flatMap((id) => passagesByUnit.get(id) ?? []));
    for (const passage of passages) {
      const entries = byPassage.get(passage);
      if (entries) entries.push(record);
      else byPassage.set(passage, [record]);
    }
  }
  return byPassage;
}

export function PassageWrongTurns({ entries }: { entries: readonly Misconception[] | undefined }) {
  if (!entries?.length) return null;
  return (
    <details className="passage-source-paragraphs" data-passage-wrong-turns="">
      <summary>
        {entries.length === 1 ? "A common wrong turn here" : "Common wrong turns here"}
      </summary>
      <ul>
        {entries.map((entry) => (
          <li key={entry.id}>
            <p>
              <a href={`/papers/${entry.paper}/#misconception-${entry.id}`}>
                {entry.temptingClaims.map((claim, index) => (
                  <span key={claim}>
                    {index > 0 ? " / " : ""}
                    <InlineMathText text={claim} />
                  </span>
                ))}
              </a>
            </p>
            <p>
              <InlineMathText text={parseWhatIsTrue(entry.whatIsTrue, entry.id).r0} />
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}
