import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BM05_DRAFT_TAPE } from "../../experiments/bm05/draftTape.ts";
import { BM05_GROWTH_PROMPT } from "../../experiments/bm05/prediction.ts";
import type { PreparedBm05Example } from "../../experiments/bm05/session.ts";
import { decodeTapePermalink, encodeTapePermalink } from "../../experiments/permalink/codec.ts";
import { draftTapeForSettings } from "../../experiments/permalink/draftTape.ts";
import { predictionForLink } from "../../experiments/predict/authoredChoice.ts";
import { createLocalPredictPersistence } from "../../experiments/predict/localPredictPersistence.ts";
import { writeGlobalPredictEntry } from "../../experiments/predict/predictEntry.ts";
import {
  installPredictPersistence,
  REMEMBERS_NOTHING,
} from "../../experiments/predict/predictPersistence.ts";
import type { PredictionChoice } from "../../experiments/predict/predictState.ts";
import {
  getStoredPrompt,
  readPredictionsDocument,
} from "../../experiments/predict/predictStorage.ts";
import rawExample from "../../generated/bm05-example.json";
import { createStorageContext, type StorageContext } from "../../platform/storage/store.ts";
import {
  bm05Laboratory,
  bm05ReplayFixture,
  recordBm05Checkpoints,
} from "../../testing/bm05ReplayHarness.ts";
import {
  createContainer,
  installDom,
  removeContainer,
  uninstallDom,
} from "../../testing/reactDom.ts";
import type { WorkerChannel } from "../../workers/scheduler/hostScheduler.ts";
import { WalkLab } from "./WalkLab.tsx";

const example = rawExample as unknown as PreparedBm05Example;
const stepLawPrompt = "bm-05-predict-step-shape";
const values: PredictionChoice = {
  form: "values",
  targets: [
    { targetId: "quarter-way", value: 0.25 },
    { targetId: "halfway", value: 0.5 },
    { targetId: "three-quarters", value: 0.75 },
  ],
};
let sequence = 0;

