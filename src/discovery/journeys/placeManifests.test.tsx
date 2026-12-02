import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { renderToStaticMarkup } from "react-dom/server";
import BrownianRoute from "../../app/discover/brownian-motion/page.tsx";
import LightQuantaRoute from "../../app/discover/light-quanta/page.tsx";
import MassEnergyRoute from "../../app/discover/mass-energy/page.tsx";
import RelativityRoute from "../../app/discover/special-relativity/page.tsx";
import { JOURNEY_PLACE_MANIFESTS } from "./placeManifests.ts";

describe("saved places are wired into the four real guides without requiring JavaScript", () => {
  for (const [paper, Route] of [
    ["brownian-motion", BrownianRoute],
    ["light-quanta", LightQuantaRoute],
    ["mass-energy", MassEnergyRoute],
    ["special-relativity", RelativityRoute],
  ] as const) {
    test(`${paper}: every authored saved place is a real rendered stage`, async () => {
      const manifest = JOURNEY_PLACE_MANIFESTS.find((item) => item.paper === paper);
      if (!manifest) throw new Error("The actual route requires a place manifest");
      const browser = new Window();
      try {
        browser.document.body.innerHTML = renderToStaticMarkup(await Route());
        for (const stage of manifest.stages) {
          const target = browser.document.getElementById(stage.id);
          expect(target?.getAttribute("data-stage-id")).toBe(stage.id);
          expect(target?.getAttribute("tabindex")).toBe("-1");
          const controls = target?.querySelector(`[data-journey-place-step="${stage.id}"]`);
          expect(controls).not.toBeNull();
          expect(controls?.querySelector("a")?.getAttribute("href")).toBe(
            `/discover/${paper}/#${stage.id}`,
          );
          expect(controls?.querySelector("button")?.hasAttribute("hidden")).toBe(true);
          expect(controls?.querySelector("noscript")?.textContent).toContain("bookmark");
        }
        expect(browser.document.querySelectorAll("[data-journey-place-step]")).toHaveLength(
          manifest.stages.length,
        );
        expect(
          browser.document.querySelectorAll(".route-map a[href^='#step-']").length,
        ).toBeGreaterThan(0);
        for (const link of browser.document.querySelectorAll(".route-map a[href^='#']")) {
          const target = link.getAttribute("href")?.slice(1);
          expect(target && browser.document.getElementById(target)).toBeTruthy();
        }
      } finally {
        await browser.happyDOM.abort();
      }
    }, 60000);
  }
});
