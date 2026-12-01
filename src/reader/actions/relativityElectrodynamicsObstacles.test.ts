import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Argument } from "../../content/schemas/reading.ts";
import { loadPaper } from "../../content/server";
import { passageActionsFromArgument } from "./fromArgument.ts";
import { ObstacleMenu } from "./ObstacleMenu.tsx";
import { OBSTACLE_KIND_IDS } from "./passageActions.schema.ts";

const ELECTRODYNAMICS_PASSAGES = [
  "arg-sr-field-derivatives",
  "arg-sr-field-components",
  "arg-sr-doppler-aberration",
  "arg-sr-light-complex",
  "arg-sr-moving-mirror",
  "arg-sr-charge-current",
  "arg-sr-electron-conventions",
  "arg-sr-electron-work",
] as const;

async function passage(id: string) {
  const argument = (await loadPaper("special-relativity")).arguments.find((item) => item.id === id);
  expect(argument).toBeDefined();
  return argument as Argument;
}

async function answers(id: string) {
  const actions = passageActionsFromArgument(await passage(id));
  expect(actions.hard).toBe(true);
  expect(actions.obstacleResponses).toBeDefined();
  return actions.obstacleResponses!;
}

describe("electrodynamics passage help reaches the static reader", () => {
  for (const id of ELECTRODYNAMICS_PASSAGES) {
    test(`${id} supplies each obstacle, its own return target and a real foundation`, async () => {
      const argument = await passage(id);
      const actions = passageActionsFromArgument(argument);
      expect(actions.hard).toBe(true);
      expect(actions.tryIt?.kind).toBe("instrument");
      const html = renderToStaticMarkup(
        createElement(ObstacleMenu, {
          passageId: id,
          passageLabel: argument.title,
          hard: actions.hard,
          responses: actions.obstacleResponses,
        }),
      );
      expect(html).toContain("data-obstacle-menu");
      expect(html).not.toContain("data-obstacle-unavailable");
      for (const kind of OBSTACLE_KIND_IDS) {
        const answer = actions.obstacleResponses?.[kind];
        expect(answer).toBeDefined();
        expect(answer?.explanation.length ?? 0).toBeGreaterThan(40);
        expect(answer?.explanation).not.toContain("\u2014");
        expect(html).toContain(`id="${id}-obstacle-${kind}"`);
        expect(html).toContain(renderToStaticMarkup(createElement("p", null, answer?.explanation)));
        // One link is the interaction contract: two would have the same accessible name.
        expect(answer?.foundationLinks?.length).toBe(1);
        const link = answer?.foundationLinks?.[0];
        expect(link?.callingAnchor).toBe(id);
        expect(link?.returnCaption).toMatch(/^Return to .{20,}/);
        const foundation = JSON.parse(
          readFileSync(
            join(process.cwd(), "content/foundations", `${link?.foundationId}.json`),
            "utf8",
          ),
        );
        expect(foundation.kind).toBe("foundation");
        expect(foundation.id).toBe(link?.foundationId);
        expect(html).toContain(`href="/foundations/${foundation.id}/"`);
        expect(html).toContain("data-return-caption=");
      }
    });
  }

  test("a passage without authored help does not inherit another section's answers", async () => {
    const argument = await passage("arg-sr-field-derivatives");
    const actions = passageActionsFromArgument({ ...argument, id: "arg-unlisted-electrodynamics" });
    expect(actions.hard).toBe(false);
    expect(actions.obstacleResponses).toBeUndefined();
    expect(actions.why).toBe(argument.help.why);
    expect(actions.example).toBe(argument.help.example);
  });
});

