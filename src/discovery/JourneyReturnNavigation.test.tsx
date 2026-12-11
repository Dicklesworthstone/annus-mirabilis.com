import { afterEach, beforeEach, expect, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createContainer, installDom, uninstallDom } from "../testing/reactDom.ts";
import { JourneyReturnNavigation } from "./JourneyReturnNavigation.tsx";
import { JOURNEY_LABORATORY_NAVIGATION } from "./journeys/laboratoryNavigation.ts";

let root: Root | null = null;
beforeEach(async () => installDom());
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  await uninstallDom();
});

async function mount(path: string) {
  window.history.replaceState(null, "", path);
  root = createRoot(createContainer());
  await act(async () =>
    root?.render(<JourneyReturnNavigation navigation={JOURNEY_LABORATORY_NAVIGATION} />),
  );
}

function returnLink() {
  return document.querySelector<HTMLAnchorElement>(
    'nav[aria-label="Return to your discovery step"] a',
  );
}

async function navigate(path: string, event = "popstate") {
  window.history.replaceState(null, "", path);
  await act(async () => window.dispatchEvent(new Event(event)));
}

test("a copied laboratory handoff opens the exact current journey step without rewriting settings", async () => {
  const path = "/lab/me-01/?step=subtraction&journey=mass-energy&journey-step=step-03#ledger";
  await mount(path);
  expect(returnLink()?.getAttribute("href")).toBe("/discover/mass-energy/#step-03");
  expect(returnLink()?.textContent).toContain("Return to");
  expect(window.location.pathname + window.location.search + window.location.hash).toBe(path);
});

test("settings history and page restoration retain the handoff only in its admitted laboratory", async () => {
  await mount("/lab/bm-01/?journey=brownian-motion&journey-step=step-01");
  await navigate("/lab/bm-01/?tape=unchanged%2Bcheckpoint", "pageshow");
  expect(returnLink()?.getAttribute("href")).toBe("/discover/brownian-motion/#step-01");
  await navigate("/lab/bm-01/?journey=brownian-motion&journey-step=step-04");
  expect(returnLink()?.getAttribute("href")).toBe("/discover/brownian-motion/#step-04");
  await navigate("/lab/bm-05/");
  expect(returnLink()).toBeNull();
});

test("malformed explicit navigation clears an older return instead of sending readers elsewhere", async () => {
  await mount("/lab/bm-01/?journey=brownian-motion&journey-step=step-01");
  await navigate("/lab/bm-01/?journey=brownian-motion&journey-step=step-01&journey-step=step-04");
  expect(returnLink()).toBeNull();
  await navigate("/lab/bm-01/?tape=another");
  expect(returnLink()).toBeNull();
});

test("wrong-laboratory and unqualified navigation cannot produce a return link", async () => {
  await mount("/lab/bm-01/?journey=mass-energy&journey-step=step-03");
  expect(returnLink()).toBeNull();
  await navigate("/lab/bm-01/?step=step-01&return=https://example.test");
  expect(returnLink()).toBeNull();
});
