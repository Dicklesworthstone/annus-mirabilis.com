import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createContainer, installDom, removeContainer, uninstallDom } from "../testing/reactDom.ts";
import { AuthoredJourneyStage } from "./AuthoredJourneyStage.tsx";
import { Fork } from "./Fork.tsx";
import { ResumeJourneyPlace } from "./JourneyPlaceControls.tsx";
import { encodeJourneyPlace, journeyPlaceKey } from "./journeyPlace.ts";
import { JOURNEY_STORAGE_NAMESPACE as KEY } from "./journeyStorage.ts";
import { JourneyNotebook } from "./journeys/JourneyNotebook.tsx";
import { JOURNEY_PLACE_MANIFESTS } from "./journeys/placeManifests.ts";
import { REAL_JOURNEYS } from "./journeys/realJourneys.ts";
import { RouteMap } from "./RouteMap.tsx";

const guide = JOURNEY_PLACE_MANIFESTS.find((item) => item.paper === "light-quanta");
const journey = REAL_JOURNEYS.find((item) => item.paper === "light-quanta");
const stage1 = journey?.stages[0],
  stage2 = journey?.stages[1],
  fork0 = journey?.forks[0];
if (!guide || !journey || !stage1 || !stage2 || !fork0)
  throw new Error("This interaction requires a real guide, two stages and a fork");
const manifest = guide,
  first = stage1,
  second = stage2,
  fork = fork0;
const key = journeyPlaceKey(manifest.paper);
const firstPlace = encodeJourneyPlace(manifest, first.id);
const secondPlace = encodeJourneyPlace(manifest, second.id);
if (!firstPlace || !secondPlace) throw new Error("Current stages require portable places");
const initialValue = firstPlace,
  nextValue = secondPlace;

