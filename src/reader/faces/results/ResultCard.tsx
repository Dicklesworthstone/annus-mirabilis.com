/**
 * Renders one ResultCard (am-read-results-face-uzh, am-me-results-cards-c6mf). Reads the projected
 * `ResultCard` contract only: it never recomputes physics, never re-derives support, limitation or
 * reception, and never calls a scenario runner itself.
 *
 * The as-printed layer is Einstein's text from the German face, rendered by the face's own markup
 * and KaTeX policy (sourceMarkup.tsx), in German, with a link to where it stands on the face. The
 * modern layer is the compiled equation records, coloured by quantity (ColouredFormula). A record
 * that is not compiled keeps a labelled placeholder rather than a formula typed here.
 *
 * A probe opens the authored settings through the laboratory's existing URL codec when the
 * build-time join can resolve them. Otherwise it names the preset to choose manually. Neither a
 * settings link nor a walkthrough page is presented as replaying an accepted trial.
 */
import { renderToString } from "katex";
import { Fragment } from "react";
import { isExperimentLaunchHref } from "../../../discovery/capstone/experimentLaunch.ts";
import { printedDisplay } from "../../../equations/printed/printedDisplays.ts";
import type { CompiledEquation } from "../../../equations/viewTypes.ts";
import { ColouredFormula } from "../../ColouredFormula.tsx";
import { InlineMathText } from "../../InlineMathText.tsx";
import { renderInlines } from "../inlines.tsx";
import { ENGLISH_ANCHOR_PREFIX } from "../ParallelFace.tsx";
import { renderSourceMarkup, sourceDisplayEquation } from "../sourceMarkup.tsx";
import type {
  ExcerptTranslation,
  PrintedLayerEntry,
  Qualification,
  ResultCard as ResultCardData,
} from "./types.ts";

const QUALIFICATION_LABEL: Readonly<Record<Qualification["kind"], string>> = {
  premise: "Premise",
  comparison: "A comparison, not a premise",
  approximation: "Approximation",
  inference: "An inference beyond the argument",
  conditional: "Conditional",
};

function EquationPlaceholder({ equationId, primary }: { equationId: string; primary: boolean }) {
  return (
    <p
      className={primary ? "result-equation-headline" : "result-equation"}
      data-equation-id={equationId}
      data-equation-placeholder="true"
    >
      <code>{equationId}</code>
      <span className="fine">
        {" "}
        (printed/modern rendering pending am-eq-colorized-component-1z8)
      </span>
    </p>
  );
}

/**
 * Where an anchor stands, in words: s3-p7 is "§ 3, paragraph 7"; the unnumbered opening is s0.
 *
 * THE SENTENCE IS PART OF THE PLACE (am-enpr). This matched `^s(\d+)-p(\d+)` as a PREFIX and threw
 * the rest away, so every sentence of a paragraph got the paragraph's words. Two quotations from one
 * paragraph therefore produced two links with one name again, which is the defect am-jmma added the
 * place to fix. Measured on the built special-relativity Results face: "Text on page 906 of the
 * German source, § 5, paragraph 2" was carried by `#s5-p2-s7` and `#s5-p2-s8`, and the same shape
 * appeared on page 915 (§ 8, paragraph 10) and on mass-energy's page 640 (paragraph 7).
 *
 * The sentence suffix may carry a letter, because a German sentence split into two English ones
 * keeps the source id with a letter (AGENTS.md: `s3-p2-s1a`), so `s1a` is named as "sentence 1a".
 */
export function place(anchor: string): string {
  const paragraph = anchor.match(/^s(\d+)-p(\d+)(?:-s(\d+[a-z]?))?$/);
  if (paragraph) {
    const [, section, n, sentence] = paragraph;
    const where = section === "0" ? `paragraph ${n}` : `§ ${section}, paragraph ${n}`;
    return sentence === undefined ? where : `${where}, sentence ${sentence}`;
  }
  const display = anchor.match(/^eq-s(\d+)-d(\d+)$/);
  if (display) return `§ ${display[1]}, display ${display[2]}`;
  // A SECTION ANCHOR, which fell through to the raw id before and read as "s5" in a link a reader
  // hears. 18 of the 142 anchors on the four built Results faces are this shape. Paper 4's s0 is the
  // unnumbered opening and has no number to give, so it is named for what it is.
  const section = anchor.match(/^s(\d+)$/);
  if (section) return section[1] === "0" ? "the opening" : `§ ${section[1]}`;
  return anchor;
}

/**
 * A quotation's link to where it stands on the German face, named for its page and its passage.
 * Named for the page alone, two quotations from one page, on one card or on two, led to links all
 * called "Text on page 555 of the German source" with different destinations (am-jmma: one name,
 * one destination).
 */
