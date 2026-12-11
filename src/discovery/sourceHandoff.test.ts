import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { DISCOVERY_PAPERS, type DiscoveryPaper } from "../content/schemas/discovery.ts";
import { BM01_DEFAULTS } from "../experiments/bm01/definition.ts";
import { decodeBm01Settings } from "../experiments/bm01/permalink.ts";
import { LQ08_TAPE } from "../experiments/lq08/tape.ts";
import { ME03_DEFAULTS } from "../experiments/me03/definition.ts";
import { createMe03Session } from "../experiments/me03/session.ts";
import { ME03_TAPE } from "../experiments/me03/tape.ts";
import {
  decodeTapePermalinkInBrowser,
  encodeTapePermalinkInBrowser,
} from "../experiments/permalink/browserCodec.ts";
import {
  captureSynchronousScientificTape,
  restoreSynchronousScientificTape,
} from "../experiments/permalink/synchronousScientificTape.ts";
import type { TapeV2 } from "../experiments/permalink/types.ts";
import { loadWorkerTapeFromUrl } from "../experiments/permalink/workerLink.ts";
import {
  applyWorkerSettings,
  restoreWorkerTape,
} from "../experiments/permalink/workerSessionTape.ts";
import { SR05_TAPE } from "../experiments/sr05/tape.ts";
import { bm01Laboratory, bm01ReplayFixture } from "../testing/bm01ReplayHarness.ts";
import { TestLogger } from "../testing/log/logger.ts";
import { HOST_TRACER_RECORDER } from "../workers/operations/bm01.ts";
import { SOURCE_JUMPS as BROWNIAN_JUMPS } from "./brownian/journeyII.ts";
import { JOURNEY_LABORATORY_NAVIGATION } from "./journeys/laboratoryNavigation.ts";
import { JOURNEY_SOURCE_NAVIGATION } from "./journeys/sourceNavigation.ts";
import { SOURCE_JUMPS as LIGHT_QUANTA_JUMPS } from "./lightQuanta/journeyI.ts";
import { resolveJourneyReturn } from "./links.ts";
import { SOURCE_JUMPS as MASS_ENERGY_JUMPS } from "./massEnergy/journeyIV.ts";
import { SOURCE_JUMPS as RELATIVITY_JUMPS } from "./relativity/journeyIII.ts";
import {
  buildSourceHandoffHref,
  JOURNEY_RECORDING_QUERY_KEY,
  JOURNEY_SOURCE_QUERY_KEY,
  type JourneySourceNavigation,
  MAX_SOURCE_HANDOFF_HREF_LENGTH,
  propagateSourceReturnHref,
  resolveJourneyRecordingReturn,
  resolveSourceReturn,
  sourcePaper,
} from "./sourceHandoff.ts";

const logger = new TestLogger("journey-source-recording-return");
afterAll(() => logger.flush());

function navigation(paper: DiscoveryPaper): JourneySourceNavigation {
  const found = JOURNEY_SOURCE_NAVIGATION.find((item) => item.paper === paper);
  assert(found, `The live ${paper} journey must declare its source navigation.`);
  assert(found.jumps.length > 0, "A source round trip must exercise an actual source jump.");
  return found;
}

const massEnergy = navigation("mass-energy");
const massEnergyJump = massEnergy.jumps[0];
assert(massEnergyJump);
const sourceOwner = createMe03Session("source-handoff-real-me03");
const settings = { ...ME03_DEFAULTS, boundary: "radiation" as const, emittedEnergy: 7.25 };
let recording: TapeV2;
let encoded: string;
let source: URL;

beforeAll(async () => {
  assert(sourceOwner.apply(settings).kind === "accepted");
  const captured = await captureSynchronousScientificTape(ME03_TAPE, sourceOwner);
  assert(captured.kind === "captured", JSON.stringify(captured));
  recording = captured.tape;
  encoded = await encodeTapePermalinkInBrowser(recording, { includePredictions: false });
  const href = buildSourceHandoffHref(massEnergyJump.id, encoded, massEnergy);
  assert(href, "The actual accepted ME03 recording must fit its source address.");
  source = new URL(href, "https://example.test");
});

