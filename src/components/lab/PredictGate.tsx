"use client";

import { useEffect, useRef, useState } from "react";
import type { LabTapeLinkState } from "../../experiments/permalink/LabTapeLink.tsx";
import type { TapePredictionEvent } from "../../experiments/permalink/types.ts";
import {
  checkedPredictionChoice,
  predictionForLink,
  predictionFromLink,
} from "../../experiments/predict/authoredChoice.ts";
import { predictPersistence } from "../../experiments/predict/predictPersistence.ts";
import {
  amendAfterReveal,
  beginPrompt,
  clearPrompt,
  keepToSelf,
  type PredictionChoice,
  type PredictPromptRecord,
  reveal,
  skipPrediction,
  submitPrediction,
} from "../../experiments/predict/predictState.ts";
import type { GeneratedPredictPrompt } from "../../generated/predict-prompts.ts";
import { type PredictionFormTab, PredictPanel } from "./PredictPanel.tsx";

/**
 * Predict mode for a laboratory, drawn from its manifest's prompts (am-inst-predict-mode-ti7m).
 *
 * A first-time reader with JavaScript is asked before the result is shown: each element spread with
 * `response` stays out of view until the reader chooses a candidate, says they have one in mind, or
 * skips. Skipping always shows the result. Without JavaScript the panel's controls cannot work, so
 * the panel is what goes and the result stays (predict.css keys both on the reader pre-paint's
 * `data-detail`, which only a running script sets). A reader who has answered before, or who chose
 * to explore directly, is not asked again.
 */
export type PredictGateState = Readonly<{
  labId: string;
  prompts: readonly GeneratedPredictPrompt[];
  records: ReadonlyMap<string, PredictPromptRecord>;
  /** True once the result may show: answered, skipped, answered on an earlier visit, or not asked. */
  open: boolean;
  /** Spread onto each element that shows the result. */
  response: Readonly<{ "data-predict-response": "shown" | "awaiting" }>;
  /** The reader's stated predictions, as a shared ?tape= link carries them. */
  predictions: readonly TapePredictionEvent[];
  record(promptId: string, choice: PredictionChoice): void;
  keep(promptId: string): void;
  skip(promptId: string): void;
  amend(promptId: string, choice: PredictionChoice): void;
  clear(promptId: string): void;
  restore(predictions: readonly TapePredictionEvent[]): void;
}>;

export function usePredictGate(
  labId: string,
  prompts: readonly GeneratedPredictPrompt[],
): PredictGateState {
  const [records, setRecords] = useState<ReadonlyMap<string, PredictPromptRecord>>(
    () => new Map(prompts.map((p) => [p.promptId, beginPrompt(p.promptId)])),
  );
  // An imported comparison is a view of someone else's recorded choice. Clearing that view must
  // not delete a different private original that this reader had already saved for the prompt.
  const importedPrompts = useRef(new Set<string>());
  // Read after mount: the server markup, and the first client render that hydrates it, both ask.
  // The reader's stored answers come through the persistence port, which an embed leaves at
  // "remembers nothing" (src/experiments/predict/predictPersistence.ts).
  const [notAsked, setNotAsked] = useState(false);
  useEffect(() => {
    const asks = predictPersistence().asks(
      labId,
      prompts.map((prompt) => prompt.promptId),
    );
    setRecords((current) => {
      const next = new Map(current);
      for (const prompt of prompts) {
        const saved = predictPersistence().read?.(labId, prompt.promptId);
        const choice = saved && checkedPredictionChoice(saved, prompt);
        if (choice && next.get(prompt.promptId)?.state === "hidden")
          next.set(prompt.promptId, reveal(submitPrediction(beginPrompt(prompt.promptId), choice)));
        else if (!asks && next.get(prompt.promptId)?.state === "hidden")
          next.set(prompt.promptId, skipPrediction(beginPrompt(prompt.promptId)));
      }
      return next;
    });
    if (!asks) setNotAsked(true);
  }, [labId, prompts]);

  const change = (promptId: string, transform: (r: PredictPromptRecord) => PredictPromptRecord) =>
    setRecords((current) => {
      const next = new Map(current);
      next.set(promptId, transform(current.get(promptId) ?? beginPrompt(promptId)));
      return next;
    });

  const open =
    notAsked || prompts.length === 0 || [...records.values()].some((r) => r.state !== "hidden");
  const predictions: TapePredictionEvent[] = [];
  for (const r of records.values()) {
    if (r.state === "revealed" && r.choice)
      predictions.push(predictionForLink(r.promptId, r.choice));
  }

  return {
    labId,
    prompts,
    records,
    open,
    response: { "data-predict-response": open ? "shown" : "awaiting" },
    predictions,
    // The result the prompt asks about is already the accepted one, so a stated prediction is
    // compared with it at once rather than after a further change.
    record(promptId, choice) {
      const prompt = prompts.find((entry) => entry.promptId === promptId);
      const checked = prompt && checkedPredictionChoice(choice, prompt);
      if (!checked) return;
      importedPrompts.current.delete(promptId);
      change(promptId, (r) => reveal(submitPrediction(r, checked)));
      predictPersistence().record(labId, promptId, checked);
    },
    keep(promptId) {
      change(promptId, keepToSelf);
      predictPersistence().keep(labId, promptId);
    },
    skip(promptId) {
      change(promptId, skipPrediction);
      predictPersistence().skip(labId, promptId);
    },
    amend(promptId, choice) {
      change(promptId, (r) => amendAfterReveal(r, choice));
    },
    clear(promptId) {
      change(promptId, clearPrompt);
      if (!importedPrompts.current.has(promptId)) predictPersistence().clear?.(labId, promptId);
      importedPrompts.current.delete(promptId);
    },
    restore(incoming) {
      const restored = prompts.flatMap((prompt) => {
        const event = incoming.find((entry) => entry.promptId === prompt.promptId);
        const choice = event && predictionFromLink(event, prompt);
        return choice ? [{ promptId: prompt.promptId, choice }] : [];
      });
      for (const { promptId } of restored) importedPrompts.current.add(promptId);
      setRecords((current) => {
        const next = new Map(current);
        for (const { promptId, choice } of restored) {
          next.set(promptId, reveal(submitPrediction(beginPrompt(promptId), choice)));
        }
        return next;
      });
    },
  };
}