export function sourceLinkName(p: PrintedLayerEntry, source = "German source"): string {
  // NAMED FROM THE DESTINATION, NOT FROM THE PARAGRAPH IT SITS IN (am-enpr). This read
  // `place(p.anchor)`, and `anchor` is the PARAGRAPH while `germanHref` carries the sentence: two
  // excerpts from one paragraph both had anchor `s5-p2` and hrefs `#s5-p2-s7` and `#s5-p2-s8`, so
  // one name covered two destinations and am-jmma's rule was broken again a level down. Deriving
  // the name from the same fragment the link goes to is what makes one name mean one destination by
  // construction rather than by vigilance. `anchor` remains the fallback for an href with no
  // fragment, which is also what keeps the display rows reading as they did.
  const fragment = p.germanHref.split("#")[1] ?? p.anchor;
  return `${p.kind === "display" ? "Display" : "Text"} ${
    p.lastPage ? `on pages ${p.page}–${p.lastPage}` : `on page ${p.page ?? "?"}`
  } of the ${source}, ${place(fragment)}`;
}

/** The English edition's displays can fall between two parts of a single translated sentence. */
function TranslatedExcerpt({
  translation,
  paper,
  namespace,
}: {
  translation: ExcerptTranslation;
  paper: string;
  namespace: string;
}) {
  const { firstUnit, runs } = translation;
  const address = place(firstUnit);
  const face = `/papers/${paper}/view`;
  return (
    <div data-translation-scope={translation.scope}>
      {translation.scope === "paragraph" && (
        <p className="fine">English context from this paragraph</p>
      )}
      <blockquote lang="en">
        {runs.map((run, i) => (
          <p key={run[0]?.id}>
            {i > 0 && (
              <>
                <span aria-hidden="true">[…] </span>
                <span className="visually-hidden">Passage omitted. </span>
              </>
            )}
            {run.map((unit) => {
              const math = unit.inlines.length === 1 ? unit.inlines[0] : undefined;
              const display = math?.kind === "math" && math.equationId ? math : undefined;
              // The quotation needs the printed formula. Its full apparatus is on the linked page.
              const html =
                display &&
                (printedDisplay(display.equationId, display.latex)?.html ??
                  renderToString(display.latex, {
                    displayMode: true,
                    output: "htmlAndMathml",
                    throwOnError: false,
                    trust: false,
                  }));
              const prefix = `${namespace}-${unit.id}-`;
              return (
                <Fragment key={unit.id}>
                  <span data-excerpt-unit={unit.id} lang={unit.lang}>
                    {html ? (
                      <span
                        className="inline-display"
                        {...{ dangerouslySetInnerHTML: { __html: html } }}
                      />
                    ) : (
                      renderInlines(
                        unit.inlines,
                        {
                          terms: { paper, holder: unit.id },
                          idPrefix: prefix,
                          displayIdPrefix: prefix,
                          footnoteTarget: () => undefined,
                        },
                        prefix,
                      )
                    )}
                  </span>{" "}
                </Fragment>
              );
            })}
          </p>
        ))}
      </blockquote>
      <p className="fine">
        <a href={`${face}/english/#${encodeURIComponent(firstUnit)}`}>English edition, {address}</a>
        {" · "}
        <a href={`${face}/parallel/#${ENGLISH_ANCHOR_PREFIX}${encodeURIComponent(firstUnit)}`}>
          German and English side by side, {address}
        </a>
      </p>
    </div>
  );
}

/** "ME-01" for me-01: the name a laboratory page carries. */
const labName = (id: string) => id.toUpperCase();

export function ProbeLink({ probe }: { probe: ResultCardData["probes"][number] }) {
  if (probe.kind === "instrument") {
    const preset = probe.presetLabel ?? probe.presetOrModeId;
    const launch = probe.launch;
    const ready =
      launch?.status === "ready" &&
      launch.instrumentId === probe.instrumentId &&
      (launch.kind === "session" || launch.kind === "form") &&
      isExperimentLaunchHref(launch.href, probe.instrumentId);
    return (
      <p
        className="probe-link"
        data-probe-kind="instrument"
        data-preset-id={probe.presetOrModeId}
        data-probe-launch={ready ? launch.kind : "default"}
      >
        <a href={ready ? launch.href : `/lab/${probe.instrumentId}/`}>
          {labName(probe.instrumentId)}: <InlineMathText text={probe.question} />
        </a>
        {preset ? (
          <span className="fine">
            {ready
              ? launch.kind === "form"
                ? ` The settings for “${preset}” load into the form. Apply them in the laboratory to calculate.`
                : ` The settings for “${preset}” load when JavaScript is available.`
              : ` Choose the preset “${preset}” there.`}
          </span>
        ) : null}
      </p>
    );
  }
  return (
    <p className="probe-link" data-probe-kind="tape">
      <a href={`/tapes/${encodeURIComponent(probe.tapeId)}/`}>
        Open the walkthrough: {probe.question}
      </a>
    </p>
  );
}