describe("saved Discovery places on the actual stage and route components", () => {
  let container: HTMLElement;
  let root: ReturnType<typeof createRoot>;
  beforeEach(async () => {
    await installDom();
    window.localStorage.clear();
    window.history.replaceState(null, "", "/discover/light-quanta/#shelf");
    container = createContainer();
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    removeContainer(container);
    await uninstallDom();
  });
  async function mount() {
    await act(async () =>
      root.render(
        <JourneyNotebook paper={manifest.paper}>
          <RouteMap slug={manifest.paper} />
          <AuthoredJourneyStage stage={first} shelf={[]} />
          <AuthoredJourneyStage stage={second} shelf={[]} />
          <Fork fork={fork} />
          <div data-index-preview>
            <ResumeJourneyPlace manifest={manifest} />
          </div>
        </JourneyNotebook>,
      ),
    );
  }
  function q<T extends HTMLElement = HTMLElement>(selector: string): T {
    const item = container.querySelector<T>(selector);
    if (!item) throw new Error(`Missing rendered control: ${selector}`);
    return item;
  }
  async function click(item: HTMLElement) {
    await act(async () => item.click());
  }
  async function save(stage: string) {
    await click(q(`[data-journey-place-step="${stage}"] button`));
  }
  function saved() {
    return JSON.parse(window.localStorage.getItem(KEY) ?? "null");
  }
  function summaries() {
    return [...container.querySelectorAll<HTMLElement>("[data-journey-place]")];
  }
  function action(name: string): HTMLButtonElement {
    const button = [...q(".route-map").querySelectorAll<HTMLButtonElement>("button")].find(
      (item) => item.textContent?.trim() === name,
    );
    if (!button) throw new Error(`Missing saved-place action: ${name}`);
    return button;
  }

  test("arrival saves nothing, and each authored step has an ordinary bookmarkable link", async () => {
    await mount();
    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(summaries()).toHaveLength(0);
    for (const stage of [first, second]) {
      const link = q<HTMLAnchorElement>(`[data-journey-place-step="${stage.id}"] a`);
      expect(link.getAttribute("href")).toBe(`/discover/light-quanta/#${stage.id}`);
      expect(q(`#${stage.id}`).tabIndex).toBe(-1);
    }
    expect(window.location.hash).toBe("#shelf");
  });

  test("separate islands update immediately from stage one to two, preserve the question, and restore after remount", async () => {
    await mount();
    await save(first.id);
    expect(saved().choices[key]).toBe(initialValue);
    await save(second.id);
    expect(saved().choices[key]).toBe(nextValue);
    expect(q(`[data-journey-place-step="${first.id}"]`).hasAttribute("data-saved")).toBe(false);
    expect(q(`[data-journey-place-step="${second.id}"]`).dataset.saved).toBe("true");
    expect(summaries()).toHaveLength(2);
    for (const summary of summaries()) {
      expect(summary.querySelector("a")?.getAttribute("href")).toBe(
        `/discover/light-quanta/#${second.id}`,
      );
      expect(summary.textContent).toContain(second.title);
      expect(summary.textContent).toContain(second.question);
      expect(summary.textContent).not.toContain("Another tab");
    }
    expect(window.location.hash).toBe("#shelf");
    await act(async () => root.render(null));
    await mount();
    expect(q(`[data-journey-place-step="${second.id}"]`).dataset.saved).toBe("true");
    expect(q(".route-map").textContent).toContain("The question at this step:");
    expect(window.location.hash).toBe("#shelf");
    await click(q<HTMLAnchorElement>(".route-map [data-journey-place] a"));
    await new Promise<number>((resolve) => window.requestAnimationFrame(resolve));
    expect(document.activeElement?.id).toBe(second.id);
  });

  test("clearing one route preserves its forks and other routes, with focus returned to the summary", async () => {
    const other = JOURNEY_PLACE_MANIFESTS.find((item) => item.paper === "mass-energy");
    const step = other?.stages[0];
    if (!other || !step) throw new Error("Missing second real route");
    const unrelated = {
      [fork.id]: fork.branches[0]?.id,
      [journeyPlaceKey(other.paper)]: encodeJourneyPlace(other, step.id),
    };
    window.localStorage.setItem(
      KEY,
      JSON.stringify({ schemaVersion: 1, choices: { ...unrelated, [key]: initialValue } }),
    );
    await mount();
    const summary = q(".route-map [data-journey-place]");
    await click(action("Clear this route's saved place"));
    expect(saved().choices).toEqual(unrelated);
    expect(summary.textContent).toContain("Cleared this route's saved place");
    expect(document.activeElement).toBe(summary);
    expect(q(`[data-journey-place-step="${first.id}"]`).hasAttribute("data-saved")).toBe(false);
  });

  test("stale revisions remain untouched and do not turn into links under reused step IDs", async () => {
    const earlier = JSON.stringify({
      schemaVersion: 1,
      choices: {
        [key]: JSON.stringify([1, "previous-revision", first.id]),
        [fork.id]: fork.branches[0]?.id,
      },
    });
    window.localStorage.setItem(KEY, earlier);
    await mount();
    for (const summary of summaries()) {
      expect(summary.textContent).toContain("earlier version");
      expect(summary.querySelector("a")).toBeNull();
    }
    expect(window.localStorage.getItem(KEY)).toBe(earlier);
    expect(window.location.hash).toBe("#shelf");
    await save(second.id);
    expect(saved().choices[key]).toBe(nextValue);
    expect(saved().choices[fork.id]).toBe(fork.branches[0]?.id);
  });

  test("unrecognized imported places are preserved until an explicit clear", async () => {
    const earlier = JSON.stringify({
      schemaVersion: 1,
      choices: { [key]: "https://untrusted.invalid/private", "keep-other": "value" },
    });
    window.localStorage.setItem(KEY, earlier);
    await mount();
    expect(q(".route-map [data-journey-place]").textContent).toContain("could not be read");
    expect(q(".route-map [data-journey-place]").querySelector("a")).toBeNull();
    expect(window.localStorage.getItem(KEY)).toBe(earlier);
    await click(action("Clear this route's saved place"));
    expect(saved().choices).toEqual({ "keep-other": "value" });
  });

  test("blocked storage shares pending stage and fork choices; one retry saves them together", async () => {
    const storage = window.localStorage;
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
    await mount();
    await save(first.id);
    await save(second.id);
    await click(q<HTMLInputElement>(`[data-journey-choice="${fork.id}"] input`));
    expect(q(`[data-journey-place-step="${first.id}"]`).hasAttribute("data-saved")).toBe(false);
    expect(q(`[data-journey-place-step="${second.id}"]`).dataset.saved).toBe("true");
    expect(q(".route-map [data-journey-place]").textContent).toContain(
      "only while this page is open",
    );
    expect(q(".route-map [data-journey-place]").textContent).not.toContain("Another tab");
    expect(storage.getItem(KEY)).toBeNull();
    Object.defineProperty(window, "localStorage", { configurable: true, value: storage });
    await click(action("Try saving the place again"));
    expect(saved().choices).toEqual({ [key]: nextValue, [fork.id]: fork.branches[0]?.id });
    expect(q(`[data-journey-choice="${fork.id}"]`).textContent).toContain("Kept on this device.");
    for (const summary of summaries())
      expect(summary.textContent).toContain("Saved on this device.");
  });

  test("an external competing place is not overwritten by retry or a queued clear", async () => {
    const storage = window.localStorage;
    storage.setItem(KEY, JSON.stringify({ schemaVersion: 1, choices: { [key]: initialValue } }));
    await mount();
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        get length() {
          return storage.length;
        },
        getItem: (name: string) => storage.getItem(name),
        key: (index: number) => storage.key(index),
        removeItem: (name: string) => storage.removeItem(name),
        setItem() {
          throw new DOMException("Full", "QuotaExceededError");
        },
      },
    });
    await click(action("Clear this route's saved place"));
    const foreign = JSON.stringify({
      schemaVersion: 1,
      choices: { [key]: nextValue, "fork-other-tab": "keep" },
    });
    storage.setItem(KEY, foreign);
    Object.defineProperty(window, "localStorage", { configurable: true, value: storage });
    await act(async () =>
      window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: foreign })),
    );
    expect(storage.getItem(KEY)).toBe(foreign);
    expect(q(".route-map [data-journey-place]").textContent).toContain("Another tab");
    await click(action("Keep this page's place"));
    expect(saved().choices).toEqual({ "fork-other-tab": "keep" });
    expect(q(".route-map [data-journey-place]").textContent).toContain(
      "Cleared this route's saved place",
    );
  });
});
