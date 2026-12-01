import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import { renderToStaticMarkup } from "react-dom/server";
import sessionReplay from "../../generated/session-replay.json";
import Page from "./[tape]/page.tsx";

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

test("a worker recording outside the synchronous replay check is not labelled obsolete", async () => {
  expect(Object.hasOwn(sessionReplay, "einstein-0-8-micron")).toBe(false);
  expect(
    (await renderTape("einstein-0-8-micron")).querySelector("#recording-availability"),
  ).toBeNull();
});

test("an older recording with no verified alternative still opens its instrument", async () => {
  const page = await renderTape("charge-current");
  expect(page.querySelector("#recording-availability")).toBeTruthy();
  expect(page.querySelector('a[href^="/lab/sr-12/"]')).toBeTruthy();
});