describe("an accepted laboratory recording survives a source-reading detour", () => {
  test("the returned real ME03 checkpoint restores the changed accepted calculation", async () => {
    const before = sourceOwner.getSnapshot();
    const resolved = await resolveSourceReturn(
      source.search,
      source.pathname,
      JOURNEY_SOURCE_NAVIGATION,
    );
    assert(resolved.kind === "ready");
    expect(source.searchParams.has("tape")).toBe(false);
    expect(source.searchParams.get(JOURNEY_RECORDING_QUERY_KEY)).toBe(encoded);
    expect(resolved.context).toEqual({
      paper: "mass-energy",
      jumpId: massEnergyJump.id,
      recording: encoded,
    });
    expect(resolved.target.sourceHref).toBe(source.pathname + source.search + source.hash);
    const guideReturn = new URL(resolved.target.journeyHref, source.origin);
    expect(guideReturn.pathname).toBe("/discover/mass-energy/");
    expect(guideReturn.hash).toBe("#step-06");
    expect(guideReturn.searchParams.has("tape")).toBe(false);
    const embedded = await resolveJourneyRecordingReturn(
      guideReturn.search,
      guideReturn.pathname,
      massEnergy,
    );
    assert(embedded.kind === "ready");
    expect(embedded.tape).toEqual(recording);
    expect(embedded.context).toEqual(resolved.context);
    const returned = new URL(resolved.target.href, source.origin);
    expect(returned.pathname).toBe("/lab/me-03/");
    expect([...returned.searchParams.keys()]).toEqual(["tape", "journey", "journey-step"]);
    expect(returned.searchParams.get("tape")).toBe(encoded);
    expect(returned.searchParams.get("journey-step")).toBe("step-06");
    const returnedRecording = returned.searchParams.get("tape");
    assert(returnedRecording);
    const decoded = await decodeTapePermalinkInBrowser(returnedRecording);
    assert(decoded.kind === "success");
    expect(decoded.tape).toEqual(recording);
    const receivingOwner = createMe03Session("source-handoff-receiving-me03");
    const restored = await restoreSynchronousScientificTape(
      ME03_TAPE,
      receivingOwner,
      decoded.tape,
    );
    assert(restored.kind === "restored", JSON.stringify(restored));
    expect(receivingOwner.acceptedParameters()).toEqual(settings);
    expect(sourceOwner.getSnapshot()).toBe(before);
    const recaptured = await captureSynchronousScientificTape(ME03_TAPE, receivingOwner);
    assert(recaptured.kind === "captured");
    expect(recaptured.tape.acceptedCheckpoint.digest).toBe(recording.acceptedCheckpoint.digest);
    expect(
      resolveJourneyReturn(returned.search, returned.pathname, JOURNEY_LABORATORY_NAVIGATION)?.href,
    ).toBe("/discover/mass-energy/#step-06");
    logger.log({
      testId: "me03-changed-accepted-round-trip",
      instrumentId: "me-03",
      outcome: "passed",
    });
  });

  for (const [paper, binding] of [
    ["light-quanta", LQ08_TAPE],
    ["special-relativity", SR05_TAPE],
  ] as const) {
    test(`${paper}: every authored source jump retains its actual primary owner's recording`, async () => {
      const guide = navigation(paper);
      const owner = binding.createSession(`source-handoff-${binding.environment.experimentId}`);
      const captured = await captureSynchronousScientificTape(binding, owner);
      assert(captured.kind === "captured", JSON.stringify(captured));
      const saved = await encodeTapePermalinkInBrowser(captured.tape, {
        includePredictions: false,
      });
      for (const jump of guide.jumps) {
        const href = buildSourceHandoffHref(jump.id, saved, guide);
        assert(href);
        const address = new URL(href, source.origin);
        expect(address.pathname).toBe(jump.path);
        expect(address.hash).toBe(`#${jump.anchor}`);
        expect(address.searchParams.has("tape")).toBe(false);
        const resolved = await resolveSourceReturn(
          address.search,
          address.pathname,
          JOURNEY_SOURCE_NAVIGATION,
        );
        assert(resolved.kind === "ready");
        expect(resolved.target.laboratory).toBe(binding.environment.experimentId);
        expect(resolved.context.recording).toBe(saved);
        const guideReturn = new URL(resolved.target.journeyHref, source.origin);
        expect(guideReturn.pathname).toBe(`/discover/${paper}/`);
        expect(guideReturn.hash).toBe("#step-08");
        expect(guideReturn.searchParams.has("tape")).toBe(false);
        const embedded = await resolveJourneyRecordingReturn(
          guideReturn.search,
          guideReturn.pathname,
          guide,
        );
        assert(embedded.kind === "ready");
        expect(embedded.tape).toEqual(captured.tape);
      }
      logger.log({
        testId: `${paper}-all-authored-jumps`,
        instrumentId: binding.environment.experimentId,
        outcome: "passed",
      });
    });
  }

  test("Brownian return preserves a default-sized worker trial's checkpoint and random streams", async () => {
    const fixture = await bm01ReplayFixture();
    const origin = bm01Laboratory(fixture, { recorder: () => HOST_TRACER_RECORDER });
    const receiving = bm01Laboratory(fixture, { recorder: () => HOST_TRACER_RECORDER });
    try {
      const parameters = { ...BM01_DEFAULTS, seed: "9007199254740993" };
      assert((await applyWorkerSettings(origin.session, parameters)).kind === "restored");
      const accepted = origin.session.getSnapshot().accepted;
      assert(accepted && origin.binding.capture);
      const captured = await origin.binding.capture(origin.session, accepted);
      assert(captured.kind === "captured", JSON.stringify(captured));
      const saved = await encodeTapePermalinkInBrowser(captured.tape, {
        includePredictions: false,
      });
      const guide = navigation("brownian-motion");
      for (const jump of guide.jumps) {
        const href = buildSourceHandoffHref(jump.id, saved, guide);
        assert(href, "The real Brownian checkpoint must fit its source address.");
        const address = new URL(href, source.origin);
        const resolved = await resolveSourceReturn(
          address.search,
          address.pathname,
          JOURNEY_SOURCE_NAVIGATION,
        );
        assert(resolved.kind === "ready");
        expect(resolved.target.laboratory).toBe("bm-01");
        expect(resolved.context.recording).toBe(saved);
        const guideReturn = new URL(resolved.target.journeyHref, source.origin);
        expect(guideReturn.pathname).toBe("/discover/brownian-motion/");
        expect(guideReturn.hash).toBe("#step-06");
        expect(guideReturn.searchParams.has("tape")).toBe(false);
        const embedded = await resolveJourneyRecordingReturn(
          guideReturn.search,
          guideReturn.pathname,
          guide,
        );
        assert(embedded.kind === "ready");
        expect(embedded.tape).toEqual(captured.tape);
        // The source reading's independently owned inline tracer still sees no lab input.
        expect(decodeBm01Settings(address.search)).toEqual({ kind: "absent" });
        expect(await loadWorkerTapeFromUrl(origin.binding, address.href)).toEqual({
          kind: "absent",
        });
      }
      const decoded = await decodeTapePermalinkInBrowser(saved);
      assert(decoded.kind === "success");
      assert(
        (await restoreWorkerTape(receiving.binding, receiving.session, decoded.tape)).kind ===
          "restored",
      );
      expect(receiving.session.acceptedParameters()).toEqual(parameters);
      expect(receiving.session.acceptedPublication?.()?.recordingCheckpoint).toEqual(
        origin.session.acceptedPublication?.()?.recordingCheckpoint,
      );
      expect(decoded.tape.acceptedCheckpoint.scientificState).toEqual(
        captured.tape.acceptedCheckpoint.scientificState,
      );
      logger.log({
        testId: "bm01-worker-checkpoint-round-trip",
        instrumentId: "bm-01",
        outcome: "passed",
      });
    } finally {
      origin.session.disconnect();
      receiving.session.disconnect();
    }
  });

  test("the same admitted recording can cross the source paper's reading faces", async () => {
    for (const pathname of [
      "/papers/mass-energy/",
      "/papers/mass-energy/view/german/",
      "/papers/mass-energy/view/english/",
      "/papers/mass-energy/view/split/",
    ]) {
      const result = await resolveSourceReturn(source.search, pathname, JOURNEY_SOURCE_NAVIGATION);
      assert(result.kind === "ready");
      expect(result.context.recording).toBe(encoded);
      expect(result.target.sourceHref).toBe(source.pathname + source.search + source.hash);
    }
  });

  test("ordinary reader queries do not imply a saved laboratory", async () => {
    for (const search of ["", "?tape=reader-owned-recording", "?face=german&open=term:energy"]) {
      expect(await resolveSourceReturn(search, source.pathname, JOURNEY_SOURCE_NAVIGATION)).toEqual(
        { kind: "none" },
      );
    }
  });

  test("incomplete, repeated and malformed reserved metadata is refused", async () => {
    const bad: string[] = [
      "?journey=mass-energy",
      `?journey-source=${massEnergyJump.id}`,
      "?journey-recording=abc",
      `${source.search}&journey=mass-energy`,
      `${source.search}&journey-source=${massEnergyJump.id}`,
      `${source.search}&journey-recording=${encoded}`,
    ];
    for (const [key, value] of [
      ["journey", "unknown-paper"],
      [JOURNEY_SOURCE_QUERY_KEY, "unknown-jump"],
      [JOURNEY_SOURCE_QUERY_KEY, ""],
      [JOURNEY_RECORDING_QUERY_KEY, ""],
      [JOURNEY_RECORDING_QUERY_KEY, "not*a*tape"],
      [JOURNEY_RECORDING_QUERY_KEY, "not-a-compressed-recording"],
    ] as const) {
      const query = new URLSearchParams(source.search);
      query.set(key, value);
      bad.push(`?${query}`);
    }
    bad.push(source.search.replace("journey=mass-energy", "journey=%FF"));
    for (const search of bad) {
      expect(
        (await resolveSourceReturn(search, source.pathname, JOURNEY_SOURCE_NAVIGATION)).kind,
      ).toBe("invalid");
      expect(
        (await resolveJourneyRecordingReturn(search, "/discover/mass-energy/", massEnergy)).kind,
      ).toBe("invalid");
    }
  });

  test("another source paper or another laboratory's recording is never admitted", async () => {
    for (const path of ["/papers/brownian-motion/", "/lab/me-03/", "/discover/mass-energy/"])
      expect((await resolveSourceReturn(source.search, path, JOURNEY_SOURCE_NAVIGATION)).kind).toBe(
        "invalid",
      );
    const other = navigation("brownian-motion");
    const otherJump = other.jumps[0];
    assert(otherJump);
    const forged = buildSourceHandoffHref(otherJump.id, encoded, other);
    assert(forged);
    const address = new URL(forged, source.origin);
    expect(
      (await resolveSourceReturn(address.search, address.pathname, JOURNEY_SOURCE_NAVIGATION)).kind,
    ).toBe("invalid");
    expect(
      (await resolveSourceReturn(source.search, source.pathname, [massEnergy, massEnergy])).kind,
    ).toBe("invalid");
  });

  test("private prediction text is stripped before sharing and refused if present on arrival", async () => {
    const privateTape: TapeV2 = {
      ...recording,
      predictions: [
        {
          promptId: "prediction-mass-ledger",
          form: "verbal",
          payload: { choiceIndex: 0, choiceText: "My private prediction stays in this notebook." },
        },
      ],
    };
    const stripped = await encodeTapePermalinkInBrowser(privateTape, { includePredictions: false });
    const decoded = await decodeTapePermalinkInBrowser(stripped);
    assert(decoded.kind === "success");
    expect(decoded.tape.predictions).toBeUndefined();
    expect(decoded.tape).toEqual(recording);
    const included = await encodeTapePermalinkInBrowser(privateTape, { includePredictions: true });
    for (const [saved, expected] of [
      [stripped, "ready"],
      [included, "invalid"],
    ] as const) {
      const href = buildSourceHandoffHref(massEnergyJump.id, saved, massEnergy);
      assert(href);
      const address = new URL(href, source.origin);
      expect(
        (await resolveSourceReturn(address.search, address.pathname, JOURNEY_SOURCE_NAVIGATION))
          .kind,
      ).toBe(expected);
      expect(
        (await resolveJourneyRecordingReturn(address.search, "/discover/mass-energy/", massEnergy))
          .kind,
      ).toBe(expected);
    }
  });

  test("guide admission requires the exact guide route and leaves ordinary embedded tape URLs alone", async () => {
    for (const path of ["/discover/mass-energy", "/discover/mass-energy/"])
      expect((await resolveJourneyRecordingReturn(source.search, path, massEnergy)).kind).toBe(
        "ready",
      );
    for (const path of [
      "/discover/light-quanta/",
      "/discover/mass-energy/other/",
      "/discover/mass-energy/../light-quanta/",
      "/papers/mass-energy/",
      "/lab/me-03/",
    ])
      expect((await resolveJourneyRecordingReturn(source.search, path, massEnergy)).kind).toBe(
        "invalid",
      );
    for (const search of ["", "?tape=another-instrument-recording", "?detail=3"])
      expect(
        await resolveJourneyRecordingReturn(search, "/discover/mass-energy/", massEnergy),
      ).toEqual({ kind: "none" });
    const other = navigation("light-quanta");
    const otherJump = other.jumps[0];
    assert(otherJump);
    const wrongOwner = new URLSearchParams({
      journey: "light-quanta",
      "journey-source": otherJump.id,
      "journey-recording": encoded,
    });
    expect(
      (await resolveJourneyRecordingReturn(wrongOwner.toString(), "/discover/light-quanta/", other))
        .kind,
    ).toBe("invalid");
  });

  test("the complete source address and incoming query respect the 2048-character budget", async () => {
    const short = buildSourceHandoffHref(massEnergyJump.id, "A", massEnergy);
    assert(short);
    const capacity = MAX_SOURCE_HANDOFF_HREF_LENGTH - short.length + 1;
    expect(
      buildSourceHandoffHref(massEnergyJump.id, "A".repeat(capacity), massEnergy)?.length,
    ).toBe(MAX_SOURCE_HANDOFF_HREF_LENGTH);
    expect(
      buildSourceHandoffHref(massEnergyJump.id, "A".repeat(capacity + 1), massEnergy),
    ).toBeNull();
    const prefix = `${source.search}&reader-note=`;
    const bounded =
      prefix + "a".repeat(MAX_SOURCE_HANDOFF_HREF_LENGTH - source.pathname.length - prefix.length);
    expect(
      (await resolveSourceReturn(bounded, source.pathname, JOURNEY_SOURCE_NAVIGATION)).kind,
    ).toBe("ready");
    expect(
      (await resolveSourceReturn(`${bounded}a`, source.pathname, JOURNEY_SOURCE_NAVIGATION)).kind,
    ).toBe("invalid");
    const guidePath = "/discover/mass-energy/";
    const boundedGuide =
      prefix + "a".repeat(MAX_SOURCE_HANDOFF_HREF_LENGTH - guidePath.length - prefix.length);
    const admitted = await resolveJourneyRecordingReturn(boundedGuide, guidePath, massEnergy);
    assert(admitted.kind === "ready");
    expect(admitted.target.journeyHref.length).toBeLessThanOrEqual(MAX_SOURCE_HANDOFF_HREF_LENGTH);
    expect(
      (await resolveJourneyRecordingReturn(`${boundedGuide}a`, guidePath, massEnergy)).kind,
    ).toBe("invalid");
  });
});

