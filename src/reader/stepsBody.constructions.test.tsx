import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FoundationConstruction } from "../components/foundations/FoundationConstruction.tsx";
import { installDom, uninstallDom } from "../testing/reactDom.ts";
import type { MountedConstruction } from "./lessonBody.ts";
import { forgetStepsPages, loadStepsBody, unmountStepsConstructions } from "./stepsBody.ts";

const ARGUMENT = "arg-bm-diffusion-equation";
const SECTION = "/papers/brownian-motion/s4/";
const owners: MountedConstruction[] = [];

beforeEach(async () => {
  await installDom();
  forgetStepsPages();
});

afterEach(async () => {
  await act(async () => {
    for (const owner of owners.splice(0)) owner.unmount();
    unmountStepsConstructions();
  });
  await uninstallDom();
});

/** The section's construction markup comes from the real dispatcher and numerical owners. */
function section(...ids: string[]): string {
  const lessons = ids.map((id) =>
    renderToStaticMarkup(
      <aside className="foundation-inline">
        <h4>{id}</h4>
        <div className="foundation-lesson">
          <p>The tool for this step.</p>
          <FoundationConstruction foundationId={id} headingLevel={5} />
          <p>The same interrupted argument.</p>
        </div>
      </aside>,
    ),
  );
  return `<article id="${ARGUMENT}"><details class="local-steps" data-reading="2"><summary>Show every step</summary>${lessons.join("")}</details></article>`;
}

function placeholder(): HTMLElement {
  document.body.innerHTML = `<article id="${ARGUMENT}"><details open class="local-steps" data-reading="2"><summary>Show every step</summary><div data-steps-body="${ARGUMENT}" data-steps-src="${SECTION}"><a href="${SECTION}#${ARGUMENT}">Open the steps</a></div></details></article>`;
  return document.querySelector<HTMLElement>("[data-steps-body]") as HTMLElement;
}

const from = (html: string): typeof fetch => (async () => new Response(html)) as typeof fetch;

async function load(...ids: string[]) {
  const p = placeholder();
  let result: string | undefined;
  await act(async () => {
    result = await loadStepsBody(p, {
      fetch: from(section(...ids)),
      onMount: (owner) => owners.push(owner),
    });
  });
  expect(result).toBe("loaded");
}

