import { describe, expect, test } from "bun:test";
import { createStorageContext } from "../platform/storage/store.ts";
import { encodeJourneyPlace, journeyPlaceKey, readJourneyPlace } from "./journeyPlace.ts";
import {
  clearJourneyChoice,
  JOURNEY_STORAGE_NAMESPACE as KEY,
  readJourneyState,
  retryJourneyChoices,
  saveJourneyChoice,
} from "./journeyStorage.ts";
import { JOURNEY_PLACE_MANIFESTS } from "./journeys/placeManifests.ts";
import { REAL_JOURNEYS } from "./journeys/realJourneys.ts";

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
    clear: () => values.clear(),
    key: (index) => [...values.keys()][index] ?? null,
  };
}
const first = JOURNEY_PLACE_MANIFESTS[0];
const second = JOURNEY_PLACE_MANIFESTS[1];
if (!first || !second) throw new Error("Two real journeys are required");
const manifest = first;
const other = second;
const one = manifest.stages[0];
const two = manifest.stages[1];
if (!one || !two) throw new Error("Two authored stages are required");
const oneValue = encodeJourneyPlace(manifest, one.id);
const twoValue = encodeJourneyPlace(manifest, two.id);
if (!oneValue || !twoValue) throw new Error("Authored stages must be saveable");
const initialValue = oneValue;
const nextValue = twoValue;
const key = journeyPlaceKey(manifest.paper);

describe("returnable places in the actual discovery journeys", () => {
  test("all four current guides expose their actual stage ids, titles and questions", () => {
    expect(JOURNEY_PLACE_MANIFESTS.map((item) => item.paper).sort()).toEqual([
      "brownian-motion",
      "light-quanta",
      "mass-energy",
      "special-relativity",
    ]);
    const forkIds = REAL_JOURNEYS.flatMap((journey) => journey.forks.map((fork) => fork.id));
    for (const guide of JOURNEY_PLACE_MANIFESTS) {
      const journey = REAL_JOURNEYS.find((item) => item.paper === guide.paper);
      expect(guide.revision).toBe(String(journey?.revision));
      expect(guide.stages).toEqual(
        journey?.stages.map(({ id, title, question }) => ({ id, title, question })),
      );
      expect(guide.stages.length).toBeGreaterThan(0);
      expect(forkIds).not.toContain(journeyPlaceKey(guide.paper));
      for (const stage of guide.stages) {
        const raw = encodeJourneyPlace(guide, stage.id);
        if (!raw) throw new Error("A current stage must have a portable place");
        const place = readJourneyPlace(raw, guide);
        expect(place).toEqual({
          kind: "available",
          stage,
          href: `/discover/${guide.paper}/#${stage.id}`,
        });
        expect(raw.length).toBeLessThanOrEqual(256);
      }
    }
  });

  test("old revisions, missing steps and hostile imported values never acquire current links", () => {
    expect(readJourneyPlace(undefined, manifest)).toEqual({ kind: "empty" });
    expect(readJourneyPlace(JSON.stringify([1, "older-revision", one.id]), manifest)).toEqual({
      kind: "stale",
      reason: "revision",
    });
    expect(
      readJourneyPlace(JSON.stringify([1, manifest.revision, "step-missing"]), manifest),
    ).toEqual({ kind: "stale", reason: "stage" });
    for (const raw of [
      "broken",
      "null",
      "{}",
      "[]",
      JSON.stringify([2, manifest.revision, one.id]),
      JSON.stringify([1, manifest.revision, "../external"]),
      JSON.stringify([1, manifest.revision, "step-01#note"]),
      JSON.stringify([1, manifest.revision, one.id, "private text"]),
      "x".repeat(257),
    ]) {
      expect(readJourneyPlace(raw, manifest)).toEqual({ kind: "stale", reason: "invalid" });
    }
    expect(encodeJourneyPlace(manifest, "step-missing")).toBeNull();
    expect(encodeJourneyPlace({ ...manifest, revision: "bad revision" }, one.id)).toBeNull();
  });

  test("v1 exports retain every fork and other route when one place changes or is cleared", () => {
    const storage = memoryStorage();
    const otherStage = other.stages[0];
    if (!otherStage) throw new Error("Missing second journey stage");
    const otherValue = encodeJourneyPlace(other, otherStage.id);
    if (!otherValue) throw new Error("Missing second journey place");
    const unrelated = {
      "fork-existing": "branch-existing",
      "unknown-future-choice": "keep-me",
      [journeyPlaceKey(other.paper)]: otherValue,
    };
    storage.setItem(KEY, JSON.stringify({ schemaVersion: 1, choices: unrelated }));
    const ctx = createStorageContext({ getStorage: () => storage });
    expect(saveJourneyChoice(ctx, key, initialValue).status).toBe("ok");
    expect(saveJourneyChoice(ctx, key, nextValue).status).toBe("ok");
    const exported = JSON.parse(storage.getItem(KEY) ?? "null");
    expect(exported).toEqual({ schemaVersion: 1, choices: { ...unrelated, [key]: nextValue } });
    const reloaded = createStorageContext({ getStorage: () => storage });
    expect(readJourneyPlace(readJourneyState(reloaded).value?.choices[key], manifest).kind).toBe(
      "available",
    );
    expect(clearJourneyChoice(reloaded, key).status).toBe("ok");
    expect(JSON.parse(storage.getItem(KEY) ?? "null")).toEqual({
      schemaVersion: 1,
      choices: unrelated,
    });
  });

  test("a pending place cannot overwrite another tab; an explicit choice preserves its other edits", () => {
    const storage = memoryStorage();
    storage.setItem(KEY, JSON.stringify({ schemaVersion: 1, choices: { [key]: initialValue } }));
    let available = true;
    const ctx = createStorageContext({
      getStorage: () => {
        if (!available) throw new DOMException("Blocked", "SecurityError");
        return storage;
      },
    });
    readJourneyState(ctx);
    available = false;
    expect(saveJourneyChoice(ctx, key, nextValue).status).toBe("unavailable");
    const elsewhere = JSON.stringify({
      schemaVersion: 1,
      choices: { [key]: JSON.stringify([1, "elsewhere", one.id]), "fork-other-tab": "branch-b" },
    });
    storage.setItem(KEY, elsewhere);
    available = true;
    expect(readJourneyState(ctx).conflicts).toContain(key);
    expect(retryJourneyChoices(ctx).status).toBe("conflict");
    expect(storage.getItem(KEY)).toBe(elsewhere);
    expect(saveJourneyChoice(ctx, key, nextValue).status).toBe("ok");
    expect(JSON.parse(storage.getItem(KEY) ?? "null").choices).toEqual({
      [key]: nextValue,
      "fork-other-tab": "branch-b",
    });
  });
});
