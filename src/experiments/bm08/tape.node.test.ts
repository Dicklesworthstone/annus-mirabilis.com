import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { evaluatorSources } from "../../../scripts/generate-observation.mjs";
import { BM08_DEFAULTS } from "./definition.ts";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseYaml } from "../../content/provenance/yaml.ts";
import { loadWalkthroughCatalogue } from "../../content/walkthroughs.ts";
import { bm08Laboratory, bm08ReplayFixture } from "../../testing/bm08ReplayHarness.ts";
import { decodeTapePermalink, encodeTapePermalink } from "../permalink/codec.ts";
import { restoreWorkerTape } from "../permalink/workerSessionTape.ts";
import { validateControlTape } from "../tapes/schema.ts";

// Exact host arithmetic belongs to the declared Node/V8 lane; Bun records runtime-local trials.
const sourceHash = createHash("sha256");
for (const [path, source] of await evaluatorSources())
  sourceHash.update(path + "\0" + Buffer.byteLength(source) + "\0").update(source);
const sourceDigest = "source:sha256:" + sourceHash.digest("hex");
const authoredCameraRecord = validateControlTape(
  parseYaml(
    readFileSync(
      new URL("../../../content/experiments/tapes/bm-08-camera-bias-2026-12-09.yaml", import.meta.url),
      "utf8",
    ),
  ),
);

test("the authored camera exercise identifies its complete current evaluator source", () => {
  assert.equal(
    authoredCameraRecord.modelIdentity.artifactDigest,
    sourceDigest.replace(/^source:/, "host:"),
  );
  assert.equal(authoredCameraRecord.mode, "bm-08:default");
  assert.equal(authoredCameraRecord.constantSetId, "modern-si-2019");
  assert.equal(authoredCameraRecord.allocationId, "bm-08.latent.v1");
  assert.match(authoredCameraRecord.description ?? "", /synthetic/);
  assert.deepEqual(
    Object.keys(authoredCameraRecord.initialConditions).sort(),
    Object.keys(BM08_DEFAULTS).sort(),
  );
});

test("all three authored camera checkpoints restore their exact observations under the recorded V8 owner", async () => {
  const fixture = await bm08ReplayFixture();
  const lab = bm08Laboratory(fixture);
  const { walkthroughs } = loadWalkthroughCatalogue();
  const walkthrough = walkthroughs.find((entry) => entry.tapeId === authoredCameraRecord.tapeId);
  assert.ok(walkthrough);
  assert.equal(walkthrough.checkpoints.length, 3);
  try {
    const original = readFileSync(
      new URL("../../../content/experiments/tapes/camera-bias.yaml", import.meta.url),
    );
    assert.equal(createHash("sha256").update(original).digest("hex"),
      "b2a85da8b9921908cb40343d078a60db9af164c2eabe4a84315605075f50426e");
    const archived = walkthroughs.find((entry) => entry.tapeId === "camera-bias");
    const oldStop = archived?.checkpoints.at(-1)?.tape;
    assert.ok(oldStop);
    const before = lab.session.getSnapshot().accepted;
    const old = await restoreWorkerTape(lab.binding, lab.session, oldStop);
    assert.equal(old.kind, "not-restored");
    assert.equal(lab.session.getSnapshot().accepted, before);
    assert.equal(lab.channels.length, 0);
    let physicalRecording: string | undefined;
    const observedPositions = new Map<number, Float64Array>();
    for (const checkpoint of [...walkthrough.checkpoints, walkthrough.checkpoints[0]!]) {
      assert.ok(checkpoint.tape);
      const encoded = encodeTapePermalink(checkpoint.tape);
      assert.ok(`/lab/bm-08/?tape=${encoded}`.length <= 2048);
      const decoded = decodeTapePermalink(encoded);
      assert.equal(decoded.kind, "success");
      const outcome = await restoreWorkerTape(lab.binding, lab.session, decoded.tape);
      assert.equal(outcome.kind, "restored", JSON.stringify(outcome));
      const accepted = lab.session.getSnapshot().accepted;
      assert.ok(accepted);
      const index = checkpoint.actionIndex;
      const display = authoredCameraRecord.checkpoints.find((row) => row.actionIndex === index)?.expectedDisplayValues;
      assert.ok(display);
      assert.deepEqual(display.map((row) => row.outputId), ["naiveExpectation", "naiveD", "covarianceD"]);
      for (const expected of display) {
        const actual = accepted.outputs.find((row) => row.quantityId === expected.outputId);
        assert.ok(actual?.status === "value");
        assert.equal(actual.value, expected.value);
        assert.equal(actual.unit, expected.unit);
        assert.equal(expected.constantSetId, decoded.tape.constantSetId);
      }
      const status = (id: string) => accepted.outputs.find((row) => row.quantityId === id)?.status;
      assert.equal(status("naiveInterval"), index === 0 ? "value" : "not-applicable");
      assert.equal(status("pairInterval"), "value");
      const publication = lab.session.acceptedPublication?.();
      assert.ok(publication);
      const recording = publication.recordingCheckpoint?.digest;
      assert.ok(recording);
      if (physicalRecording) assert.equal(recording, physicalRecording);
      physicalRecording = recording;
      const positions = publication.outputs.find((row) => row.quantityId === "positions");
      assert.ok(positions?.status === "value" && positions.value instanceof Float64Array);
      const earlier = observedPositions.get(index);
      if (earlier) assert.deepEqual(positions.value, earlier);
      else {
        for (const other of observedPositions.values()) assert.notDeepEqual(positions.value, other);
        observedPositions.set(index, positions.value.slice());
      }
    }
  } finally {
    lab.session.disconnect();
  }
});
