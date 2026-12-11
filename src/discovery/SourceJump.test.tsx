import { afterAll, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import type { SourceJump as SourceJumpType } from "../content/schemas/journey.ts";
import { ME03_DEFAULTS } from "../experiments/me03/definition.ts";
import { createMe03Session } from "../experiments/me03/session.ts";
import { ME03_TAPE } from "../experiments/me03/tape.ts";
import { decodeTapePermalinkInBrowser } from "../experiments/permalink/browserCodec.ts";
import { captureSynchronousScientificTape } from "../experiments/permalink/synchronousScientificTape.ts";
import type { TapeV2 } from "../experiments/permalink/types.ts";
import { chapterInvestigationSession } from "../reader/chapterInvestigationSession.ts";
import { TestLogger } from "../testing/log/logger.ts";
import { createContainer, installDom, uninstallDom, waitForDom } from "../testing/reactDom.ts";
import {
  JourneyRecordingProvider,
  useJourneyRecordingPublisher,
} from "./JourneyRecordingContext.tsx";
import { JOURNEY_SOURCE_NAVIGATION } from "./journeys/sourceNavigation.ts";
import { SOURCE_JUMPS } from "./massEnergy/journeyIV.ts";
import { SourceJump } from "./SourceJump.tsx";
import { FIXTURE_JOURNEY_BROWNIAN } from "./testing/fixtureJourney.ts";

const logger = new TestLogger("journey-source-jump");
afterAll(() => logger.flush());

describe("SourceJump component rendering", () => {
  const jump = FIXTURE_JOURNEY_BROWNIAN.sourceJumps[0];
  if (!jump) throw new Error("Missing sourceJumps fixture");

  test("renders jump label, pointer text, and correct href to the paper section", () => {
    const html = renderToStaticMarkup(<SourceJump jump={jump} />);

    expect(html).toContain("Read Section 4: On the movement of suspended particles");
    expect(html).toContain(
      "This is where the paper connects the diffusion coefficient to osmotic pressure.",
    );
    expect(html).toContain('href="/papers/brownian-motion/s4/#s4-p1"');
    expect(html).toContain("pred-bm-diffusion");
  });

  /*
   * A pointer into the paper reads as a note in the margin, not a warning (dispatch 276). It was a
   * box ringed in the accent with a red monospace "IN THE 1905 PAPER" and a red-bordered button,
   * 3 to 4 times on each journey (the most red on light quanta's page after the forks), and it
   * printed the build's weave predicate id ("predicate: pred-...") to the reader.
   */
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  test("the weave predicate is kept for the build, not printed to the reader", () => {
    const html = renderToStaticMarkup(<SourceJump jump={jump} />);
    expect(html).toContain('data-weave-predicate="pred-bm-diffusion"');
    expect(text(html)).not.toContain("pred-bm-diffusion");
    expect(text(html)).not.toContain("predicate:");
  });

  test("it is styled by its stylesheet, draws no accent, and its way into the paper is a link", () => {
    const html = renderToStaticMarkup(<SourceJump jump={jump} />);
    expect(html).not.toContain("style=");
    expect(html).toContain('class="source-jump"');
    expect(html).not.toContain('class="button"');
    const css = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "journeySkeleton.css"),
      "utf8",
    );
    const rules = [...css.matchAll(/(\.source-jump[^{]*)\{([^}]*)\}/g)];
    expect(rules.length).toBeGreaterThan(0);
    for (const [, selector, body] of rules)
      expect(`${selector}{${body}}`).not.toContain("--accent");
  });
});

