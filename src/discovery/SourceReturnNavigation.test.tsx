import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { ME03_DEFAULTS } from "../experiments/me03/definition.ts";
import { createMe03Session } from "../experiments/me03/session.ts";
import { ME03_TAPE } from "../experiments/me03/tape.ts";
import {
  decodeTapePermalinkInBrowser,
  encodeTapePermalinkInBrowser,
} from "../experiments/permalink/browserCodec.ts";
import { captureSynchronousScientificTape } from "../experiments/permalink/synchronousScientificTape.ts";
import { TestLogger } from "../testing/log/logger.ts";
import { installDom, uninstallDom, waitForDom } from "../testing/reactDom.ts";
import { JOURNEY_SOURCE_NAVIGATION } from "./journeys/sourceNavigation.ts";
import SourceReturnNavigation from "./SourceReturnNavigation.tsx";
import { buildSourceHandoffHref } from "./sourceHandoff.ts";

const logger = new TestLogger("source-return-reader-ui");
afterAll(() => logger.flush());
const navigation = JOURNEY_SOURCE_NAVIGATION.find((item) => item.paper === "mass-energy");
assert(navigation);
const jump = navigation.jumps[0];
assert(jump);
let source: URL;
let encoded: string;
beforeAll(async () => {
  const session = createMe03Session("reader-return-real-me03");
  assert(session.apply({ ...ME03_DEFAULTS, emittedEnergy: 19 }).kind === "accepted");
  const captured = await captureSynchronousScientificTape(ME03_TAPE, session);
  assert(captured.kind === "captured");
  encoded = await encodeTapePermalinkInBrowser(captured.tape, { includePredictions: false });
  const href = buildSourceHandoffHref(jump.id, encoded, navigation);
  assert(href);
  source = new URL(href, "http://localhost/");
});

async function mounted(
  run: (
    main: HTMLElement,
    render: (path: string, search: string) => Promise<void>,
  ) => Promise<void>,
) {
  await installDom();
  const main = document.createElement("main");
  document.body.append(main);
  const root = createRoot(main);
  const render = async (path: string, search: string) => {
    window.history.replaceState(
      null,
      "",
      `${path}${search ? `?${search.replace(/^\?/, "")}` : ""}`,
    );
    await act(async () => {
      root.render(
        <>
          <SourceReturnNavigation
            pathname={path}
            search={search}
            navigation={JOURNEY_SOURCE_NAVIGATION}
          />
          <article>
            <p id="s0-p4-s1">The source remains readable.</p>
            <a data-reading-face href="/papers/mass-energy/view/german/?detail=2#s0-p4-s1">
              German
            </a>
            <a data-other-lab href="/lab/me-01/">
              Source laboratory
            </a>
          </article>
        </>,
      );
    });
  };
  try {
    await run(main, render);
  } finally {
    await act(async () => root.unmount());
    await uninstallDom();
  }
}

const returnLink = (main: HTMLElement) => main.querySelector<HTMLAnchorElement>("nav a");

