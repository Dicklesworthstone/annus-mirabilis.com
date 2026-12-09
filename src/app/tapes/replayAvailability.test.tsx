import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { LabTapes } from "../../components/lab/LabTapes.tsx";
import sessionReplay from "../../generated/session-replay.json";
import Page from "./[tape]/page.tsx";
import TapesIndex from "./page.tsx";

async function renderTape(id: string) {
  const { document } = new Window();
  document.body.innerHTML = renderToStaticMarkup(
    await Page({ params: Promise.resolve({ tape: id }) }),
  );
  return document;
}

test("a superseded moving-mirror recording opens the current replay in the same laboratory", async () => {
  const current = "compare-mirror-motion-2026-12-01";
  expect(sessionReplay["moving-mirror"]).toBe(false);
  expect(sessionReplay[current]).toBe(true);
  const page = await renderTape("moving-mirror");
  const alternatives = page.querySelector('section[aria-labelledby="recording-availability"]');
  expect(alternatives?.textContent).toContain("could not reproduce every recorded checkpoint");
  const hrefs = Array.from(alternatives?.querySelectorAll("a") ?? [], (a) =>
    a.getAttribute("href"),
  );
  expect(hrefs).toContain(`/lab/sr-11/?walkthrough=${current}`);
  for (const href of hrefs) expect(href).toStartWith("/lab/sr-11/?walkthrough=");
  expect(page.querySelector('a[href*="walkthrough=moving-mirror&stop="]')).toBeTruthy();
  expect((await renderTape(current)).querySelector("#recording-availability")).toBeNull();
});

test("worker recordings open in their laboratory and identify the runtime that reproduced their readings", async () => {
  for (const [id, lab, engine] of [
    ["einstein-0-8-micron", "bm-01", "JavaScriptCore"],
    ["perrins-count-2026-12-09", "bm-07", "V8"],
    ["bm-05-coin-to-bell-2026-12-09", "bm-05", "V8"],
  ] as const) {
    expect(sessionReplay[id]).toBe(true);
    const page = await renderTape(id);
    const section = page.querySelector('section[aria-labelledby="verified-worker-recording"]');
    expect(section?.textContent).toContain(engine);
    expect(section?.querySelector("a")?.getAttribute("href")).toBe(
      `/lab/${lab}/?walkthrough=${id}`,
    );
  }
  const archive = await renderTape("perrins-count");
  const section = archive.querySelector('section[aria-labelledby="recording-availability"]');
  expect(section?.textContent).toContain("V8");
  expect(
    section?.querySelector('a[href="/lab/bm-07/?walkthrough=perrins-count-2026-12-09"]'),
  ).toBeTruthy();
});

test("an older recording with no verified alternative still opens its instrument", async () => {
  const page = await renderTape("charge-current");
  expect(page.querySelector("#recording-availability")).toBeTruthy();
  expect(page.querySelector('a[href^="/lab/sr-12/"]')).toBeTruthy();
});

test("the index and instrument navigation offer current walkthroughs before historical recordings", () => {
  const { document } = new Window();
  const current = "compare-mirror-motion-2026-12-01";
  const historical = "moving-mirror";
  const currentHref = `/tapes/${current}/`;
  const historicalHref = `/tapes/${historical}/`;
  const index = renderToStaticMarkup(TapesIndex());
  for (const html of [index, renderToStaticMarkup(<LabTapes lab="sr-11" />)]) {
    document.body.innerHTML = html;
    const links = [...document.querySelectorAll("a")].map((link) => link.getAttribute("href"));
    expect(links.indexOf(currentHref)).toBeGreaterThanOrEqual(0);
    expect(links.indexOf(historicalHref)).toBeGreaterThan(links.indexOf(currentHref));
  }
  document.body.innerHTML = index;
  expect(document.querySelector(`a[href="/lab/sr-11/?walkthrough=${current}"]`)).toBeTruthy();
  expect(document.querySelector(`a[href="/lab/sr-11/?walkthrough=${historical}"]`)).toBeNull();
});
