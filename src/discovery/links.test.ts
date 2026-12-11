/**
 * Refusal coverage for discovery link construction (am-muyh).
 *
 * No test imported this module. Both of its throw sites, and the whole of
 * resolveJourneyReturn -- whose own comment is a security invariant, "Never
 * accept a caller-provided return URL" -- could be deleted with the repository
 * green. A plant sweep found it; these are the accept/reject pairs.
 */

import { describe, expect, test } from "bun:test";
import type { DiscoveryJourney } from "../content/schemas/discovery.ts";
import {
  advanceJourneyReturn,
  type JourneyNavigation,
  journeyNavigation,
  labHref,
  resolveJourneyReturn,
  stepHref,
  withJourneyReturn,
} from "./links.ts";

const CITATION = {
  label: "Ann. Phys. 17, 549",
  url: "https://example.invalid/ap-17-549",
  locator: "p. 549",
};

function stage(id: string, labIds: readonly string[]) {
  return {
    id,
    title: `Stage ${id}`,
    role: "question" as const,
    dependsOn: [] as readonly string[],
    premises: [] as readonly string[],
    question: "What would make a reasonable person suspect this?",
    overview: [] as readonly string[],
    qualifications: [] as readonly string[],
    reasoning: [] as readonly string[],
    alternatives: [],
    labs: labIds.map((id) => ({
      id,
      title: `Lab ${id}`,
      task: "Change one input.",
      observe: "Read the accepted snapshot.",
    })),
    paperLocator: "§4",
    unavailable: null,
  };
}

const JOURNEY: DiscoveryJourney = Object.freeze({
  kind: "discovery-journey",
  schemaVersion: 1,
  id: "journey-brownian-motion",
  paper: "brownian-motion",
  revision: "1",
  reviewState: "machine-draft",
  title: "A route you could take",
  question: "Why does a suspended particle never settle?",
  introduction: [],
  scope: [],
  source: CITATION,
  shelf: [],
  stages: [stage("observable", ["bm-01"]), stage("diffusion", ["bm-05", "bm-06"])],
  evidence: [],
  conclusion: [],
});

const NAVIGATION: readonly JourneyNavigation[] = [journeyNavigation(JOURNEY)];

const LIVE_JOURNEY: JourneyNavigation = {
  paper: "mass-energy",
  title: "Mass and energy",
  steps: [
    { id: "step-01", anchor: "step-01", title: "The emission", labs: ["me-01"] },
    { id: "step-03", anchor: "step-03", title: "Two accounts", labs: ["me-01", "sr-10"] },
  ],
};

describe("live stage handoffs", () => {
  test("the same laboratory returns to the explicitly selected stage, with its real anchor", () => {
    for (const stage of LIVE_JOURNEY.steps) {
      const href = withJourneyReturn("/lab/me-01/", LIVE_JOURNEY, stage.id);
      expect(href).toBe(`/lab/me-01/?journey=mass-energy&journey-step=${stage.id}`);
      const url = new URL(href ?? "", "https://example.test");
      expect(resolveJourneyReturn(url.search, url.pathname, [LIVE_JOURNEY])?.href).toBe(
        `/discover/mass-energy/#${stage.id}`,
      );
    }
  });

  test("scientific step settings, encoded tapes, unknown settings and fragments remain byte-identical", () => {
    const href = "/lab/me-01/?step=subtraction&tape=kept%2Bexact%2fbytes&extra=a+b#result";
    const next = withJourneyReturn(href, LIVE_JOURNEY, "step-03");
    expect(next).toBe(
      "/lab/me-01/?step=subtraction&tape=kept%2Bexact%2fbytes&extra=a+b&journey=mass-energy&journey-step=step-03#result",
    );
    const url = new URL(next ?? "", "https://example.test");
    expect(url.searchParams.get("step")).toBe("subtraction");
    expect(resolveJourneyReturn(url.search, url.pathname, [LIVE_JOURNEY])?.href).toBe(
      "/discover/mass-energy/#step-03",
    );
  });

  test("an existing matching handoff is stable, while a competing or incomplete one is refused", () => {
    const href = "/lab/me-01/?journey=mass-energy&journey-step=step-01";
    expect(withJourneyReturn(href, LIVE_JOURNEY, "step-01")).toBe(href);
    expect(withJourneyReturn(href, LIVE_JOURNEY, "step-03")).toBeNull();
    for (const query of [
      "journey=mass-energy",
      "journey-step=step-01",
      "journey=mass-energy&journey-step=step-01&journey-step=step-03",
    ])
      expect(withJourneyReturn(`/lab/me-01/?${query}`, LIVE_JOURNEY, "step-01")).toBeNull();
  });

  test("undeclared destinations and caller-provided return paths never become handoffs", () => {
    for (const href of [
      "/lab/sr-10/",
      "/lab/me-01/compare/",
      "//example.test/lab/me-01/",
      "https://example.test/lab/me-01/",
      "/lab/me-01/\n",
      "/lab/me-01/\\other",
      `/lab/me-01/?tape=${"a".repeat(2048)}`,
    ])
      expect(withJourneyReturn(href, LIVE_JOURNEY, "step-01")).toBeNull();
    expect(withJourneyReturn("/lab/me-01/", LIVE_JOURNEY, "unknown")).toBeNull();
    expect(
      resolveJourneyReturn(
        "?journey=mass-energy&step=step-01&return=https://example.test",
        "/lab/me-01/",
        [LIVE_JOURNEY],
      ),
    ).toBeNull();
  });
});