describe("the reader returns to the calculation that sent it to the source", () => {
  test("the entire paper stays server rendered without a query hook or suspended content", async () => {
    const { default: PapersLayout } = await import("../app/papers/layout.tsx");
    const html = renderToStaticMarkup(
      <PapersLayout>
        <article id="source">Visible without JavaScript</article>
      </PapersLayout>,
    );
    expect(html).toBe('<article id="source">Visible without JavaScript</article>');
    logger.log({ testId: "no-script-source-content", outcome: "passed" });
  });

  test("a real recording offers a same-owner return and enhances source views without changing source labs", async () => {
    await mounted(async (main, render) => {
      await render(source.pathname, source.search);
      await waitForDom(
        () => returnLink(main) !== null,
        "The admitted real recording should offer the guide's embedded experiment.",
      );
      const link = returnLink(main);
      assert(link);
      const returned = new URL(link.href);
      expect(returned.pathname).toBe("/discover/mass-energy/");
      expect(returned.hash).toBe("#step-06");
      expect(returned.searchParams.has("tape")).toBe(false);
      expect(returned.searchParams.get("journey-source")).toBe(jump.id);
      expect(returned.searchParams.get("journey-recording")).toBe(encoded);
      const decoded = await decodeTapePermalinkInBrowser(
        returned.searchParams.get("journey-recording") ?? "",
      );
      assert(decoded.kind === "success");
      expect(decoded.tape.initialConditions.emittedEnergy).toBe(19);
      const standalone = main.querySelector<HTMLAnchorElement>('nav a[href^="/lab/"]');
      assert(standalone);
      expect(new URL(standalone.href).pathname).toBe("/lab/me-03/");
      expect(new URL(standalone.href).searchParams.get("tape")).toBe(encoded);
      const face = main.querySelector<HTMLAnchorElement>("[data-reading-face]");
      assert(face);
      expect(new URL(face.href).searchParams.get("journey-recording")).toBe(encoded);
      expect(new URL(face.href).hash).toBe("#s0-p4-s1");
      expect(main.querySelector("[data-other-lab]")?.getAttribute("href")).toBe("/lab/me-01/");
      expect(main.textContent).toContain("The source remains readable.");
      logger.log({ testId: "real-recording-reader-return", outcome: "passed" });
    });
  });

  test("same-paper face changes retain the admitted return; malformed explicit context replaces it", async () => {
    await mounted(async (main, render) => {
      await render(source.pathname, source.search);
      await waitForDom(() => returnLink(main) !== null, "Initial return missing.");
      await render("/papers/mass-energy/view/parallel/", "detail=3");
      await waitForDom(() => returnLink(main) !== null, "Face switch lost the admitted return.");
      expect(new URL(returnLink(main)?.href ?? "").searchParams.get("journey-recording")).toBe(
        encoded,
      );
      await render(
        source.pathname,
        "journey=mass-energy&journey-source=unknown&journey-recording=bad",
      );
      await waitForDom(
        () => main.querySelector('[role="status"]') !== null,
        "Invalid context did not explain its refusal.",
      );
      expect(returnLink(main)).toBeNull();
      expect(main.querySelector("[data-reading-face]")?.getAttribute("href")).toBe(
        "/papers/mass-energy/view/german/?detail=2#s0-p4-s1",
      );
      await render("/papers/light-quanta/s1/", "");
      expect(returnLink(main)).toBeNull();
      logger.log({ testId: "face-retention-and-invalid-replacement", outcome: "passed" });
    });
  });

  test("Back to a tokenless entry cannot inherit a later calculation", async () => {
    await mounted(async (main, render) => {
      await render(source.pathname, source.search);
      await waitForDom(() => returnLink(main) !== null, "Initial return missing.");
      await act(async () => {
        window.history.replaceState(null, "", source.pathname);
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      await render(source.pathname, "");
      expect(returnLink(main)).toBeNull();
      expect(main.querySelector("[data-reading-face]")?.getAttribute("href")).not.toContain(
        "journey-recording",
      );
      logger.log({ testId: "historical-entry-has-own-context", outcome: "passed" });
    });
  });

  test("an older asynchronous decode cannot replace a new invalid address", async () => {
    await mounted(async (main, render) => {
      await render(source.pathname, source.search);
      await render(source.pathname, "journey-recording=invalid");
      await waitForDom(
        () => main.querySelector('[role="status"]') !== null,
        "New invalid context should settle.",
      );
      await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 25)));
      expect(returnLink(main)).toBeNull();
      expect(main.textContent).toContain("The source remains readable.");
      logger.log({ testId: "async-decode-generation", outcome: "passed" });
    });
  });

  test("history accepts equivalent encoded reader queries without losing the saved return", async () => {
    await mounted(async (main, render) => {
      const raw = `${source.search}&open=term:energy&note=two%20words`;
      const normalized = new URLSearchParams(raw).toString();
      await render(source.pathname, normalized);
      await waitForDom(() => returnLink(main) !== null, "Initial return missing.");
      await act(async () => {
        window.history.replaceState(null, "", source.pathname + raw);
        window.dispatchEvent(new Event("pageshow"));
      });
      await waitForDom(
        () => returnLink(main) !== null,
        "Equivalent query bytes hid the restored return.",
      );
      expect(new URL(returnLink(main)?.href ?? "").searchParams.get("journey-recording")).toBe(
        encoded,
      );
      logger.log({ testId: "history-query-normalization", outcome: "passed" });
    });
  });
});