describe("source navigation remains scoped to its declared paper", () => {
  test("the registry projects every actual authored jump and admits each WorldCheck return", () => {
    const authored = {
      "brownian-motion": BROWNIAN_JUMPS,
      "light-quanta": LIGHT_QUANTA_JUMPS,
      "special-relativity": RELATIVITY_JUMPS,
      "mass-energy": MASS_ENERGY_JUMPS,
    };
    for (const paper of DISCOVERY_PAPERS) {
      const guide = navigation(paper);
      expect(guide.jumps).toEqual(
        authored[paper].map((jump) => ({
          id: jump.id,
          path: `/papers/${jump.paperId}/${jump.section ? `${jump.section}/` : ""}`,
          anchor: jump.targetAnchor,
          label: jump.label,
        })),
      );
      const returned = resolveJourneyReturn(
        `?journey=${paper}&journey-step=${guide.step}`,
        `/lab/${guide.laboratory}/`,
        JOURNEY_LABORATORY_NAVIGATION,
      );
      expect(returned?.href).toBe(`/discover/${paper}/#${guide.step}`);
      logger.log({
        testId: `${paper}-world-check-address`,
        instrumentId: guide.laboratory,
        outcome: "passed",
      });
    }
  });

  test("unknown jumps, conflicting declarations and nonlocal source addresses cannot be constructed", () => {
    const jump = massEnergyJump;
    expect(buildSourceHandoffHref("unknown", encoded, massEnergy)).toBeNull();
    expect(buildSourceHandoffHref(jump.id, "invalid/tape", massEnergy)).toBeNull();
    expect(
      buildSourceHandoffHref(jump.id, encoded, { ...massEnergy, jumps: [jump, jump] }),
    ).toBeNull();
    for (const path of [
      "https://example.test/papers/mass-energy/",
      "//example.test/papers/mass-energy/",
      "/papers/mass-energy/../brownian-motion/",
      "/papers/mass-energy/%2e%2e/",
      "/papers/brownian-motion/",
    ])
      expect(
        buildSourceHandoffHref(jump.id, encoded, { ...massEnergy, jumps: [{ ...jump, path }] }),
      ).toBeNull();
    expect(sourcePaper("/papers/mass-energy/view/german/")).toBe("mass-energy");
    expect(sourcePaper("/papers/unknown/view/german/")).toBeNull();
  });

  test("reading-face links keep existing query and fragment bytes including the reader's tape", async () => {
    const resolved = await resolveSourceReturn(
      source.search,
      source.pathname,
      JOURNEY_SOURCE_NAVIGATION,
    );
    assert(resolved.kind === "ready");
    const destination =
      "/papers/mass-energy/view/german/?open=term%3Amass&label=two%20pulses&tape=reader%2Btape#s1-p2%3Aprinted";
    const carried = propagateSourceReturnHref(
      destination,
      resolved.context,
      JOURNEY_SOURCE_NAVIGATION,
    );
    assert(carried);
    expect(
      carried.startsWith(`${destination.slice(0, destination.indexOf("#"))}&journey=mass-energy&`),
    ).toBe(true);
    expect(carried.endsWith("#s1-p2%3Aprinted")).toBe(true);
    const address = new URL(carried, source.origin);
    expect(address.searchParams.get("tape")).toBe("reader+tape");
    expect(address.searchParams.get(JOURNEY_RECORDING_QUERY_KEY)).toBe(encoded);
    expect(
      (await resolveSourceReturn(address.search, address.pathname, JOURNEY_SOURCE_NAVIGATION)).kind,
    ).toBe("ready");
    expect(propagateSourceReturnHref(carried, resolved.context, JOURNEY_SOURCE_NAVIGATION)).toBe(
      carried,
    );
  });

  test("missing fields append without changing matching metadata or empty-query delimiters", async () => {
    const resolved = await resolveSourceReturn(
      source.search,
      source.pathname,
      JOURNEY_SOURCE_NAVIGATION,
    );
    assert(resolved.kind === "ready");
    for (const href of [
      "/papers/mass-energy/view/english/#s1-p2",
      "/papers/mass-energy/view/english/?#s1-p2",
      "/papers/mass-energy/view/english/?journey=mass-energy&#s1-p2",
    ]) {
      const carried = propagateSourceReturnHref(href, resolved.context, JOURNEY_SOURCE_NAVIGATION);
      assert(carried);
      const address = new URL(carried, source.origin);
      expect(address.searchParams.getAll("journey")).toEqual(["mass-energy"]);
      expect(address.searchParams.getAll(JOURNEY_SOURCE_QUERY_KEY)).toEqual([
        resolved.context.jumpId,
      ]);
      expect(address.hash).toBe("#s1-p2");
      expect(
        (await resolveSourceReturn(address.search, address.pathname, JOURNEY_SOURCE_NAVIGATION))
          .kind,
      ).toBe("ready");
    }
  });

  test("foreign papers, conflicting metadata and oversized destinations are left alone", async () => {
    const resolved = await resolveSourceReturn(
      source.search,
      source.pathname,
      JOURNEY_SOURCE_NAVIGATION,
    );
    assert(resolved.kind === "ready");
    const destinations = [
      "/papers/brownian-motion/",
      "/lab/me-03/",
      "https://example.test/papers/mass-energy/",
      "//example.test/papers/mass-energy/",
      "/papers/mass-energy/../brownian-motion/",
      "/papers/mass-energy/\\view/german/",
      "/papers/mass-energy/?journey=brownian-motion",
      "/papers/mass-energy/?journey=mass-energy&journey=mass-energy",
      "/papers/mass-energy/?journey-source=some-other-jump",
      "/papers/mass-energy/?journey-recording=other-tape",
      `/papers/mass-energy/?note=${"x".repeat(MAX_SOURCE_HANDOFF_HREF_LENGTH - 70)}#s1-p2`,
    ];
    for (const destination of destinations)
      expect(
        propagateSourceReturnHref(destination, resolved.context, JOURNEY_SOURCE_NAVIGATION),
      ).toBeNull();
  });
});
