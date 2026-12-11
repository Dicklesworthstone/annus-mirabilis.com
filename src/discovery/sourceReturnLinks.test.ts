import { afterAll, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { attachSplitReader } from "../reader/split/controller.ts";
import { TestLogger } from "../testing/log/logger.ts";
import { installDom, uninstallDom } from "../testing/reactDom.ts";
import { mountCapstoneReturnLinks } from "./capstone/returnLinks.ts";
import { JOURNEY_SOURCE_NAVIGATION } from "./journeys/sourceNavigation.ts";
import type { SourceReturnContext } from "./sourceHandoff.ts";
import { mountSourceReturnLinks } from "./sourceReturnLinks.ts";

const logger = new TestLogger("source-return-native-links");
afterAll(() => logger.flush());
const navigation = JOURNEY_SOURCE_NAVIGATION.find((item) => item.paper === "mass-energy");
assert(navigation?.jumps[0]);
// The enhancer receives an already admitted context. Codec admission has its own real-owner tests.
const context: SourceReturnContext = {
  paper: "mass-energy",
  jumpId: navigation.jumps[0].id,
  recording: "already_admitted_recording",
};

async function mounted(
  markup: string,
  run: (root: HTMLElement, stop: () => void) => Promise<void>,
) {
  await installDom();
  let stop = () => {};
  try {
    window.history.replaceState(null, "", "/papers/mass-energy/s0/");
    const root = document.createElement("main");
    root.innerHTML = markup;
    document.body.append(root);
    stop = mountSourceReturnLinks(root, context, JOURNEY_SOURCE_NAVIGATION);
    await run(root, stop);
  } finally {
    stop();
    await uninstallDom();
  }
}

function anchor(root: HTMLElement, id: string): HTMLAnchorElement {
  const found = root.querySelector<HTMLAnchorElement>(`#${id}`);
  assert(found);
  return found;
}

describe("native continuation links keep an admitted calculation within its source paper", () => {
  test("real hrefs carry the context across relative, new-tab and fragment links", async () => {
    await mounted(
      '<a id="face" href="../view/german/?detail=3&amp;tape=reader-owned#s0-p4-s1" target="_blank">German</a><a id="passage" href="#s0-p6-s1">Passage</a>',
      async (root, stop) => {
        const face = anchor(root, "face");
        const href = face.getAttribute("href");
        expect(href).toContain("/papers/mass-energy/view/german/?detail=3&tape=reader-owned&");
        const url = new URL(face.href);
        expect(url.searchParams.get("journey-recording")).toBe(context.recording);
        expect(url.hash).toBe("#s0-p4-s1");
        expect(new URL(anchor(root, "passage").href).searchParams.get("journey-source")).toBe(
          context.jumpId,
        );
        expect(new URL(anchor(root, "passage").href).hash).toBe("#s0-p6-s1");
        stop();
        expect(face.getAttribute("href")).toBe(
          "../view/german/?detail=3&tape=reader-owned#s0-p4-s1",
        );
        expect(anchor(root, "passage").getAttribute("href")).toBe("#s0-p6-s1");
        logger.log({ testId: "native-links-and-exact-cleanup", outcome: "passed" });
      },
    );
  });

  test("no recording reaches another paper, lab, download or external site", async () => {
    const links = [
      "/papers/brownian-motion/s1/",
      "/lab/me-03/?tape=lab-owned",
      "https://external.test/papers/mass-energy/s0/",
      "mailto:reader@example.test",
      "/papers/mass-energy/s0/?journey=light-quanta",
      "/papers/mass-energy/s0/?journey-recording=someone_else",
    ];
    await mounted(
      links.map((href, index) => `<a id="link${index}" href="${href}">Link</a>`).join("") +
        '<a id="download" download href="/papers/mass-energy/s0/">Download</a><a id="frame" target="reader-frame" href="/papers/mass-energy/s0/">Frame</a>',
      async (root) => {
        for (const [index, href] of links.entries())
          expect(anchor(root, `link${index}`).getAttribute("href")).toBe(href);
        expect(anchor(root, "download").getAttribute("href")).toBe("/papers/mass-energy/s0/");
        expect(anchor(root, "frame").getAttribute("href")).toBe("/papers/mass-energy/s0/");
        logger.log({ testId: "navigation-boundaries", outcome: "passed" });
      },
    );
  });

  test("late reader links and native events get the same context before activation", async () => {
    await mounted("", async (root) => {
      const link = document.createElement("a");
      link.href = "/papers/mass-energy/view/english/#s0-p4-s1";
      root.append(link);
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
      expect(new URL(link.href).searchParams.get("journey-recording")).toBe(context.recording);
      for (const event of ["pointerdown", "focusin", "contextmenu", "auxclick", "click"]) {
        link.setAttribute("href", "/papers/mass-energy/view/parallel/?detail=2#s0-p6-s1");
        link.dispatchEvent(new Event(event, { bubbles: true, cancelable: true }));
        const url = new URL(link.href);
        expect(url.searchParams.get("journey-recording")).toBe(context.recording);
        expect(url.searchParams.get("detail")).toBe("2");
        expect(url.hash).toBe("#s0-p6-s1");
      }
      link.setAttribute("download", "");
      link.dispatchEvent(new Event("contextmenu", { bubbles: true }));
      expect(new URL(link.href).searchParams.has("journey-recording")).toBe(false);
      logger.log({ testId: "dynamic-links-and-native-events", outcome: "passed" });
    });
  });

  test("cleanup preserves another reader controller's fields and replacement destination", async () => {
    await mounted(
      '<a id="face" href="/papers/mass-energy/view/german/?detail=2#s0-p4-s1">German</a>',
      async (root, stop) => {
        const face = anchor(root, "face");
        const capstone = mountCapstoneReturnLinks(root, "mass-energy");
        try {
          expect(new URL(face.href).searchParams.get("fromCapstone")).toBe("mass-energy");
          stop();
          expect(new URL(face.href).searchParams.get("fromCapstone")).toBe("mass-energy");
          expect(new URL(face.href).searchParams.has("journey-recording")).toBe(false);
          expect(new URL(face.href).searchParams.get("detail")).toBe("2");
          expect(new URL(face.href).hash).toBe("#s0-p4-s1");
        } finally {
          capstone();
        }
        const nextStop = mountSourceReturnLinks(root, context, JOURNEY_SOURCE_NAVIGATION);
        face.setAttribute("href", "/lab/me-01/");
        nextStop();
        expect(face.getAttribute("href")).toBe("/lab/me-01/");
        logger.log({ testId: "cooperating-owners-and-cleanup", outcome: "passed" });
      },
    );
  });

  test("the real split reader's native refresh keeps its selected passage and the saved return", async () => {
    await mounted(
      `<div id="comparison" data-split-comparison data-split-section="s0">
        <fieldset hidden disabled data-split-controls>
          <select data-split-source-choice><option>german</option><option>english</option><option>parallel</option></select>
          <select data-split-companion-choice><option value="reading">reading</option><option value="results">results</option><option>facsimile</option></select>
        </fieldset>
        <nav data-split-tabs>
          <a id="split-source-tab" href="#split-source-pane" data-split-tab="source">Source</a>
          <a id="split-companion-tab" href="#split-companion-pane" data-split-tab="companion">Explanation</a>
        </nav>
        <div data-split-columns>
          <section id="split-source-pane" data-split-role="source">
            <h2 id="split-source-heading" data-split-source-label>Source</h2>
            <a id="standalone-source" data-split-source-face-link href="/papers/mass-energy/view/german/">Open source</a>
            <div data-split-source-content>
              <div data-split-source-row="s0-p4">
                <p data-split-language="german"><span id="s0-p4-s1">German source sentence</span></p>
                <p data-split-language="english"><span id="en-s0-p4-s1">English source sentence</span></p>
                <a data-split-go="companion" href="#pane-b--arg-me-two-ledgers">Explanation</a>
              </div>
            </div>
          </section>
          <section id="split-companion-pane" data-split-role="companion">
            <h2 id="split-companion-heading">Explanation</h2>
            <a id="standalone-reading" data-split-companion-face-link href="/papers/mass-energy/">Open explanation</a>
            <div data-split-explanation>
              <article id="pane-b--arg-me-two-ledgers"><span id="arg-me-two-ledgers">The two energy ledgers</span></article>
            </div>
            <div data-split-results hidden><p>The paper's result</p></div>
          </section>
        </div>
      </div>`,
      async (main, stopSource) => {
        const split = main.querySelector<HTMLElement>("#comparison");
        assert(split);
        stopSource();
        const search = new URLSearchParams({
          panes: "german,reading",
          detail: "full",
          notation: "modern",
          lens: "paper",
          units: "si",
          note: "private notebook text",
          tape: "reader-owned-tape",
          journey: context.paper,
          "journey-source": context.jumpId,
          "journey-recording": context.recording,
        });
        window.history.replaceState(
          null,
          "",
          `/papers/mass-energy/view/split/?${search}#en-s0-p4-s1`,
        );
        const stopSplit = attachSplitReader(split, {
          paper: "mass-energy",
          section: "s0",
          sections: ["s0"],
          argumentSections: { "arg-me-two-ledgers": "s0" },
          sectionHrefs: { s0: "/papers/mass-energy/view/split/" },
          faceHrefs: {
            german: "/papers/mass-energy/view/german/",
            english: "/papers/mass-energy/view/english/",
            parallel: "/papers/mass-energy/view/parallel/",
            gloss: "/papers/mass-energy/view/gloss/",
            reading: "/papers/mass-energy/",
            results: "/papers/mass-energy/view/results/",
            facsimile: "/papers/mass-energy/view/facsimile/",
          },
        });
        // The standalone reader intentionally strips unrelated fields. This establishes the
        // real refresh that the enclosing return owner must cooperate with during activation.
        expect(
          new URL(anchor(main, "standalone-source").href).searchParams.has("journey-recording"),
        ).toBe(false);
        const stopReturn = mountSourceReturnLinks(main, context, JOURNEY_SOURCE_NAVIGATION);
        try {
          expect(split.dataset.splitEnhanced).toBe("true");
          const events: readonly MouseEventInit[] = [{}, { ctrlKey: true }, { metaKey: true }];
          const activations = [
            ...events.map((options) => ({ type: "click", options })),
            ...["pointerdown", "contextmenu", "auxclick", "focusin"].map((type) => ({
              type,
              options: {},
            })),
          ];
          for (const id of ["standalone-source", "standalone-reading"]) {
            const link = anchor(main, id);
            for (const activation of activations) {
              link.setAttribute("href", "/papers/mass-energy/#old-selection");
              let seen: string | null = null;
              let prevented = true;
              const beforeNativeNavigation = (event: Event) => {
                // Inspect before a MutationObserver can repair the href. The actual descendant
                // split controller has already rebuilt it in this event's bubbling phase.
                seen = link.href;
                prevented = event.defaultPrevented;
                event.preventDefault();
              };
              document.addEventListener(activation.type, beforeNativeNavigation, { once: true });
              link.dispatchEvent(
                new MouseEvent(activation.type, {
                  bubbles: true,
                  cancelable: true,
                  ...activation.options,
                }),
              );
              assert(seen, `The ${activation.type} must bubble through the real split reader.`);
              expect(prevented).toBe(false);
              const address = new URL(seen);
              expect(address.pathname).toBe(
                id === "standalone-source"
                  ? "/papers/mass-energy/view/german/"
                  : "/papers/mass-energy/",
              );
              expect(address.hash).toBe(
                id === "standalone-source" ? "#s0-p4-s1" : "#arg-me-two-ledgers",
              );
              expect(address.searchParams.get("detail")).toBe("full");
              expect(address.searchParams.get("notation")).toBe("modern");
              expect(address.searchParams.get("lens")).toBe("paper");
              expect(address.searchParams.get("units")).toBe("si");
              expect(address.searchParams.get("journey")).toBe(context.paper);
              expect(address.searchParams.get("journey-source")).toBe(context.jumpId);
              expect(address.searchParams.get("journey-recording")).toBe(context.recording);
              expect(address.searchParams.has("note")).toBe(false);
              expect(address.searchParams.has("tape")).toBe(false);
              expect(address.searchParams.has("panes")).toBe(false);
            }
          }
          logger.log({ testId: "real-split-controller-native-activation", outcome: "passed" });
        } finally {
          stopReturn();
          stopSplit();
        }
      },
    );
  });
});
