import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseYaml } from "../../content/provenance/yaml.ts";
import { validateExperiment } from "../../content/schemas/experiment.ts";
import { exportMarkup } from "../../testing/exportMarkup.ts";
import { installDom, uninstallDom } from "../../testing/reactDom.ts";
import { AVOGADRO_DEFAULTS, encodeAvogadroParameters } from "../avogadro/definition.ts";
import { evaluateAvogadro } from "../avogadro/session.ts";
import { ExperimentDispatch } from "../dispatch.tsx";
import { renderEmbeddedLaboratory } from "../embed/adapters.tsx";
import { RetainedSessionProvider } from "../store/retainedSession.tsx";
import { createSessionRetention } from "../store/sessionRetention.ts";
import { READER_VIEW_LOADERS } from "./readerViewLoaders.ts";

const roots: Root[] = [];
const caches: ReturnType<typeof createSessionRetention>[] = [];
beforeEach(installDom);
afterEach(async () => {
  await act(async () => {
    for (const root of roots.splice(0)) root.unmount();
  });
  for (const cache of caches.splice(0)) cache.dispose();
  await uninstallDom();
});

async function waitForLab(container: HTMLElement) {
  for (let tick = 0; tick < 100; tick += 1) {
    const lab = container.querySelector<HTMLElement>(
      '[data-instrument-id="avogadro-lab"][data-instance-id]',
    );
    if (lab) return lab;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  throw new Error("The registered Avogadro view did not mount.");
}

async function mount(element: ReactNode) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => root.render(element));
  return { root, container };
}

function readerView(instanceId: string) {
  return (
    <ExperimentDispatch
      id="avogadro-lab"
      instanceId={instanceId}
      viewLoaders={READER_VIEW_LOADERS}
    />
  );
}

function accepted(lab: HTMLElement) {
  return {
    instance: lab.dataset.instanceId,
    run: lab.dataset.runId,
    revision: lab.dataset.snapshotVersion,
    radiusKnown: lab.querySelector<HTMLSelectElement>('[name="radiusKnown"]')?.value,
    readings: [...lab.querySelectorAll("span[data-quantity-id]")].map((node) => node.textContent),
  };
}