describe("the source link carries the primary laboratory's current recording", () => {
  const jump = SOURCE_JUMPS[0];
  const navigation = JOURNEY_SOURCE_NAVIGATION.find((item) => item.paper === "mass-energy");
  assert(jump && navigation);
  const plainHref = `/papers/mass-energy/#${jump.targetAnchor}`;
  let serial = 0;
  const owner = () => chapterInvestigationSession(createMe03Session(`source-jump-${++serial}`));
  type Owner = ReturnType<typeof owner>;

  async function captured(session: Owner) {
    const result = await captureSynchronousScientificTape(ME03_TAPE, session);
    assert(result.kind === "captured", JSON.stringify(result));
    return result.tape;
  }

  function Publisher({ session, tape }: { session: Owner; tape: TapeV2 }) {
    useJourneyRecordingPublisher(
      "me-03",
      {
        notice: "",
        shareTape: null,
        recordingTape: tape,
        readoutOwner: { binding: ME03_TAPE, session },
      },
      true,
    );
    return null;
  }

  const page = (session: Owner, tape: TapeV2, target: SourceJumpType = jump) => {
    return (
      <JourneyRecordingProvider navigation={navigation}>
        <Publisher session={session} tape={tape} />
        <SourceJump jump={target} />
      </JourneyRecordingProvider>
    );
  };

  function sourceLink(host: HTMLElement) {
    const link = host.querySelector<HTMLAnchorElement>(".source-jump a");
    assert(link, "The authored source jump must remain a native anchor.");
    return link;
  }

  function hasRecording(link: HTMLAnchorElement) {
    return new URL(link.href).searchParams.has("journey-recording");
  }

  async function savedTape(link: HTMLAnchorElement) {
    const encoded = new URL(link.href).searchParams.get("journey-recording");
    assert(encoded);
    const result = await decodeTapePermalinkInBrowser(encoded);
    assert(result.kind === "success", JSON.stringify(result));
    return result.tape;
  }

  test("server markup inside the provider remains the authored ordinary source link", async () => {
    const session = owner();
    const html = renderToStaticMarkup(page(session, await captured(session)));
    expect(html).toContain(`href="${plainHref}"`);
    expect(html).not.toContain("journey-recording");
    expect(html).not.toContain("journey-source");
    logger.log({ testId: "plain-source-without-javascript", outcome: "passed" });
  });

  test("the mounted native link contains a real ME03 checkpoint without private predictions", async () => {
    const session = owner();
    session.apply({ ...ME03_DEFAULTS, emittedEnergy: 31 });
    const original = await captured(session);
    const tape: TapeV2 = {
      ...original,
      predictions: [
        {
          promptId: "me-03-predict-sealed-box",
          form: "verbal",
          payload: { choiceIndex: 1, choiceText: "My private source-reading explanation." },
        },
      ],
    };
    await installDom();
    const host = createContainer();
    const root = createRoot(host);
    try {
      await act(async () => root.render(page(session, tape)));
      const link = sourceLink(host);
      await waitForDom(
        () => hasRecording(link),
        "The source link should carry the accepted calculation.",
      );
      const href = new URL(link.href);
      expect(href.pathname).toBe("/papers/mass-energy/");
      expect(href.hash).toBe(`#${jump.targetAnchor}`);
      expect(href.searchParams.get("journey")).toBe("mass-energy");
      expect(href.searchParams.get("journey-source")).toBe(jump.id);
      expect(href.searchParams.has("tape")).toBe(false);
      const saved = await savedTape(link);
      expect(saved.initialConditions.emittedEnergy).toBe(31);
      expect(saved.acceptedCheckpoint.digest).toBe(original.acceptedCheckpoint.digest);
      expect(saved.predictions).toBeUndefined();
      logger.log({ testId: "ready-native-source-link-and-privacy", outcome: "passed" });
    } finally {
      await act(async () => root.unmount());
      host.remove();
      await uninstallDom();
    }
  });

  test("every native entry point drops a refused recording before React renders", async () => {
    const session = owner();
    const tape = await captured(session);
    await installDom();
    const host = createContainer();
    const root = createRoot(host);
    try {
      await act(async () => root.render(page(session, tape)));
      const link = sourceLink(host);
      // Prevent the test document from navigating; the component still handles real DOM events.
      link.addEventListener("click", (event) => event.preventDefault());
      link.addEventListener("auxclick", (event) => event.preventDefault());
      for (const type of ["pointerdown", "focusin", "contextmenu", "auxclick", "click"]) {
        await waitForDom(
          () => hasRecording(link),
          `The source recording should be ready before ${type}.`,
        );
        const before = link.getAttribute("href");
        await act(async () => {
          session.validationStateChanged("invalid");
          expect(session.getSnapshot().status).toBe("refused");
          expect(link.getAttribute("href")).toBe(before);
          link.dispatchEvent(
            type === "focusin"
              ? new FocusEvent(type, { bubbles: true })
              : new MouseEvent(type, {
                  bubbles: true,
                  cancelable: true,
                  button: type === "auxclick" ? 1 : 0,
                }),
          );
          expect(link.getAttribute("href")).toBe(plainHref);
        });
        await act(async () => session.validationStateChanged("restored"));
      }
      logger.log({ testId: "native-link-refused-before-render", outcome: "passed" });
    } finally {
      await act(async () => root.unmount());
      host.remove();
      await uninstallDom();
    }
  });

  test("a synchronous owner pending publication cannot carry the previous result", async () => {
    const session = owner();
    let tape = await captured(session);
    await installDom();
    const host = createContainer();
    const root = createRoot(host);
    let unsubscribe = () => {};
    try {
      await act(async () => root.render(page(session, tape)));
      const link = sourceLink(host);
      await waitForDom(() => hasRecording(link), "The initial checkpoint should be ready.");
      let observedPending = 0;
      unsubscribe = session.subscribe(() => {
        if (session.getSnapshot().status !== "pending") return;
        observedPending++;
        link.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
        expect(link.getAttribute("href")).toBe(plainHref);
      });
      await act(async () => {
        expect(session.apply({ ...ME03_DEFAULTS, emittedEnergy: 58 }).kind).toBe("accepted");
        expect(link.getAttribute("href")).toBe(plainHref);
      });
      expect(observedPending).toBeGreaterThan(0);
      expect(hasRecording(link)).toBe(false);
      tape = await captured(session);
      await act(async () => root.render(page(session, tape)));
      await waitForDom(
        () => hasRecording(link),
        "Only the newly captured calculation may rejoin the source link.",
      );
      expect((await savedTape(link)).initialConditions.emittedEnergy).toBe(58);
      logger.log({ testId: "native-link-pending-before-render", outcome: "passed" });
    } finally {
      unsubscribe();
      await act(async () => root.unmount());
      host.remove();
      await uninstallDom();
    }
  });

  test("only the registered jump, paper path, and anchor can receive a recording", async () => {
    const session = owner();
    const tape = await captured(session);
    await installDom();
    const host = createContainer();
    const root = createRoot(host);
    try {
      await act(async () => root.render(page(session, tape)));
      const link = sourceLink(host);
      await waitForDom(
        () => hasRecording(link),
        "The authored source should receive the recording first.",
      );
      for (const changed of [
        { ...jump, id: "not-an-authored-source-jump" },
        { ...jump, section: "s1" },
        { ...jump, targetAnchor: "not-the-authored-passage" },
      ]) {
        await act(async () => root.render(page(session, tape, changed)));
        link.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
        expect(hasRecording(link)).toBe(false);
        expect(new URL(link.href).hash).toBe(`#${changed.targetAnchor}`);
      }
      logger.log({ testId: "only-authored-source-destination", outcome: "passed" });
    } finally {
      await act(async () => root.unmount());
      host.remove();
      await uninstallDom();
    }
  });
});