describe("electrodynamics help retains the argument's scientific distinctions", () => {
  test("field grouping does not silently fix the common factor or erase the unit conversion", async () => {
    const help = await answers("arg-sr-field-derivatives");
    expect(help.physicalReason?.explanation).toContain("does not establish that identification");
    expect(help.physicalReason?.explanation).toContain("common scale factor");
    expect(help.physicalReason?.explanation).toContain("Transforming there and back");
    expect(help.purposeOfCalculation?.explanation).toContain("SI units");
    expect(help.purposeOfCalculation?.explanation).toContain("Gaussian");
    expect(help.tooMuchAtOnce?.explanation).toContain("0.5E_y");
  });

  test("the same electromagnetic event does not imply equal force components", async () => {
    const help = await answers("arg-sr-field-components");
    expect(help.physicalReason?.explanation).toContain("γ times");
    expect(help.physicalReason?.explanation).toContain("Transform the charge's velocity");
    expect(help.purposeOfCalculation?.explanation).toContain("low-speed approximation");
    expect(help.purposeOfCalculation?.explanation).toContain("at finite speed γ remains");
    expect(help.tooMuchAtOnce?.explanation).toContain("The original state returns");
  });

  test("the ray angle belongs to a frame and a limiting speed is not an observer", async () => {
    const help = await answers("arg-sr-doppler-aberration");
    expect(help.unfamiliarWordOrSymbol?.explanation).toContain("measured in the original frame");
    expect(help.connectionToPicture?.explanation).toContain("different rays");
    expect(help.purposeOfCalculation?.explanation).toContain("no frame travelling with light");
    expect(help.tooMuchAtOnce?.explanation).toContain("q = 1.25 × 0.4 = 0.5");
    expect(help.tooMuchAtOnce?.explanation).toContain("q = 1.25 × 1.6 = 2");
  });

  test("light-complex energy combines density and volume without assuming the later conclusion", async () => {
    const help = await answers("arg-sr-light-complex");
    expect(help.algebraicMove?.explanation).toContain("q² × 1/q = q");
    expect(help.physicalReason?.explanation).toContain("Light has no rest frame");
    expect(help.connectionToPicture?.explanation).toContain("cannot expose this mistake");
    expect(help.connectionToPicture?.explanation).toContain("original frame");
    expect(help.purposeOfCalculation?.explanation).toContain(
      "without light quanta or an assumed rest-energy formula",
    );
    expect(help.tooMuchAtOnce?.explanation).toContain("0.25 × 2 = 0.5");
  });

  test("mirror help checks interception and distinguishes frequency, power and pressure", async () => {
    const help = await answers("arg-sr-moving-mirror");
    expect(help.physicalReason?.explanation).toContain("c cos φ must be greater than v");
    expect(help.physicalReason?.explanation).toContain("Equality gives no crossing");
    expect(help.purposeOfCalculation?.explanation).toContain("moving surface");
    expect(help.purposeOfCalculation?.explanation).toContain("omits recoil, absorption and thickness");
    expect(help.tooMuchAtOnce?.explanation).toContain("0.16/0.64 = 0.25");
    expect(help.tooMuchAtOnce?.explanation).toContain("0.4 of a fixed mirror's rate");
    expect(help.tooMuchAtOnce?.explanation).toContain("0.5u");
  });

  test("neutral current is admitted without inventing a single carrier velocity", async () => {
    const help = await answers("arg-sr-charge-current");
    expect(help.algebraicMove?.explanation).toContain("net density is zero");
    expect(help.physicalReason?.explanation).toContain("divides by zero");
    expect(help.physicalReason?.explanation).toContain("physically allowed");
    expect(help.purposeOfCalculation?.explanation).toContain("same isolated body");
    expect(help.purposeOfCalculation?.explanation).toContain("fixed spatial box");
    expect(help.purposeOfCalculation?.explanation).toContain(
      "without becoming a premise of the 1905 derivation",
    );
  });

  test("the printed transverse coefficient keeps its force and acceleration frame labels", async () => {
    const help = await answers("arg-sr-electron-conventions");
    expect(help.unfamiliarWordOrSymbol?.explanation).toContain("one mass m");
    expect(help.algebraicMove?.explanation).toContain("same laboratory acceleration");
    expect(help.algebraicMove?.explanation).toContain("γ × mγ = mγ²");
    expect(help.physicalReason?.explanation).toContain("changes from instant to instant");
    expect(help.purposeOfCalculation?.explanation).toContain(
      "not a correction to a failed calculation",
    );
    expect(help.tooMuchAtOnce?.explanation).toContain("1.5625/1.25 = 1.25");
  });

  test("electron work retains the zero endpoint, loss assumptions and instantaneous electric radius", async () => {
    const help = await answers("arg-sr-electron-work");
    expect(help.algebraicMove?.explanation).toContain("lower endpoint is γ(0) = 1");
    expect(help.algebraicMove?.explanation).toContain("zero kinetic energy at rest");
    expect(help.physicalReason?.explanation).toContain(
      "Radiation losses and interactions with matter are excluded",
    );
    expect(help.connectionToPicture?.explanation).toContain("at that instant");
    expect(help.purposeOfCalculation?.explanation).toContain("does not by itself establish");
    expect(help.tooMuchAtOnce?.explanation).toContain("0.25mc²");
    expect(help.tooMuchAtOnce?.explanation).toContain("0.18mc²");
  });
});