async function withholdRadius(lab: HTMLElement) {
  const field = lab.querySelector<HTMLSelectElement>('select[name="radiusKnown"]');
  const form = lab.querySelector<HTMLFormElement>(
    'form[aria-label="Three-method comparison settings"]',
  );
  if (!field || !form) throw new Error("The comparison's accessible settings are missing.");
  await act(async () => {
    field.value = "0";
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

describe("Avogadro comparison in the reader", () => {
  test("ignores a valid standalone bookmark in the paper URL and preserves the reader instance", async () => {
    const search = encodeAvogadroParameters({
      ...AVOGADRO_DEFAULTS,
      radiusKnown: 0,
      alphaScale: 2,
    });
    window.history.replaceState(
      null,
      "",
      `/papers/light-quanta/?open=instrument-view:avogadro-lab&${search}#s2`,
    );
    const href = window.location.href;
    const { container } = await mount(readerView("reader-comparison"));
    const lab = await waitForLab(container);
    expect(lab.dataset.instanceId).toBe("reader-comparison");
    expect(lab.querySelector<HTMLInputElement>('[name="alphaScale"]')?.value).toBe("1");
    expect(lab.querySelector<HTMLSelectElement>('[name="radiusKnown"]')?.value).toBe("1");
    expect(lab.textContent).toContain("Companion preview");
    expect(lab.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector('[data-testid="in-preparation-notice"]')).toBeNull();
    const before = accepted(lab);
    await withholdRadius(lab);
    expect(accepted(lab).revision).not.toBe(before.revision);
    expect(lab.querySelector('[data-quantity-id="brownianNumber"]')?.textContent).toContain(
      "Not determined by this data",
    );
    expect(lab.querySelector('[data-quantity-id="radiationNumber"]')?.textContent).toBe(
      before.readings[0],
    );
    expect(window.location.href).toBe(href);
  });

  test("reopening the same passage retains accepted results while another passage starts independently", async () => {
    const cache = createSessionRetention();
    caches.push(cache);
    const render = (placement: string) => (
      <RetainedSessionProvider
        cache={cache}
        placementKey={placement}
        instanceId="reader-avogadro"
        previous={null}
        onReference={() => {}}
      >
        {readerView("reader-avogadro")}
      </RetainedSessionProvider>
    );
    const { root, container } = await mount(render("passage-one"));
    const first = await waitForLab(container);
    await withholdRadius(first);
    const changed = accepted(first);
    expect(changed.radiusKnown).toBe("0");
    await act(async () => root.render(null));
    expect(container.querySelector("[data-instance-id]")).toBeNull();
    await act(async () => root.render(render("passage-one")));
    expect(accepted(await waitForLab(container))).toEqual(changed);
    await act(async () => root.render(null));
    await act(async () => root.render(render("passage-two")));
    const second = accepted(await waitForLab(container));
    expect(second.instance).not.toBe(changed.instance);
    expect(second.radiusKnown).toBe("1");
    expect(second.readings).not.toEqual(changed.readings);
    await act(async () => root.render(null));
    await act(async () => root.render(render("passage-one")));
    expect(accepted(await waitForLab(container))).toEqual(changed);
  });

  test("the embedded comparison renders its real accepted table and preview limits without client actions", async () => {
    const element = await renderEmbeddedLaboratory("avogadro-lab");
    const html = await exportMarkup(<>{element}</>);
    expect(html).toContain('data-instrument-id="avogadro-lab"');
    expect(html).toContain("Companion preview");
    expect(html).toContain("One accepted revision");
    expect(html).toContain("Defined exactly in the 2019 SI, not measured");
    expect(html).toContain("This inference uses illustrative observations");
    expect(html).toContain('href="/lab/avogadro-lab/#dissertation-reconstruction"');
    expect(html).not.toContain("in-preparation-notice");
  });

  test("reading-only mode keeps the prepared comparison and provenance without loading its live view", async () => {
    let liveLoads = 0;
    const { container } = await mount(
      <ExperimentDispatch
        id="avogadro-lab"
        instanceId="reading-only-avogadro"
        readingOnly
        viewLoaders={{
          "avogadro-lab": async () => {
            liveLoads += 1;
            throw new Error("A reading-only visit must not load a live laboratory.");
          },
        }}
      />,
    );
    for (let tick = 0; tick < 100; tick += 1) {
      if (container.querySelector('[data-prepared-worked-case="avogadro-lab"]')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    expect(liveLoads).toBe(0);
    expect(container.textContent).toContain("Companion preview");
    expect(container.textContent).toContain("One accepted revision: molecular number per mole");
    expect(container.textContent).toContain("Their agreement is not a new measurement");
    expect(container.textContent).toContain("Historical dissertation datasets");
    expect(container.querySelector('a[href="/papers/light-quanta/#s2"]')).not.toBeNull();
    expect(container.querySelector('a[href="/papers/brownian-motion/#s5"]')).not.toBeNull();
    expect(container.querySelector("[data-instance-id]")).toBeNull();
  });

  test("the manifest describes the actual controls and owner results, including scientific partial outcomes", () => {
    const manifest = validateExperiment(
      parseYaml(readFileSync("content/experiments/avogadro-lab.yaml", "utf8")),
    );
    expect(
      Object.fromEntries(manifest.parameters.map((parameter) => [parameter.id, parameter.default])),
    ).toEqual(AVOGADRO_DEFAULTS);
    expect(manifest.embeddable).toBe(true);
    expect(manifest.teachingTapes).toEqual([]);
    for (const parameters of [
      AVOGADRO_DEFAULTS,
      { ...AVOGADRO_DEFAULTS, radiusKnown: 0 },
      { ...AVOGADRO_DEFAULTS, independentModel: 0 },
      { ...AVOGADRO_DEFAULTS, specificViscosity: 0.2 },
      { ...AVOGADRO_DEFAULTS, molarConcentration: 0, specificViscosity: 0 },
    ]) {
      const evaluated = evaluateAvogadro(parameters);
      expect(evaluated.kind).toBe("accepted");
      if (evaluated.kind !== "accepted")
        throw new Error("An admitted comparison did not evaluate.");
      expect(evaluated.outputs.length).toBe(manifest.outputs.length);
      for (const output of evaluated.outputs) {
        const declaration = manifest.outputs.find((item) => item.id === output.quantityId);
        expect(declaration).toBeDefined();
        expect(declaration?.allowedStatuses).toContain(output.status);
      }
    }
  });
});
