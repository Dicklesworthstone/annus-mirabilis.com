import type { GlossUnit, SourceBlock } from "../../content/schemas/source.ts";

/** The German sentence just above retains its formulas. This compact key explains its words
 * in order of first appearance and keeps the two halves of a separable verb together. */
export function PassageGlosses({
  block,
  bySentence,
}: {
  block: SourceBlock;
  bySentence: ReadonlyMap<string, GlossUnit>;
}) {
  const ids = block.kind === "paragraph" ? block.sentenceSpans.map(({ id }) => id) : [block.id];
  return ids.map((id, index) => {
    const unit = bySentence.get(id);
    if (!unit) return null;
    const phrases = new Map(
      unit.multiwordUnits.flatMap((phrase) => phrase.tokenIndices.map((i) => [i, phrase] as const)),
    );
    return (
      <details key={id} className="offline-gloss" lang="en" data-gloss-for={id}>
        <summary>
          Word and phrase meanings{ids.length > 1 ? ` · sentence ${index + 1}` : ""}
        </summary>
        <a href={"#" + id}>Read the German passage</a>
        <dl>
          {unit.tokens.map((token, i) => {
            const phrase = phrases.get(i);
            if (phrase && phrase.tokenIndices[0] !== i) return null;
            const german = phrase
              ? phrase.tokenIndices
                  .map((position, j, positions) => {
                    const gap = j > 0 && position !== positions[j - 1]! + 1;
                    return (j === 0 ? "" : gap ? " … " : " ") + unit.tokens[position]!.german;
                  })
                  .join("")
              : token.german;
            const note = phrase?.grammarNote ?? token.grammarNote;
            return (
              <div key={i}>
                <dt lang="de">{german}</dt>
                <dd>
                  {phrase?.english ?? token.english}
                  {note && <small>{note}</small>}
                </dd>
              </div>
            );
          })}
        </dl>
      </details>
    );
  });
}
