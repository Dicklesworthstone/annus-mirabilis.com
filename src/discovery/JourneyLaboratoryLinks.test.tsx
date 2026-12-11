import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import BrownianEncounter from "../app/discover/brownian-motion/page.tsx";
import LightQuantaEncounter from "../app/discover/light-quanta/page.tsx";
import MassEnergyRoute from "../app/discover/mass-energy/page.tsx";
import RelativityEncounter from "../app/discover/special-relativity/page.tsx";
import { JOURNEY_LABORATORY_NAVIGATION } from "./journeys/laboratoryNavigation.ts";
import { resolveJourneyReturn } from "./links.ts";

const ROUTES = [
  ["brownian-motion", BrownianEncounter, 15],
  ["light-quanta", LightQuantaEncounter, 15],
  ["special-relativity", RelativityEncounter, 13],
  ["mass-energy", MassEnergyRoute, 6],
] as const;

describe("the actual four discovery routes' laboratory round trips", () => {
  for (const [paper, Page, expected] of ROUTES) {
    test(`${paper}: every stage laboratory door has a static return to its real step`, () => {
      const html = renderToStaticMarkup(<Page />);
      const links = [...html.matchAll(/<a href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].filter(
        (match) =>
          match[1]?.startsWith("/lab/") &&
          (match[2]?.includes('class="step-door-kind"') ||
            match[2]?.includes("Explore this step in the laboratory")),
      );
      expect(links).toHaveLength(expected);
      for (const link of links) {
        const url = new URL(link[1]?.replaceAll("&amp;", "&") ?? "", "https://example.test");
        expect(url.searchParams.get("journey")).toBe(paper);
        const stage = url.searchParams.get("journey-step");
        expect(stage).toMatch(/^step-\d{2}$/);
        expect(html).toContain(`id="${stage}"`);
        expect(
          resolveJourneyReturn(url.search, url.pathname, JOURNEY_LABORATORY_NAVIGATION)?.href,
        ).toBe(`/discover/${paper}/#${stage}`);
      }
    });
  }
});