describe("stepHref (links.ts:36) refuses an address it cannot vouch for", () => {
  test("accepts the four discovery papers with a well-formed step id", () => {
    expect(stepHref("brownian-motion", "observable")).toBe(
      "/discover/brownian-motion/#step-observable",
    );
    expect(stepHref("mass-energy", "two-ledgers")).toBe("/discover/mass-energy/#step-two-ledgers");
  });

  test("refuses a paper outside the four, including the companion dissertation", () => {
    expect(() => stepHref("molecular-dimensions", "observable")).toThrow(TypeError);
    expect(() => stepHref("../../etc", "observable")).toThrow("Invalid discovery address.");
  });

  test("refuses a step id that could carry anything but a step id", () => {
    for (const bad of [
      "Observable",
      "step id",
      "step/../..",
      "-leading",
      "trailing-",
      "a--b",
      "x".repeat(97),
    ]) {
      expect(() => stepHref("brownian-motion", bad)).toThrow(TypeError);
    }
    // 96 characters is the boundary and is admitted; 97 is not.
    expect(() => stepHref("brownian-motion", "a".repeat(96))).not.toThrow();
  });
});

describe("labHref (links.ts:42) refuses a laboratory the step does not offer", () => {
  test("accepts a laboratory the stage lists, and carries the journey and step forward", () => {
    expect(labHref(JOURNEY, "diffusion", "bm-05")).toBe(
      "/lab/bm-05/?journey=brownian-motion&journey-step=diffusion",
    );
  });

  test("refuses a real laboratory that belongs to a different step", () => {
    expect(() => labHref(JOURNEY, "diffusion", "bm-01")).toThrow(
      "That laboratory is not part of this discovery step.",
    );
  });

  test("refuses an unknown step and an unknown laboratory", () => {
    expect(() => labHref(JOURNEY, "no-such-step", "bm-05")).toThrow(TypeError);
    expect(() => labHref(JOURNEY, "observable", "sr-03")).toThrow(TypeError);
  });
});

describe("resolveJourneyReturn never accepts a caller-provided return address", () => {
  test("accepts a handoff whose journey, step and current laboratory all agree", () => {
    const back = resolveJourneyReturn(
      "?journey=brownian-motion&journey-step=observable",
      "/lab/bm-01/",
      NAVIGATION,
    );
    expect(back?.href).toBe("/discover/brownian-motion/#step-observable");
    expect(back?.stepTitle).toBe("Stage observable");
  });

  test("refuses when the current laboratory is not in the named step", () => {
    // bm-05 is real and the step is real, but the step does not offer it.
    expect(
      resolveJourneyReturn(
        "?journey=brownian-motion&journey-step=observable",
        "/lab/bm-05/",
        NAVIGATION,
      ),
    ).toBeNull();
  });

  test("refuses an unknown journey, an unknown step, and a path that is not a laboratory", () => {
    expect(
      resolveJourneyReturn(
        "?journey=special-relativity&journey-step=observable",
        "/lab/bm-01/",
        NAVIGATION,
      ),
    ).toBeNull();
    expect(
      resolveJourneyReturn("?journey=brownian-motion&journey-step=nope", "/lab/bm-01/", NAVIGATION),
    ).toBeNull();
    expect(
      resolveJourneyReturn(
        "?journey=brownian-motion&journey-step=observable",
        "/papers/brownian-motion/",
        NAVIGATION,
      ),
    ).toBeNull();
  });

  test("refuses a repeated parameter, so a second value cannot smuggle a different target", () => {
    expect(
      resolveJourneyReturn(
        "?journey=brownian-motion&journey=mass-energy&journey-step=observable",
        "/lab/bm-01/",
        NAVIGATION,
      ),
    ).toBeNull();
    expect(
      resolveJourneyReturn(
        "?journey=brownian-motion&journey-step=observable&journey-step=diffusion",
        "/lab/bm-01/",
        NAVIGATION,
      ),
    ).toBeNull();
  });

  test("refuses an over-long query outright rather than parsing it", () => {
    const long = `?journey=brownian-motion&journey-step=observable&pad=${"x".repeat(2100)}`;
    expect(long.length).toBeGreaterThan(2048);
    expect(resolveJourneyReturn(long, "/lab/bm-01/", NAVIGATION)).toBeNull();
  });
});

describe("advanceJourneyReturn keeps an admitted handoff scoped to its own laboratory", () => {
  const admitted = advanceJourneyReturn(
    null,
    "?journey=brownian-motion&journey-step=observable",
    "/lab/bm-01/",
    NAVIGATION,
  );

  test("retains the target across a settings change on the same laboratory", () => {
    const next = advanceJourneyReturn(admitted, "?tape=abc", "/lab/bm-01/", NAVIGATION);
    expect(next.target?.href).toBe("/discover/brownian-motion/#step-observable");
    expect(next).toBe(admitted); // unchanged state is returned identically
  });

  test("does not let another laboratory inherit the handoff", () => {
    expect(advanceJourneyReturn(admitted, "", "/lab/bm-05/", NAVIGATION).target).toBeNull();
  });

  test("clears the handoff when an explicit one is invalid, rather than reviving the older address", () => {
    const next = advanceJourneyReturn(
      admitted,
      "?journey=mass-energy&journey-step=observable",
      "/lab/bm-01/",
      NAVIGATION,
    );
    expect(next.target).toBeNull();
  });
});