describe("live worked lessons in a whole paper's expanded steps", () => {
  test("the derivative lesson mounts its two constructions once and its frequency control works", async () => {
    await load("derivatives");
    expect(owners.length).toBe(1);
    expect(document.querySelectorAll('[data-foundation-construction="derivatives"]').length).toBe(
      2,
    );
    expect(document.querySelectorAll(".nudge-sensitivity-demo").length).toBe(1);
    const demo = document.querySelector(".nudge-sensitivity-demo") as HTMLElement;
    const before = demo.querySelector(".nudge-readout")?.textContent;
    const largeStep = demo.querySelector<HTMLButtonElement>("button");
    expect(largeStep?.closest("fieldset")?.disabled).toBe(false);
    expect(largeStep?.getAttribute("aria-pressed")).toBe("false");
    await act(async () => largeStep?.click());
    expect(largeStep?.getAttribute("aria-pressed")).toBe("true");
    expect(demo.querySelector(".nudge-readout")?.textContent).not.toBe(before);
    expect(document.querySelectorAll("h5.construction-title").length).toBe(2);
    expect(document.body.textContent).toContain("The same interrupted argument.");
  });

  test("Taylor's extension appears once, becomes operable, and updates the accepted comparison", async () => {
    await load("taylor-expansion");
    expect(owners.length).toBe(1);
    expect(
      document.querySelectorAll('[data-foundation-construction="taylor-expansion"]').length,
    ).toBe(1);
    expect(document.querySelectorAll(".taylor-binomial-extension").length).toBe(1);
    expect(document.querySelector('[data-taylor-output="exact"]')?.textContent).toBe("0.250000");
    const input = document.querySelector<HTMLInputElement>('input[name="taylor-speed"]');
    expect(input?.closest("fieldset")?.disabled).toBe(false);
    await act(async () => {
      if (input) {
        input.value = "0.8";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await act(async () => {
      document
        .querySelector("form")
        ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(document.querySelector('[data-taylor-output="exact"]')?.textContent).toBe("0.666667");
    expect(document.querySelectorAll('[data-taylor-output="exact"]').length).toBe(1);
  });

  test("two occurrences of one lesson keep separate live constructions", async () => {
    await load("error-and-inference", "error-and-inference");
    expect(owners.length).toBe(2);
    const lessons = [...document.querySelectorAll<HTMLElement>(".foundation-lesson")];
    expect(lessons.length).toBe(2);
    for (const lesson of lessons)
      expect(
        lesson.querySelectorAll('[data-foundation-construction="error-and-inference"]').length,
      ).toBe(2);
    const first = lessons[0] as HTMLElement;
    const second = lessons[1] as HTMLElement;
    const untouched = second.textContent;
    const choices = [...first.querySelectorAll<HTMLButtonElement>("button")].filter((button) =>
      button.textContent?.endsWith(" experiments"),
    );
    const choice = choices.find((button) => button.getAttribute("aria-pressed") === "false");
    expect(choice).toBeDefined();
    const before = first.querySelector('[role="status"]')?.textContent;
    await act(async () => choice?.click());
    expect(first.querySelector('[role="status"]')?.textContent).not.toBe(before);
    expect(second.textContent).toBe(untouched);
  });
});

describe("steps loading belongs to the reading route that requested it", () => {
  test("aborting an in-flight load leaves the original link available to a new owner", async () => {
    const p = placeholder();
    const details = p.closest("details") as HTMLDetailsElement;
    let resolveResponse!: (value: Response) => void;
    const response = new Promise<Response>((resolve) => {
      resolveResponse = resolve;
    });
    const controller = new AbortController();
    const abandoned = loadStepsBody(p, {
      fetch: (() => response) as typeof fetch,
      signal: controller.signal,
      mount: () => {
        throw new Error("An abandoned request must never mount.");
      },
    });
    expect(details.getAttribute("aria-busy")).toBe("true");
    controller.abort();
    expect(details.hasAttribute("aria-busy")).toBe(false);
    expect(details.dataset.stepsState).not.toBe("loading");
    const current = loadStepsBody(p, {
      onMount: (owner) => owners.push(owner),
    });
    await act(async () => {
      resolveResponse(new Response(section("taylor-expansion")));
      expect(await abandoned).toBe("skipped");
      expect(await current).toBe("loaded");
    });
    expect(owners.length).toBe(1);
    expect(details.dataset.stepsState).toBe("loaded");
    expect(details.hasAttribute("aria-busy")).toBe(false);
  });

  test("a section arriving after its passage was removed never mounts an invisible construction", async () => {
    const p = placeholder();
    let resolveResponse!: (value: Response) => void;
    const response = new Promise<Response>((resolve) => {
      resolveResponse = resolve;
    });
    const loading = loadStepsBody(p, {
      fetch: (() => response) as typeof fetch,
      mount: () => {
        throw new Error("A detached passage must never mount.");
      },
    });
    p.closest("article")?.remove();
    resolveResponse(new Response(section("derivatives")));
    expect(await loading).toBe("skipped");
  });

  test("a construction finishing after cancellation is disposed instead of adopted", async () => {
    const p = placeholder();
    const controller = new AbortController();
    let finishMount!: (value: MountedConstruction) => void;
    let mountStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      mountStarted = resolve;
    });
    const mounting = new Promise<MountedConstruction>((resolve) => {
      finishMount = resolve;
    });
    let unmounts = 0;
    const loading = loadStepsBody(p, {
      fetch: from(section("derivatives")),
      signal: controller.signal,
      onMount: (owner) => owners.push(owner),
      mount: () => {
        mountStarted();
        return mounting;
      },
    });
    await started;
    controller.abort();
    finishMount({
      unmount: () => {
        unmounts++;
      },
    });
    expect(await loading).toBe("skipped");
    expect(unmounts).toBe(1);
    expect(owners.length).toBe(0);
  });
});