/** FNV-1a over a string: a stable number for ordering, not a digest anyone checks. */
function stableHash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return h;
}

/**
 * The order a prompt's candidates are drawn in: by a stable hash of the prompt and candidate ids.
 * The manifests list the supported candidate first in 19 of 40 prompts and last in 3, so their own
 * order told a reader which to pick. This order reads nothing about which candidate is supported,
 * and it is the same on every visit.
 */
export function presentedOrder(prompt: GeneratedPredictPrompt): GeneratedPredictPrompt {
  const candidates = [...prompt.candidates].sort(
    (a, b) =>
      stableHash(`${prompt.promptId}:${a.id}`) - stableHash(`${prompt.promptId}:${b.id}`) ||
      a.id.localeCompare(b.id),
  );
  return { ...prompt, candidates };
}

export function offeredPredictionForms(
  prompt: GeneratedPredictPrompt,
): readonly PredictionFormTab[] {
  return prompt.curvePrediction
    ? [
        "candidate",
        "sketch",
        ...(prompt.curvePrediction.verbalChoices ? ["verbal" as const] : []),
        "values",
      ]
    : ["candidate"];
}

/** The laboratory's predict panels. Shown only with JavaScript; see predict.css. */
export function PredictGatePanels({
  gate,
  reasoningHref,
}: Readonly<{ gate: PredictGateState; reasoningHref?: string }>) {
  if (gate.prompts.length === 0) return null;
  return (
    <div className="lab-predict" data-predict-gate={gate.open ? "open" : "awaiting"}>
      {gate.prompts.map((prompt) => (
        <PredictPanel
          key={prompt.promptId}
          prompt={{
            ...presentedOrder(prompt),
            ...(prompt.curvePrediction
              ? {
                  sketchAxes: { x: prompt.curvePrediction.x, y: prompt.curvePrediction.y },
                  valueTargets: prompt.curvePrediction.valueTargets,
                  verbalChoices: prompt.curvePrediction.verbalChoices,
                }
              : {}),
          }}
          record={gate.records.get(prompt.promptId) ?? beginPrompt(prompt.promptId)}
          forms={offeredPredictionForms(prompt)}
          resultShown
          describeCandidates={false}
          {...(reasoningHref ? { reasoningHref } : {})}
          onRecord={(choice) => gate.record(prompt.promptId, choice)}
          onKeepToSelf={() => gate.keep(prompt.promptId)}
          onSkip={() => gate.skip(prompt.promptId)}
          onAmend={(choice) => gate.amend(prompt.promptId, choice)}
        />
      ))}
      {gate.open ? null : (
        <p className="fine" data-predict-waiting="">
          The result appears when you choose, say you have one in mind, or skip.
        </p>
      )}
    </div>
  );
}

/** Fresh shares and saved stops carry current choices; source records keep their original answers. */
export function withPredictions(
  link: LabTapeLinkState,
  gate: Pick<PredictGateState, "predictions">,
): LabTapeLinkState {
  if (gate.predictions.length === 0) return link;
  const recordingTape = link.recordingTape
    ? { ...link.recordingTape, predictions: gate.predictions }
    : link.recordingTape;
  const shareTape =
    link.shareTape && link.shareTapeIsRecorded !== true
      ? link.shareTape === link.recordingTape && recordingTape
        ? recordingTape
        : { ...link.shareTape, predictions: gate.predictions }
      : link.shareTape;
  if (shareTape === link.shareTape && recordingTape === link.recordingTape) return link;
  return {
    ...link,
    shareTape,
    ...(recordingTape === undefined ? {} : { recordingTape }),
  };
}
