import { afterAll, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { BrownianWorldCheck } from "../components/discover/BrownianWorldCheck.tsx";
import { LightQuantaWorldCheck } from "../components/discover/LightQuantaWorldCheck.tsx";
import { MassEnergyWorldCheck } from "../components/discover/MassEnergyWorldCheck.tsx";
import { RelativityWorldCheck } from "../components/discover/RelativityWorldCheck.tsx";
import { BoundaryLedgerLab } from "../components/lab/me03/BoundaryLedgerLab.tsx";
import { BROWNIAN_LATER_EVIDENCE } from "../content/brownianShelf.ts";
import { LIGHT_QUANTA_LATER_EVIDENCE } from "../content/lightQuantaShelf.ts";
import { MASS_ENERGY_LATER_EVIDENCE } from "../content/massEnergyShelf.ts";
import type { DiscoveryPaper } from "../content/schemas/discovery.ts";
import { SPECIAL_RELATIVITY_LATER_EVIDENCE } from "../content/specialRelativityShelf.ts";
import { loadPerrinRecord } from "../experiments/bm01/perrinRecord.ts";
import { loadMillikanOverlay } from "../experiments/lq08/millikanRecord.ts";
import { createLq08Session } from "../experiments/lq08/session.ts";
import { LQ08_TAPE } from "../experiments/lq08/tape.ts";
import { loadBainbridgeRecord } from "../experiments/me03/bainbridgeRecord.ts";
import { ME03_DEFAULTS } from "../experiments/me03/definition.ts";
import { createMe03Session, DEFAULT_PREPARED_EXAMPLE } from "../experiments/me03/session.ts";
import { ME03_TAPE } from "../experiments/me03/tape.ts";
import { encodeTapePermalinkInBrowser } from "../experiments/permalink/browserCodec.ts";
import type { LabTapeBinding } from "../experiments/permalink/sessionTape.ts";
import {
  captureSynchronousScientificTape,
  type SynchronousScientificSession,
} from "../experiments/permalink/synchronousScientificTape.ts";
import type { TapeV2 } from "../experiments/permalink/types.ts";
import { applyWorkerSettings } from "../experiments/permalink/workerSessionTape.ts";
import {
  installPredictPersistence,
  REMEMBERS_NOTHING,
} from "../experiments/predict/predictPersistence.ts";
import { createSr05Session } from "../experiments/sr05/session.ts";
import { SR05_TAPE } from "../experiments/sr05/tape.ts";
import type { ExperimentView } from "../experiments/store/instanceStore.ts";
import { bm01Laboratory, bm01ReplayFixture } from "../testing/bm01ReplayHarness.ts";
import { TestLogger } from "../testing/log/logger.ts";
import { createContainer, installDom, uninstallDom, waitForDom } from "../testing/reactDom.ts";
import { WORLD_CHECK as BROWNIAN_CHECK } from "./brownian/journeyII.ts";
import { JourneyRecordingProvider, useJourneyRecordingReturn } from "./JourneyRecordingContext.tsx";
import { JOURNEY_SOURCE_NAVIGATION } from "./journeys/sourceNavigation.ts";
import { WORLD_CHECK as LIGHT_CHECK } from "./lightQuanta/journeyI.ts";
import { HISTORICAL_CHECK_EXAMPLE, PRINTED_STOPPING_CHECK } from "./lightQuanta/worldCheck.ts";
import { WORLD_CHECK as MASS_CHECK } from "./massEnergy/journeyIV.ts";
import { WORLD_CHECK as CLOCK_CHECK } from "./relativity/journeyIII.ts";
import { MOVING_CLOCK_CHECK_EXAMPLE } from "./relativity/worldCheck.ts";
import {
  buildSourceHandoffHref,
  type JourneySourceNavigation,
  resolveSourceReturn,
} from "./sourceHandoff.ts";

const logger = new TestLogger("journey-recording-return-ui");
afterAll(() => logger.flush());
const PAPERS = ["light-quanta", "special-relativity", "mass-energy", "brownian-motion"] as const;
let serial = 0;

type Owner = {
  getSnapshot(): ExperimentView;
  acceptedParameters(): object;
};
type GuideFixture = {
  owner: Owner;
  navigation: JourneySourceNavigation;
  element: ReactNode;
  tape: TapeV2;
  parameters: object;
  readouts: Readonly<Record<string, string>>;
  fields: Readonly<Record<string, string>>;
  capture(): Promise<TapeV2>;
  dispose(): void;
  worker?: ReturnType<typeof bm01Laboratory>;
  comparison?: ReturnType<typeof createMe03Session>;
};

function navigationFor(paper: DiscoveryPaper) {
  const navigation = JOURNEY_SOURCE_NAVIGATION.find((item) => item.paper === paper);
  assert(navigation, `The actual ${paper} guide must declare its primary owner.`);
  return navigation;
}

async function capture(binding: LabTapeBinding, session: SynchronousScientificSession) {
  const result = await captureSynchronousScientificTape(binding, session);
  assert(result.kind === "captured", JSON.stringify(result));
  return result.tape;
}

/** Each source recording is produced by the real owner, separately from the arriving guide. */
async function guideFixture(
  paper: DiscoveryPaper,
  workerOptions: Parameters<typeof bm01Laboratory>[1] = {},
): Promise<GuideFixture> {
  const navigation = navigationFor(paper);
  const id = `guide-recording-return-${++serial}`;
  if (paper === "light-quanta") {
    const source = createLq08Session(`${id}-source`, HISTORICAL_CHECK_EXAMPLE);
    assert(source.apply({ frequency: 6e14, workFunction: 2.2 }).kind === "accepted");
    const owner = createLq08Session(id, HISTORICAL_CHECK_EXAMPLE);
    return {
      owner,
      navigation,
      tape: await capture(LQ08_TAPE, source),
      parameters: source.acceptedParameters(),
      readouts: { stoppingPotentialMagnitude: "0.281 V" },
      fields: { 'input[id$="-frequency"]': "600", 'input[id$="-workFunction"]': "2.2" },
      capture: () => capture(LQ08_TAPE, owner),
      dispose() {},
      element: (
        <LightQuantaWorldCheck
          example={HISTORICAL_CHECK_EXAMPLE}
          check={LIGHT_CHECK}
          printedVolts={PRINTED_STOPPING_CHECK.volts}
          laterEvidence={LIGHT_QUANTA_LATER_EVIDENCE}
          millikan={loadMillikanOverlay()}
          session={owner}
        />
      ),
    };
  }
  if (paper === "special-relativity") {
    const source = createSr05Session(`${id}-source`, MOVING_CLOCK_CHECK_EXAMPLE);
    assert(
      source.apply({ ...MOVING_CLOCK_CHECK_EXAMPLE.parameters, speed: 0.8, coordinateDuration: 20 })
        .kind === "accepted",
    );
    const owner = createSr05Session(id, MOVING_CLOCK_CHECK_EXAMPLE);
    return {
      owner,
      navigation,
      tape: await capture(SR05_TAPE, source),
      parameters: source.acceptedParameters(),
      readouts: { coordinateTime: "20 s", properTime: "12 s", dilationLossExact: "0.4 s" },
      fields: { 'input[name="speed"]': "0.8", 'input[name="coordinateDuration"]': "20" },
      capture: () => capture(SR05_TAPE, owner),
      dispose() {},
      element: (
        <RelativityWorldCheck
          example={MOVING_CLOCK_CHECK_EXAMPLE}
          check={CLOCK_CHECK}
          laterEvidence={SPECIAL_RELATIVITY_LATER_EVIDENCE}
          session={owner}
        />
      ),
    };
  }
  if (paper === "mass-energy") {
    const source = createMe03Session(`${id}-source`);
    assert(source.apply({ ...ME03_DEFAULTS, emittedEnergy: 9e13 }).kind === "accepted");
    const owner = createMe03Session(id);
    const comparison = createMe03Session(`${id}-comparison`);
    assert(comparison.apply({ ...ME03_DEFAULTS, emittedEnergy: 17 }).kind === "accepted");
    return {
      owner,
      comparison,
      navigation,
      tape: await capture(ME03_TAPE, source),
      parameters: source.acceptedParameters(),
      readouts: { massChange: "−0.001 kg, or −1 g" },
      fields: { '[data-primary-guide] input[name="emittedEnergy"]': "90000000000000" },
      capture: () => capture(ME03_TAPE, owner),
      dispose() {},
      element: (
        <>
          <div data-primary-guide>
            <MassEnergyWorldCheck
              example={DEFAULT_PREPARED_EXAMPLE}
              check={MASS_CHECK}
              laterEvidence={MASS_ENERGY_LATER_EVIDENCE}
              bainbridge={loadBainbridgeRecord()}
              session={owner}
            />
          </div>
          <aside data-independent-comparison>
            <BoundaryLedgerLab
              session={comparison}
              restoreFromLocation={false}
              showComparison={false}
            />
          </aside>
        </>
      ),
    };
  }
  const fixture = await bm01ReplayFixture();
  const source = bm01Laboratory(fixture);
  let tape: TapeV2;
  let parameters: object;
  try {
    const outcome = await applyWorkerSettings(source.session, {
      ...fixture.example.parameters,
      a: 2e-6,
      interval: 0.5,
      seed: "9007199254740993",
    });
    assert(outcome.kind === "restored", JSON.stringify(outcome));
    const accepted = source.session.getSnapshot().accepted;
    assert(accepted && source.binding.capture);
    const recorded = await source.binding.capture(source.session, accepted);
    assert(recorded.kind === "captured", JSON.stringify(recorded));
    tape = recorded.tape;
    parameters = source.session.acceptedParameters();
  } finally {
    source.session.disconnect();
  }
  const worker = bm01Laboratory(fixture, workerOptions);
  return {
    owner: worker.session,
    worker,
    navigation,
    tape,
    parameters,
    readouts: { lambdaX1s: "0.46 µm", lambdaX60s: "3.6 µm" },
    fields: { 'input[name="a"]': "2", 'input[name="seed"]': "9007199254740993" },
    async capture() {
      const accepted = worker.session.getSnapshot().accepted;
      assert(accepted && worker.binding.capture);
      const recorded = await worker.binding.capture(worker.session, accepted);
      assert(recorded.kind === "captured", JSON.stringify(recorded));
      return recorded.tape;
    },
    dispose: () => worker.session.disconnect(),
    element: (
      <BrownianWorldCheck
        example={fixture.example}
        check={BROWNIAN_CHECK}
        laterEvidence={BROWNIAN_LATER_EVIDENCE}
        perrin={loadPerrinRecord()}
        session={worker.session}
        workerFactory={worker.factory}
      />
    ),
  };
}

async function returnAddress(fixture: GuideFixture) {
  const jump = fixture.navigation.jumps[0];
  assert(jump);
  const encoded = await encodeTapePermalinkInBrowser(fixture.tape, { includePredictions: false });
  const href = buildSourceHandoffHref(jump.id, encoded, fixture.navigation);
  assert(href, "The real recording must fit the source handoff budget.");
  const source = new URL(href, "http://localhost/");
  const returned = await resolveSourceReturn(
    source.search,
    source.pathname,
    JOURNEY_SOURCE_NAVIGATION,
  );
  assert(returned.kind === "ready", JSON.stringify(returned));
  const target = new URL(returned.target.journeyHref, source);
  expect(target.pathname).toBe(`/discover/${fixture.navigation.paper}/`);
  expect(target.hash).toBe(`#${fixture.navigation.step}`);
  expect(target.searchParams.has("tape")).toBe(false);
  return target;
}

type MountedGuide = {
  host: HTMLElement;
  state(): NonNullable<ReturnType<typeof useJourneyRecordingReturn>>["state"];
};

async function mounted(
  fixture: GuideFixture,
  address: URL,
  run: (guide: MountedGuide) => Promise<void>,
) {
  await installDom({ intersections: "visible" });
  installPredictPersistence(REMEMBERS_NOTHING);
  window.history.replaceState(null, "", address.href);
  const host = createContainer();
  const root = createRoot(host);
  let controller: ReturnType<typeof useJourneyRecordingReturn> = null;
  function Probe() {
    controller = useJourneyRecordingReturn();
    return null;
  }
  try {
    await act(async () =>
      root.render(
        <JourneyRecordingProvider navigation={fixture.navigation}>
          {fixture.element}
          <Probe />
        </JourneyRecordingProvider>,
      ),
    );
    await run({
      host,
      state() {
        assert(controller);
        return controller.state;
      },
    });
  } finally {
    await act(async () => root.unmount());
    fixture.dispose();
    host.remove();
    installPredictPersistence(REMEMBERS_NOTHING);
    await uninstallDom();
  }
}

function button(host: HTMLElement, label = "Restore saved calculation") {
  const found = [...host.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  assert(found, `${label} must be available in the actual guide.`);
  return found;
}

function historicalEvidence(host: HTMLElement) {
  return [
    ...host.querySelectorAll(
      '[data-perrin-observed], [data-historical-dataset="bainbridge-1933-mass-energy"] tbody, circle[data-intercept-volts]',
    ),
  ].map((element) => ({
    text: element.textContent,
    frequency: element.getAttribute("data-frequency-hz"),
    potential: element.getAttribute("data-intercept-volts"),
    usedForSlope: element.getAttribute("data-used-for-slope"),
  }));
}

describe("source reading returns a saved calculation to the guide's actual primary owner", () => {
  for (const paper of PAPERS) {
    test(`${paper}: only the explicit restore reproduces its checkpoint, form and WorldCheck`, async () => {
      const fixture = await guideFixture(paper);
      const before = fixture.owner.getSnapshot();
      const comparisonBefore = fixture.comparison?.getSnapshot();
      const address = await returnAddress(fixture);
      await mounted(fixture, address, async ({ host, state }) => {
        await waitForDom(() => state().phase === "ready", `${paper}: return was not admitted.`);
        expect(fixture.owner.getSnapshot()).toBe(before);
        expect(fixture.owner.acceptedParameters()).not.toEqual(fixture.parameters);
        if (fixture.worker) expect(fixture.worker.channels).toHaveLength(0);
        const evidence = historicalEvidence(host);
        await act(async () => button(host).click());
        await waitForDom(
          () => state().phase === "restored",
          `${paper}: ${state().notice || "the actual owner did not restore"}`,
        );
        const view = fixture.owner.getSnapshot();
        const accepted = view.accepted;
        assert(accepted && view.requested);
        expect(view.status).toBe("accepted");
        expect(view.pending).toBe(false);
        expect(accepted).not.toBe(before.accepted);
        expect(accepted.final).toBe(true);
        expect(accepted.instanceId).toBe(before.accepted?.instanceId);
        expect(accepted.instanceId).toBe(view.requested.instanceId);
        expect(accepted.runId).toBe(view.requested.runId);
        expect(accepted.actionIndex).toBe(view.requested.actionIndex);
        expect(accepted.revisions).toEqual(view.requested.revisions);
        expect(accepted.parameters).toEqual(fixture.parameters);
        expect(fixture.owner.acceptedParameters()).toEqual(fixture.parameters);
        const reproduced = await fixture.capture();
        expect(reproduced.acceptedCheckpoint.digest).toBe(fixture.tape.acceptedCheckpoint.digest);
        expect(reproduced.initialConditions).toEqual(fixture.tape.initialConditions);
        for (const [quantity, expected] of Object.entries(fixture.readouts)) {
          expect(host.querySelector(`[data-world-check-quantity="${quantity}"]`)?.textContent).toBe(
            expected,
          );
        }
        for (const [selector, expected] of Object.entries(fixture.fields)) {
          const field = host.querySelector<HTMLInputElement>(selector);
          assert(field, selector);
          expect(field.value).toBe(expected);
        }
        expect(historicalEvidence(host)).toEqual(evidence);
        if (fixture.comparison) {
          expect(fixture.comparison.getSnapshot()).toBe(comparisonBefore);
          expect(
            host.querySelector<HTMLInputElement>(
              '[data-independent-comparison] input[name="emittedEnergy"]',
            )?.value,
          ).toBe("17");
        }
        if (fixture.worker) {
          expect(fixture.worker.channels.length).toBeGreaterThanOrEqual(2);
          expect(fixture.worker.session.acceptedPublication()?.recordingCheckpoint).toBeDefined();
          expect(reproduced.seed).toBe("9007199254740993");
          expect(reproduced.acceptedCheckpoint.scientificState).toEqual(
            fixture.tape.acceptedCheckpoint.scientificState,
          );
        }
        logger.log({ testId: `${paper}-source-to-embedded-owner`, outcome: "passed" });
      });
    }, 30_000);
  }

  test("all four full WorldChecks remain server rendered without a restore action or calculation", async () => {
    for (const paper of PAPERS) {
      const fixture = await guideFixture(paper);
      const before = fixture.owner.getSnapshot();
      try {
        const html = renderToStaticMarkup(
          <JourneyRecordingProvider navigation={fixture.navigation}>
            {fixture.element}
          </JourneyRecordingProvider>,
        );
        expect(html).toContain("Check it against the world");
        expect(html).toContain("data-world-check-quantity");
        expect(html).toContain("Later evidence, not on the 1904 shelf");
        expect(html).not.toContain("Restore saved calculation");
        expect(html).not.toContain("BAILOUT_TO_CLIENT_SIDE_RENDERING");
        expect(fixture.owner.getSnapshot()).toBe(before);
        if (fixture.worker) expect(fixture.worker.channels).toHaveLength(0);
      } finally {
        fixture.dispose();
      }
    }
    logger.log({ testId: "all-guides-remain-static-without-replay", outcome: "passed" });
  }, 30_000);

  for (const invalid of [false, true]) {
    test(`${invalid ? "invalid" : "tokenless"} arrival leaves the ordinary guide and comparison unchanged`, async () => {
      const fixture = await guideFixture("mass-energy");
      const address = new URL("http://localhost/discover/mass-energy/");
      if (invalid) {
        address.search = "journey=mass-energy&journey-source=unknown&journey-recording=invalid";
      }
      const before = fixture.owner.getSnapshot();
      const comparisonBefore = fixture.comparison?.getSnapshot();
      await mounted(fixture, address, async ({ host, state }) => {
        await waitForDom(
          () => state().phase === (invalid ? "invalid" : "none"),
          "Ordinary guide arrival must settle without touching the owner.",
        );
        expect(fixture.owner.getSnapshot()).toBe(before);
        expect(fixture.comparison?.getSnapshot()).toBe(comparisonBefore);
        expect(host.textContent).toContain("Check it against the world");
        expect(host.textContent).not.toContain("Restore saved calculation");
        expect(host.querySelector('[data-world-check-quantity="massChange"]')?.textContent).toBe(
          "−1.11 × 10⁻¹⁷ kg, or −1.11 × 10⁻¹⁴ g",
        );
        if (invalid) expect(host.textContent).toContain("You can continue using the guide.");
        else expect(host.querySelector("[data-journey-recording-return]")).toBeNull();
        logger.log({
          testId: `${invalid ? "invalid" : "tokenless"}-guide-arrival`,
          outcome: "passed",
        });
      });
    });
  }

  test("Back and persisted-page navigation replace the offered recording without replaying it", async () => {
    const fixture = await guideFixture("mass-energy");
    const address = await returnAddress(fixture);
    const before = fixture.owner.getSnapshot();
    await mounted(fixture, address, async ({ host, state }) => {
      await waitForDom(() => state().phase === "ready", "Initial return offer missing.");
      await act(async () => {
        window.history.replaceState(null, "", address.pathname);
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      await waitForDom(() => state().phase === "none", "Back inherited a later recording.");
      expect(host.querySelector("[data-journey-recording-return]")).toBeNull();
      expect(fixture.owner.getSnapshot()).toBe(before);
      await act(async () => {
        window.history.replaceState(null, "", address.href);
        window.dispatchEvent(new Event("pageshow"));
      });
      await waitForDom(() => state().phase === "ready", "The persisted entry lost its recording.");
      expect(fixture.owner.getSnapshot()).toBe(before);
      await act(async () => button(host).click());
      await waitForDom(
        () => state().phase === "restored",
        "Explicit restore after history failed.",
      );
      expect(fixture.owner.acceptedParameters()).toEqual(fixture.parameters);
      logger.log({ testId: "history-entry-owns-return-recording", outcome: "passed" });
    });
  });

  test("Cancel stops the real Brownian verification before the visible guide accepts a result", async () => {
    const fixture = await guideFixture("brownian-motion", { hold: (channel) => channel === 0 });
    assert(fixture.worker);
    const before = fixture.owner.getSnapshot();
    const address = await returnAddress(fixture);
    await mounted(fixture, address, async ({ host, state }) => {
      await waitForDom(() => state().phase === "ready", "Brownian return offer missing.");
      await act(async () => button(host).click());
      const trial = await fixture.worker?.channel(0);
      assert(trial);
      await trial.result;
      expect(state().phase).toBe("restoring");
      expect(fixture.owner.getSnapshot()).toBe(before);
      await act(async () => button(host, "Cancel restoration").click());
      await waitForDom(() => state().phase === "ready", "Cancellation did not return control.");
      await act(async () => trial.release());
      expect(fixture.owner.getSnapshot()).toBe(before);
      expect(fixture.worker?.channels).toHaveLength(1);
      expect(host.querySelector<HTMLInputElement>('input[name="a"]')?.value).toBe("0.5");
      expect(host.textContent).toContain("Restoration stopped. Accepted results remain available.");
      logger.log({ testId: "cancel-real-brownian-verification", outcome: "passed" });
    });
  }, 30_000);
});