describe("the random-walk laboratory's quantitative growth prediction", () => {
  let root: Root;
  let container: HTMLElement;
  let context: StorageContext;
  let workers: number;
  beforeEach(async () => {
    await installDom({ intersections: "visible" });
    context = createStorageContext();
    installPredictPersistence(createLocalPredictPersistence(context));
    writeGlobalPredictEntry(context, "predict-first");
    window.history.replaceState(null, "", "/lab/bm-05/");
    workers = 0;
    container = createContainer();
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    removeContainer(container);
    installPredictPersistence(REMEMBERS_NOTHING);
    await uninstallDom();
  });
  async function mount(prepared = example, workerFactory?: () => WorkerChannel) {
    await act(async () =>
      root.render(
        <WalkLab
          example={prepared}
          instanceId={`walk-prediction-${sequence++}`}
          workerFactory={
            workerFactory ??
            (() => {
              workers++;
              throw new Error("Recording a prediction must not start a calculation.");
            })
          }
        />,
      ),
    );
  }
  function panel(id = BM05_GROWTH_PROMPT) {
    const found = container.querySelector<HTMLElement>(`[data-predict-prompt="${id}"]`);
    assert.ok(found, `The live laboratory must render the authored prompt ${id}.`);
    return found;
  }
  function button(scope: ParentNode, label: string) {
    const found = [...scope.querySelectorAll<HTMLButtonElement>("button")].find(
      (item) => item.textContent?.trim() === label,
    );
    assert.ok(found, `The mounted control must offer ${label}.`);
    return found;
  }
  async function press(scope: ParentNode, label: string) {
    await act(async () => button(scope, label).click());
  }
  async function change(element: HTMLInputElement | HTMLSelectElement, value: string) {
    await act(async () => {
      element.value = value;
      if (element.tagName === "SELECT") {
        element.dispatchEvent(new Event("change", { bubbles: true }));
        return;
      }
      // Use the mounted control's callback: happy-dom does not dispatch React's change plugin.
      const key = Object.keys(element).find((name) => name.startsWith("__reactProps$"));
      assert.ok(key);
      const props = (element as unknown as Record<string, { onChange(event: unknown): void }>)[key];
      assert.ok(props?.onChange);
      props.onChange({ target: element });
    });
  }
  async function changeSetting(name: string, value: string) {
    const field = container.querySelector<HTMLInputElement | HTMLSelectElement>(
      `.laboratory form [name="${name}"]`,
    );
    assert.ok(field, `The mounted laboratory must expose ${name}.`);
    await change(field, value);
  }
  const stored = () =>
    getStoredPrompt(readPredictionsDocument(context), "bm-05", BM05_GROWTH_PROMPT)?.prediction;
  async function recordValues() {
    await press(panel(), "Enter values");
    const inputs = [...panel().querySelectorAll<HTMLInputElement>("[data-predict-values] input")];
    expect(inputs.length).toBe(3);
    expect(button(panel(), "Record values").disabled).toBe(true);
    for (const [index, value] of ["0.25", "0.5", "0.75"].entries()) {
      const input = inputs[index];
      assert.ok(input);
      await change(input, value);
    }
    expect(button(panel(), "Record values").disabled).toBe(false);
    await press(panel(), "Record values");
  }
  async function until(check: () => boolean) {
    const deadline = Date.now() + 10_000;
    while (!check()) {
      assert.ok(Date.now() < deadline, "The mounted prediction workflow must finish.");
      await act(async () => new Promise((resolve) => setTimeout(resolve, 2)));
    }
  }
  async function recordedPredictionTape(prediction: PredictionChoice = values) {
    const fixture = await bm05ReplayFixture();
    const [stop] = await recordBm05Checkpoints(
      fixture,
      { ...fixture.example.parameters, runSteps: 16, n: 0 },
      [
        {
          actionIndex: 1,
          commandClass: "measurement-change",
          paramId: "n",
          value: 16,
          previousValue: 0,
        },
      ],
    );
    assert.ok(stop, "The real worker must record a complete scientific checkpoint.");
    return {
      fixture,
      tape: {
        ...stop.tape,
        predictions: [
          predictionForLink(stepLawPrompt, { form: "candidate", candidateId: "same-bell-shape" }),
          predictionForLink(BM05_GROWTH_PROMPT, prediction),
        ],
      },
    };
  }

  test("the first question cannot reveal the growth answer; values compare accepted outputs and travel together", async () => {
    await mount();
    const candidate = panel(stepLawPrompt).querySelector<HTMLInputElement>(
      'input[value="same-bell-shape"]',
    );
    assert.ok(candidate);
    await act(async () => candidate.click());
    const convergence = [...container.querySelectorAll("h3")].find(
      (heading) => heading.textContent === "What remains different after many steps?",
    );
    assert.ok(convergence);
    expect(
      convergence.closest("[data-predict-response]")?.getAttribute("data-predict-response"),
    ).toBe("awaiting");
    const snapshot = container
      .querySelector("[data-instrument-id='bm-05']")
      ?.getAttribute("data-snapshot-version");
    await recordValues();
    expect(stored()).toEqual(values);
    expect(
      convergence.closest("[data-predict-response]")?.getAttribute("data-predict-response"),
    ).toBe("shown");
    const comparison = container.querySelector<HTMLElement>("[data-prediction-comparison='bm-05']");
    assert.ok(comparison);
    expect(comparison.querySelectorAll('[data-overlay-marker="prediction-square"]').length).toBe(3);
    expect(comparison.querySelectorAll("[data-growth-step]").length).toBeGreaterThan(1);
    const select = comparison.querySelector<HTMLSelectElement>("select");
    assert.ok(select);
    await change(select, "ensemble");
    expect(comparison.textContent).toContain("Accepted ensemble mean square");
    expect(stored()).toEqual(values);
    expect(workers).toBe(0);
    expect(
      container
        .querySelector("[data-instrument-id='bm-05']")
        ?.getAttribute("data-snapshot-version"),
    ).toBe(snapshot);
    let shared = decodeTapePermalink("");
    await until(() => {
      shared = decodeTapePermalink(
        container.querySelector<HTMLInputElement>('[data-testid="selectable-url"]')?.value ?? "",
      );
      return shared.kind === "success" && shared.tape.predictions?.length === 2;
    });
    assert.ok(shared.kind === "success");
    expect(shared.tape.predictions).toContainEqual(predictionForLink(BM05_GROWTH_PROMPT, values));
    expect(shared.tape.predictions).toContainEqual(
      predictionForLink(stepLawPrompt, {
        form: "candidate",
        candidateId: "same-bell-shape",
      }),
    );
    await press(comparison, "Clear comparison");
    expect(stored()).toBeUndefined();
    expect(container.querySelector("[data-prediction-comparison='bm-05']")).toBeNull();
    expect(
      getStoredPrompt(readPredictionsDocument(context), "bm-05", stepLawPrompt)?.prediction,
    ).toEqual({ form: "candidate", candidateId: "same-bell-shape" });
  });

  test("a keyboard sketch is recorded without running another trial", async () => {
    await mount();
    await press(panel(stepLawPrompt), "Skip prediction");
    await press(panel(), "Sketch curve");
    const sketch = panel().querySelector<SVGSVGElement>(".predict-sketch-canvas");
    assert.ok(sketch);
    for (const key of ["Enter", "ArrowRight", "ArrowUp", "Enter"])
      await act(async () => {
        sketch.dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
    const record = [...panel().querySelectorAll<HTMLButtonElement>("button")].find((item) =>
      item.textContent?.startsWith("Record sketch ("),
    );
    assert.ok(record && !record.disabled);
    await act(async () => record.click());
    const recorded = stored();
    assert.ok(recorded?.form === "sketch");
    expect(recorded.points.length).toBeGreaterThan(1);
    expect(recorded.points.every(([x, y]) => x >= 0 && x <= 1 && y >= 0 && y <= 1.5)).toBe(true);
    expect(container.querySelector("[data-prediction-comparison='bm-05']")).not.toBeNull();
    expect(workers).toBe(0);
  });

  test("direction and shape can be recorded without drawing or entering numbers", async () => {
    await mount();
    await press(panel(stepLawPrompt), "Skip prediction");
    await press(panel(), "Verbal prediction");
    const direction = panel().querySelector<HTMLInputElement>('input[value="increasing"]');
    const shape = panel().querySelector<HTMLInputElement>('input[value="straight"]');
    assert.ok(direction && shape);
    await act(async () => direction.click());
    await act(async () => shape.click());
    await press(panel(), "Record verbal prediction");
    expect(stored()).toEqual({ form: "verbal", directionId: "increasing", shapeId: "straight" });
    expect(container.querySelector("[data-prediction-comparison='bm-05']")).not.toBeNull();
    expect(workers).toBe(0);
  });

  test("a shared draft restores both predictions without a worker and clearing keeps the private original", async () => {
    const original: PredictionChoice = { form: "candidate", candidateId: "square-root-of-steps" };
    const persistence = createLocalPredictPersistence(context);
    installPredictPersistence(persistence);
    persistence.record("bm-05", BM05_GROWTH_PROMPT, original);
    const tape = draftTapeForSettings(BM05_DRAFT_TAPE, { ...example.parameters, seed: "2024" });
    assert.ok(tape);
    const predictions = [
      predictionForLink(stepLawPrompt, { form: "candidate", candidateId: "same-bell-shape" }),
      predictionForLink(BM05_GROWTH_PROMPT, values),
    ];
    window.history.replaceState(
      null,
      "",
      `/lab/bm-05/?tape=${encodeTapePermalink({ ...tape, predictions })}`,
    );
    await mount();
    await until(
      () =>
        panel().getAttribute("data-predict-state") === "revealed" &&
        container.querySelectorAll('[data-overlay-marker="prediction-square"]').length === 3,
    );
    expect(panel(stepLawPrompt).getAttribute("data-predict-state")).toBe("revealed");
    expect(container.querySelector<HTMLInputElement>('input[name="seed"]')?.value).toBe("2024");
    expect(stored()).toEqual(original);
    expect(workers).toBe(0);
    const comparison = container.querySelector<HTMLElement>("[data-prediction-comparison='bm-05']");
    assert.ok(comparison);
    await press(comparison, "Clear comparison");
    expect(stored()).toEqual(original);
    expect(workers).toBe(0);
  });

  test("longer and shorter accepted recordings update the comparison while preserving the original prediction", async () => {
    const fixture = await bm05ReplayFixture();
    const lab = bm05Laboratory(fixture, { hold: (index) => index === 0 });
    try {
      await mount(fixture.example, lab.factory);
      await press(panel(stepLawPrompt), "Skip prediction");
      await recordValues();
      expect(lab.channels.length).toBe(0);
      const comparison = container.querySelector<HTMLElement>(
        "[data-prediction-comparison='bm-05']",
      );
      assert.ok(comparison);
      expect(comparison.textContent).toContain("fewer than two comparison steps");
      const firstSnapshot = comparison.getAttribute("data-snapshot-version");
      await changeSetting("runSteps", "16");
      await press(container, "Apply walk settings");
      const channel = await lab.channel(0);
      await act(async () => channel.result);
      // The new result is real but still held at the transport: only accepted data may replace it.
      expect(comparison.getAttribute("data-snapshot-version")).toBe(firstSnapshot);
      expect(comparison.querySelector("[data-growth-step='16']")).toBeNull();
      expect(stored()).toEqual(values);
      await act(async () => channel.release());
      await until(() => comparison.querySelector("[data-growth-step='16']") !== null);
      expect(comparison.getAttribute("data-snapshot-version")).not.toBe(firstSnapshot);
      expect(comparison.querySelectorAll('[data-overlay-marker="prediction-square"]').length).toBe(
        3,
      );
      expect(stored()).toEqual(values);
      await changeSetting("runSteps", "4");
      await press(container, "Apply walk settings");
      await until(
        () => comparison.textContent?.includes("fewer than two comparison steps") === true,
      );
      expect(comparison.querySelector("[data-predict-overlay]")).toBeNull();
      expect(stored()).toEqual(values);
      await changeSetting("runSteps", "16");
      await press(container, "Apply walk settings");
      await until(() => comparison.querySelector("[data-growth-step='16']") !== null);
      expect(comparison.querySelectorAll('[data-overlay-marker="prediction-square"]').length).toBe(
        3,
      );
      expect(stored()).toEqual(values);
    } finally {
      lab.session.disconnect();
    }
  });

  test("a real ensemble outside the prediction range is identified and its full values remain readable", async () => {
    const fixture = await bm05ReplayFixture();
    const lab = bm05Laboratory(fixture);
    try {
      await mount(fixture.example, lab.factory);
      await press(panel(stepLawPrompt), "Skip prediction");
      await recordValues();
      await changeSetting("runSteps", "16");
      await changeSetting("walkers", "1");
      // This fixed one-walker trial has a final sample mean square above the authored range.
      await changeSetting("seed", "4");
      await press(container, "Apply walk settings");
      await until(() => container.querySelector("[data-growth-step='16']") !== null);
      const comparison = container.querySelector<HTMLElement>(
        "[data-prediction-comparison='bm-05']",
      );
      assert.ok(comparison);
      const select = comparison.querySelector<HTMLSelectElement>("select");
      assert.ok(select);
      const requests = lab.channels.reduce((sum, channel) => sum + channel.requests, 0);
      await change(select, "ensemble");
      const notice = comparison.querySelector("[data-growth-outside-range]");
      expect(notice?.getAttribute("data-growth-outside-range")).toBe("1");
      expect(notice?.textContent).toContain("The plot is clipped to that range");
      const publication = lab.channels.at(-1)?.results.at(-1);
      assert.ok(publication?.result.kind === "accepted");
      const samples = publication.result.data.outputs.find(
        (output) => output.quantityId === "comparisonSampleMsd",
      );
      const model = publication.result.data.outputs.find(
        (output) => output.quantityId === "comparisonModelMsd",
      );
      assert.ok(samples?.status === "value" && typeof samples.value !== "number");
      assert.ok(model?.status === "value" && typeof model.value !== "number");
      const finalSample = samples.value.at(-1);
      const finalModel = model.value.at(-1);
      assert.ok(finalSample !== undefined && finalModel !== undefined);
      expect(finalSample / finalModel).toBeGreaterThan(1.5);
      const cell = comparison.querySelector("[data-growth-step='16'] [data-ensemble-mean-square]");
      expect(Number(cell?.getAttribute("data-ensemble-mean-square"))).toBe(finalSample);
      expect(Number(cell?.textContent)).toBeCloseTo(finalSample * 1e12, 8);
      expect(stored()).toEqual(values);
      expect(lab.channels.reduce((sum, channel) => sum + channel.requests, 0)).toBe(requests);
    } finally {
      lab.session.disconnect();
    }
  });

  test("a verified checkpoint restores both original predictions and clearing preserves a private answer", async () => {
    const { fixture, tape } = await recordedPredictionTape();
    const original: PredictionChoice = { form: "candidate", candidateId: "square-root-of-steps" };
    const persistence = createLocalPredictPersistence(context);
    installPredictPersistence(persistence);
    persistence.record("bm-05", BM05_GROWTH_PROMPT, original);
    window.history.replaceState(null, "", `/lab/bm-05/?tape=${encodeTapePermalink(tape)}`);
    const lab = bm05Laboratory(fixture);
    try {
      await mount(fixture.example, lab.factory);
      await until(() => container.querySelector("[data-worker-tape-link]") !== null);
      expect(lab.channels.length).toBe(0);
      expect(stored()).toEqual(original);
      await press(container, "Restore recorded calculation");
      await until(
        () =>
          container.querySelector("[data-worker-tape-link]")?.getAttribute("data-replay-state") ===
          "restored",
      );
      expect(panel(stepLawPrompt).getAttribute("data-predict-state")).toBe("revealed");
      const comparison = container.querySelector<HTMLElement>(
        "[data-prediction-comparison='bm-05']",
      );
      assert.ok(comparison);
      expect(comparison.querySelectorAll('[data-overlay-marker="prediction-square"]').length).toBe(
        3,
      );
      expect(comparison.querySelector("[data-growth-step='16']")).not.toBeNull();
      expect(stored()).toEqual(original);
      await press(comparison, "Clear comparison");
      expect(stored()).toEqual(original);
    } finally {
      lab.session.disconnect();
    }
  });

  test("checkpoint verification cannot replace predictions entered while its worker result is pending", async () => {
    const { fixture, tape } = await recordedPredictionTape({
      form: "candidate",
      candidateId: "proportional-to-steps",
    });
    window.history.replaceState(null, "", `/lab/bm-05/?tape=${encodeTapePermalink(tape)}`);
    const lab = bm05Laboratory(fixture, { hold: (index) => index === 1 });
    try {
      await mount(fixture.example, lab.factory);
      await until(() => container.querySelector("[data-worker-tape-link]") !== null);
      await act(async () => {
        button(container, "Restore recorded calculation").click();
        await (await lab.channel(1)).result;
      });
      const live = await lab.channel(1);
      const candidate = panel(stepLawPrompt).querySelector<HTMLInputElement>(
        'input[value="two-separate-piles"]',
      );
      assert.ok(candidate);
      await act(async () => candidate.click());
      await recordValues();
      await act(async () => live.release());
      await until(
        () =>
          container.querySelector("[data-worker-tape-link]")?.getAttribute("data-replay-state") ===
          "restored",
      );
      expect(panel(stepLawPrompt).textContent).toContain("Keep two separate piles");
      expect(container.querySelectorAll('[data-overlay-marker="prediction-square"]').length).toBe(
        3,
      );
      expect(stored()).toEqual(values);
    } finally {
      lab.session.disconnect();
    }
  });
});
