import { expect, test } from "bun:test";
import { act } from "react";
import { clearNamespaces, exportNamespaces } from "../../platform/storage/exportClear.ts";
import { listQuarantine } from "../../platform/storage/quarantine.ts";
import { createStorageContext } from "../../platform/storage/store.ts";
import { InMemoryStorage, quotaExceededError } from "../../platform/storage/testSupport.ts";
import {
  createContainer,
  installDom,
  removeContainer,
  uninstallDom,
} from "../../testing/reactDom.ts";
import { MarkTourStop, ResumeTour, SavedTourList } from "./TourPlace.tsx";
import { readTourProgress, TOUR_PROGRESS_KEY, updateTourProgress } from "./tourProgress.ts";

test("multiple visits merge by tour and revision, and places clear individually or together", () => {
  const backend = new InMemoryStorage();
  const context = () => createStorageContext({ getStorage: () => backend });
  const steps = () => readTourProgress(context()).value?.tours;
  for (const [tour, revision, id] of [
    ["a", "1", "entry"],
    ["b", "3", "move"],
    ["a", "1", "result"],
    ["a", "1", "entry"],
  ] as const)
    expect(updateTourProgress(context(), tour, { revision, id })).toBe("ok");
  expect(steps()?.find((place) => place.tourId === "a")).toMatchObject({
    currentStep: "entry",
    visitedSteps: ["entry", "result"],
  });
  updateTourProgress(context(), "a", { revision: "2", id: "shelf" });
  expect(steps()?.find((place) => place.tourId === "a")?.visitedSteps).toEqual(["shelf"]);
  updateTourProgress(context(), "a", null);
  expect(steps()?.map((place) => place.tourId)).toEqual(["b"]);
  expect(JSON.stringify(exportNamespaces(context(), [TOUR_PROGRESS_KEY]))).toContain("move");
  expect(clearNamespaces(context(), [TOUR_PROGRESS_KEY])).toEqual([TOUR_PROGRESS_KEY]);
  expect(steps()).toEqual([]);
});

test("unreadable and full storage never report a durable save; corrupt bytes survive attempts", () => {
  const place = { revision: "1", id: "entry" };
  const blocked = createStorageContext({
    getStorage: () => {
      throw new Error("denied");
    },
  });
  expect(updateTourProgress(blocked, "path", place)).toBe("unavailable");
  const quota = new InMemoryStorage({ throwOnSet: quotaExceededError() });
  expect(updateTourProgress(createStorageContext({ getStorage: () => quota }), "path", place)).toBe(
    "quota",
  );
  expect(quota.getItem(TOUR_PROGRESS_KEY)).toBeNull();
  const backend = new InMemoryStorage();
  const ctx = createStorageContext({ getStorage: () => backend });
  for (const bytes of ["{", '{"schemaVersion":2,"tours":[]}', '{"schemaVersion":1,"tours":[{}]}']) {
    backend.setItem(TOUR_PROGRESS_KEY, bytes);
    expect(updateTourProgress(ctx, "path", place)).toBe("corrupt");
    expect(updateTourProgress(ctx, "path", null)).toBe("corrupt");
    expect(backend.getItem(TOUR_PROGRESS_KEY)).toBe(bytes);
    expect(listQuarantine(ctx).filter((entry) => entry.rawValue === bytes)).toHaveLength(1);
  }
});

test("a marked stop becomes resumable on the outline and index across mounts; stale links are withheld", async () => {
  await installDom();
  const container = createContainer();
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(container);
  const tourId = "full-course";
  const stops = [
    { id: "evidence", title: "Check the prediction", href: "/discover/mass-energy/#check" },
  ];
  const controls = (revision: string) => (
    <>
      <MarkTourStop tourId={tourId} revision={revision} id="evidence" />
      <ResumeTour tourId={tourId} revision={revision} stops={stops} />
      <SavedTourList tours={[{ id: tourId, title: "Full course" }]} />
    </>
  );
  try {
    window.localStorage.clear();
    await act(async () => root.render(controls("5")));
    expect(window.localStorage.getItem(TOUR_PROGRESS_KEY)).toBeNull();
    await act(async () => container.querySelector("button")?.click());
    expect(container.textContent).toContain("Saved on this device.");
    await act(async () => root.render(null));
    await act(async () => root.render(controls("5")));
    expect(
      container.querySelector('a[href="/discover/mass-energy/#check"]')?.textContent,
    ).toContain("Resume at step 1 of 1");
    expect(container.querySelector('a[href="/tours/full-course/#saved-tour-place"]')).toBeTruthy();
    await act(async () => root.render(controls("6")));
    expect(container.textContent).toContain("earlier version");
    expect(container.querySelector('a[href="/discover/mass-energy/#check"]')).toBeNull();
    await act(async () =>
      container.querySelector<HTMLButtonElement>("#saved-tour-place button")?.click(),
    );
    expect(container.querySelector('a[href="/tours/full-course/#saved-tour-place"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    removeContainer(container);
    await uninstallDom();
  }
});
