import { describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { ME01_TAPE } from "../../experiments/me01/tape.ts";
import type { LabTapeLinkState } from "../../experiments/permalink/LabTapeLink.tsx";
import {
  captureRecordedStop,
  readRecordedExperiment,
  writeRecordedExperiment,
} from "../../experiments/permalink/recordedExperiments.ts";
import { validateTapeV2 } from "../../experiments/permalink/schema.ts";
import { tapeForSettings } from "../../experiments/permalink/sessionTape.ts";
import { predictionForLink } from "../../experiments/predict/authoredChoice.ts";
import { PREDICT_PROMPTS } from "../../generated/predict-prompts.ts";
import { withPredictions } from "./PredictGate.tsx";

const prompt = PREDICT_PROMPTS["me-01"]?.[0];
assert.ok(prompt, "The mass-energy laboratory must have an authored prediction.");
const candidate = prompt.candidates[0];
assert.ok(candidate, "A recorded choice must refer to an authored candidate.");
const predictions = Object.freeze([
  predictionForLink(prompt.promptId, { form: "candidate", candidateId: candidate.id }),
]);

function acceptedTape() {
  const tape = tapeForSettings(ME01_TAPE, { ...ME01_TAPE.defaults, frameSpeed: 0.25 });
  assert.ok(tape, "The real owner must accept the recorded settings.");
  return tape;
}

describe("predictions travel with saved experiment stops", () => {
  test("capture and file round trip preserve the choice and the unchanged checkpoint", () => {
    const tape = acceptedTape();
    const link = withPredictions(
      { notice: "", shareTape: tape, recordingTape: tape },
      { predictions },
    );
    assert.ok(link.recordingTape);
    expect(link.recordingTape.predictions).toEqual(predictions);
    expect(link.shareTape).toBe(link.recordingTape);
    expect(link.recordingTape.acceptedCheckpoint).toBe(tape.acceptedCheckpoint);
    expect(tape.predictions).toBeUndefined();

    const captured = captureRecordedStop(
      null,
      link.recordingTape,
      "Two observers",
      "Before changing observer",
      "My private explanation stays in the recording.",
      validateTapeV2,
    );
    assert.equal(captured.kind, "accepted");
    const written = writeRecordedExperiment(captured.value, validateTapeV2);
    assert.equal(written.kind, "accepted");
    const read = readRecordedExperiment(written.value, "me-01", validateTapeV2);
    assert.equal(read.kind, "accepted");
    expect(read.value.stops[0]?.tape.predictions).toEqual(predictions);
    expect(read.value.stops[0]?.tape.acceptedCheckpoint).toEqual(tape.acceptedCheckpoint);
    expect(link.shareTape).not.toHaveProperty("note");
  });

  test("saving a new stop never rewrites the answers in a verified incoming link", () => {
    const alternate = prompt.candidates.find((choice) => choice.id !== candidate.id);
    assert.ok(alternate, "This regression needs two distinct authored answers.");
    const original = Object.freeze({
      ...acceptedTape(),
      predictions: [
        predictionForLink(prompt.promptId, { form: "candidate", candidateId: alternate.id }),
      ],
    });
    const fresh = acceptedTape();
    const link = withPredictions(
      { notice: "", shareTape: original, shareTapeIsRecorded: true, recordingTape: fresh },
      { predictions },
    );
    expect(link.shareTape).toBe(original);
    expect(link.shareTape?.predictions).toEqual(original.predictions);
    expect(link.recordingTape?.predictions).toEqual(predictions);
    expect(fresh.predictions).toBeUndefined();
  });

  test("a recording can keep a choice without manufacturing a shareable URL state", () => {
    const link = withPredictions(
      { notice: "", shareTape: null, recordingTape: acceptedTape() },
      { predictions },
    );
    expect(link.shareTape).toBeNull();
    expect(link.recordingTape?.predictions).toEqual(predictions);
  });

  test("unrecorded choices create no answers and unavailable recordings stay unavailable", () => {
    const tape = acceptedTape();
    const link: LabTapeLinkState = { notice: "", shareTape: tape, recordingTape: tape };
    expect(withPredictions(link, { predictions: [] })).toBe(link);
    const shareOnly = withPredictions({ notice: "", shareTape: tape }, { predictions });
    expect(shareOnly.shareTape?.predictions).toEqual(predictions);
    expect(shareOnly).not.toHaveProperty("recordingTape");
    const unavailable = withPredictions(
      { notice: "", shareTape: tape, recordingTape: null },
      { predictions },
    );
    expect(unavailable.recordingTape).toBeNull();
  });
});