export function ResultCard({
  card,
  equations,
  scanAlongside = false,
}: {
  card: ResultCardData;
  /** The paper's compiled equations by id, for the modern layer. */
  equations?: ReadonlyMap<string, CompiledEquation> | undefined;
  /** The split reader keeps this card beside its cited scan; ordinary links work without JS. */
  scanAlongside?: boolean;
}) {
  const translated = card.printed?.filter((entry) => entry.translation !== undefined) ?? [];
  const modern = card.printedEquationIds.flatMap((id) => {
    const e = equations?.get(id);
    return e ? [e] : [];
  });
  const modernResolved = modern.length > 0 && modern.length === card.printedEquationIds.length;
  /** The card's name in plain words, for link names: its title, its TeX delimiters dropped. */
  const cardName = (card.title ?? card.oneSentence).replace(/\\[()]/g, "");
  // Every page an excerpt stands on, a quotation that runs across a page turn included.
  const pages = [
    ...new Set(
      (card.printed ?? []).flatMap((p) => [
        ...(p.page ? [p.page] : []),
        ...(p.lastPage ? [p.lastPage] : []),
      ]),
    ),
  ].sort((a, b) => a - b);
  return (
    <article
      className="result-card"
      id={`result-${card.resultId}`}
      data-result-id={card.resultId}
      // THE SECTION THIS CARD ANSWERS FOR, so a reader switching to this face from a source
      // sentence lands on the card for the section they were reading
      // (am-read-anchors-navigation-a6o criterion 2, "a switch to results shows the section's
      // results"). The association already existed in the record (`section:` in
      // content/results/<paper>.yaml, projected to `sectionAnchors` by fromRecords.ts) and in the
      // card's own eyebrow text; it was simply not addressable from the DOM, so the only client
      // -side proxy was `data-printed-anchor`, which names an anchor the card QUOTES rather than
      // the section it belongs to. Those differ wherever a card quotes a neighbouring section.
      data-sections={card.sectionAnchors.join(" ")}
      aria-labelledby={`result-${card.resultId}-heading`}
    >
      <header>
        <p className="eyebrow">
          {pages.length > 0
            ? `${pages.length === 1 ? "Page" : "Pages"} ${pages.join(", ")}`
            : `${card.paper} · ${card.sectionAnchors.join(", ")}`}
        </p>
        <h3 id={`result-${card.resultId}-heading`}>
          <InlineMathText text={card.title ?? card.oneSentence} />
        </h3>
        {card.title ? (
          <p data-result-layer="one-sentence">
            <InlineMathText text={card.oneSentence} />
          </p>
        ) : null}
      </header>

      {card.printed && card.printed.length > 0 ? (
        <section className="result-printed" aria-label="As printed" data-result-layer="printed">
          <h4>As printed</h4>
          <blockquote lang="de">
            {card.printed.map((p, i) =>
              p.kind === "display" ? (
                <div key={`${p.germanHref}-${p.text}`} data-printed-anchor={p.anchor}>
                  {sourceDisplayEquation(
                    p.text,
                    undefined,
                    undefined,
                    `${card.resultId}-${p.anchor}-${i}`,
                    { paper: card.paper, near: p.anchor },
                  )}
                </div>
              ) : (
                <p key={`${p.germanHref}-${p.text}`} data-printed-anchor={p.anchor}>
                  {renderSourceMarkup(p.text, `${card.resultId}-${p.anchor}-${i}`, [], [], {
                    paper: card.paper,
                    near: p.anchor,
                  })}
                </p>
              ),
            )}
          </blockquote>
          <p className="fine">
            {card.printed.map((p, i) => (
              <span key={`${p.germanHref}-${p.text}`}>
                {i > 0 ? " · " : ""}
                <a href={p.germanHref}>{sourceLinkName(p)}</a>
                {" · "}
                <a
                  href={`/papers/${card.paper}/view/facsimile/#${p.germanHref.split("#")[1] ?? p.anchor}`}
                  data-split-scan={
                    scanAlongside ? (p.germanHref.split("#")[1] ?? p.anchor) : undefined
                  }
                >
                  {sourceLinkName(p, "original journal scan")}
                </a>
              </span>
            ))}
          </p>
          {translated.length > 0 && (
            <details className="result-translation">
              <summary>Read the English translation</summary>
              {translated.map(
                (entry, i) =>
                  entry.translation && (
                    <TranslatedExcerpt
                      key={`${entry.germanHref}-${entry.text}`}
                      translation={entry.translation}
                      paper={card.paper}
                      namespace={`${card.resultId}-english-${i}`}
                    />
                  ),
              )}
            </details>
          )}
        </section>
      ) : null}

      {modernResolved ? (
        <section
          className="result-modern"
          aria-label="In modern notation"
          data-result-layer="modern"
        >
          <h4>In modern notation</h4>
          <ColouredFormula equations={modern} />
        </section>
      ) : (
        card.printedEquationIds.map((id, i) => (
          <EquationPlaceholder key={id} equationId={id} primary={i === 0} />
        ))
      )}

      {card.qualifications && card.qualifications.length > 0 ? (
        <section className="result-qualifications" aria-label="What kind of statement">
          <ul>
            {card.qualifications.map((q) => (
              <li key={q.text} data-qualification={q.kind}>
                <strong>{QUALIFICATION_LABEL[q.kind]}: </strong>
                <InlineMathText text={q.text} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="result-decoder" aria-label="Decoder">
        <h4>Decoder</h4>
        <dl>
          {card.decoder.map((entry) => (
            <div key={entry.symbol}>
              <dt>
                <InlineMathText text={entry.symbol} />
              </dt>
              <dd>
                <InlineMathText text={entry.meaning} />
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {card.printedChecks.length > 0 && (
        <section className="result-printed-checks" aria-label="Printed checks">
          <h4>Printed checks</h4>
          <table>
            <caption className="sr-only">
              Printed value beside the reproduced value, separately labeled
            </caption>
            <thead>
              <tr>
                <th scope="col">As printed</th>
                <th scope="col">Reproduced</th>
                <th scope="col">Label</th>
              </tr>
            </thead>
            <tbody>
              {card.printedChecks.map((check) => (
                <tr
                  key={`${check.scenarioId}-${check.constantSetId}`}
                  data-scenario-id={check.scenarioId}
                  data-constant-set-id={check.constantSetId}
                >
                  <td data-printed-value="true">{check.printedValue}</td>
                  {/* A pending transcription stays on the cell as data, without "(source
                      transcription pending review)" (D-2026-09-25-no-review-status-banners). */}
                  <td
                    data-reproduced-value="true"
                    data-transcription-pending={check.transcriptionPending ? "true" : undefined}
                  >
                    {check.reproducedText ?? check.reproducedValue}
                  </td>
                  <td data-check-label={check.label}>
                    {check.label} <span className="fine">(constant set {check.constantSetId})</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {card.printedCheckComparison ? (
            <p data-printed-check-comparison="true">Compared: {card.printedCheckComparison}.</p>
          ) : null}
        </section>
      )}

      {card.probes.length > 0 && (
        <section className="result-probes" aria-label="Probes">
          <h4>Try it</h4>
          {card.probes.map((probe) => (
            <ProbeLink
              key={
                probe.kind === "instrument"
                  ? `${probe.instrumentId}-${probe.presetOrModeId}`
                  : `tape-${probe.tapeId}`
              }
              probe={probe}
            />
          ))}
        </section>
      )}

      {card.support?.kind === "checked-proof" ? (
        <section
          className="result-support"
          aria-label="Support"
          data-result-layer="support"
          data-proof-id={card.support.proofId}
          data-conclusion-equation={card.support.conclusion.equationId}
        >
          <h4>Why should I believe this step?</h4>
          <p>
            <a href={card.support.href}>{card.support.title}</a>
          </p>
          <p>{card.support.scope}</p>
          <details>
            <summary>What this route uses</summary>
            <ul>
              {card.support.assumptions.map((assumption) => (
                <li key={assumption.id} data-proof-assumption={assumption.id}>
                  <strong>{assumption.label}.</strong> {assumption.explanation}
                </li>
              ))}
            </ul>
          </details>
        </section>
      ) : card.support ? (
        <section className="result-support" aria-label="Support">
          <h4>Why should I believe this step?</h4>
          <ul>
            <li>
              Selected route: <strong>{card.support.routeKind}</strong> ({card.support.proofRouteId}
              )
              {card.support.verificationState.status === "authored-unverified" && (
                <span className="notice">: one step is not yet machine-checked.</span>
              )}
            </li>
            {card.support.entryAssumptions.map((a) => (
              <li key={a.premiseId}>
                {a.premiseId}: {a.edgeType}
              </li>
            ))}
            <li>
              {card.support.empiricalInputs.length === 0
                ? "No measurement enters this derivation."
                : card.support.empiricalInputs.map((e) => e.citation).join("; ")}
            </li>
            {card.support.alternativeRoutes.length > 0 && (
              <li>
                Alternative routes:{" "}
                {card.support.alternativeRoutes
                  .map((r) => `${r.title} (${r.routeKind})`)
                  .join(", ")}
              </li>
            )}
          </ul>
        </section>
      ) : null}

      {card.limitations.map((limitation, i) => (
        <p
          key={limitation.argumentId}
          className="result-limitation"
          data-argument-id={limitation.argumentId}
        >
          <strong>Where this stops: </strong>
          {limitation.text}{" "}
          {/* Every card's link read "Read the argument", for 7 to 16 different arguments a page
              (am-jmma). The name says whose argument, and which of a card's several. */}
          <a
            href={`/papers/${card.paper}/#${limitation.argumentId}`}
            aria-label={`Read the argument behind “${cardName}”${
              card.limitations.length > 1 ? `, ${i + 1} of ${card.limitations.length}` : ""
            }`}
          >
            Read the argument
          </a>
        </p>
      ))}

      {card.reception.length > 0 && (
        <section
          className="result-reception"
          aria-label="Later evidence"
          data-result-layer="reception"
        >
          <h4>Later evidence</h4>
          <ul>
            {card.reception.map((entry) => (
              <li
                key={entry.datasetId}
                data-historical-dataset={entry.datasetId}
                data-evidence-relation={entry.relation}
                data-date-precision={entry.precision}
              >
                <p>
                  Later evidence (published {entry.date}): {entry.statement}
                </p>
                {entry.openQuestion && <p>{entry.openQuestion}</p>}
                {entry.citation && (
                  <p>
                    {entry.citation}. {entry.sourceLocator}.
                    {entry.sourceHref && (
                      <>
                        {" "}
                        <a href={entry.sourceHref}>Read the source</a>.
                      </>
                    )}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {card.usedBy.length > 0 && (
        <section className="result-used-by" aria-label="Used later">
          <h4>Where this is used later</h4>
          <ul>
            {card.usedBy.map((u) => (
              <li key={u.relatedResultId ?? u.text}>
                {u.href ? (
                  <a href={u.href}>{u.text}</a>
                ) : u.relatedResultId ? (
                  <a href={`#result-${u.relatedResultId}`}>{u.text}</a>
                ) : (
                  u.text
                )}
                {u.date ? ` (${u.date})` : ""}
              </li>
            ))}
          </ul>
        </section>
      )}

      {card.misconceptions && card.misconceptions.length > 0 ? (
        <section
          className="result-misconceptions"
          aria-label="Common wrong turns"
          data-result-layer="wrong-turns"
        >
          <h4>Common wrong turns</h4>
          <ul>
            {card.misconceptions.map((m) => (
              <li key={m.id} data-misconception-id={m.id}>
                <a href={m.href}>
                  <InlineMathText text={m.claim} />
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        card.misconceptionIds.length > 0 && (
          <p className="result-misconceptions">
            Misconceptions: {card.misconceptionIds.join(", ")}
          </p>
        )
      )}

      {/*
        THE FOUR MEANINGS TYPESET THEIR MATHEMATICS, like every other authored string on this
        card. They were the only group here rendered as bare text, and one of the corpus's 152
        meanings values carries inline mathematics: special-relativity's mirror-pressure card,
        whose model line names the cos-squared form. A reader got the six characters of the
        delimiter and the control sequence, literally, on two built pages -- the paper's results
        face and its section 8 results face -- which is the one thing the plan forbids outright:
        raw LaTeX is never visible to a reader.

        InlineMathText returns its argument unchanged when there is no `\( … \)` in it, so the
        other 151 values render exactly as before.
      */}
      <dl className="result-meanings" aria-label="Four kinds of meaning">
        <div>
          <dt>Argument</dt>
          <dd>
            <InlineMathText text={card.meanings.argumentStatus} />
          </dd>
        </div>
        <div>
          <dt>Model</dt>
          <dd>
            <InlineMathText text={card.meanings.modelStatus} />
          </dd>
        </div>
        <div>
          <dt>Evidence</dt>
          <dd>
            <InlineMathText text={card.meanings.evidentialRole} />
          </dd>
        </div>
        <div>
          <dt>History</dt>
          <dd>
            <InlineMathText text={card.meanings.historicalStatus} />
          </dd>
        </div>
      </dl>
    </article>
  );
}
