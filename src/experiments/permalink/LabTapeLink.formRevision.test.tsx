import { afterEach, beforeEach, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act, useRef, useState, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { installDom, uninstallDom } from "../../testing/reactDom.ts";
import { createMe03Session } from "../me03/session.ts";
import { ME03_TAPE } from "../me03/tape.ts";
import { type LabTapeLinkState, useLabTapeLink } from "./LabTapeLink.tsx";
import { captureSynchronousScientificTape } from "./synchronousScientificTape.ts";

let root: Root | null = null;
let container: HTMLElement;
beforeEach(async () => {
  await installDom();
  container = document.createElement("div");
  document.body.append(container);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  await uninstallDom();
});

async function mountedForm() {
  const source = createMe03Session("form-guard-recorded");
  expect(source.apply({ ...ME03_TAPE.defaults, emittedEnergy: 4 }).kind).toBe("accepted");
  const recorded = await captureSynchronousScientificTape(ME03_TAPE, source);
  assert(recorded.kind === "captured");
  const owner = createMe03Session("form-guard-visible");
  const callbacks: string[] = [];
  let link: LabTapeLinkState | null = null;
  let edit: (text: string) => void = () => {
    throw new Error("The form has not mounted.");
  };
  function Form({ marker }: { marker: string }) {
    const view = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getServerSnapshot);
    const [draft, setDraft] = useState(String(owner.acceptedParameters().emittedEnergy));
    const revision = useRef(0);
    edit = (text) => {
      revision.current++;
      setDraft(text);
    };
    link = useLabTapeLink(
      ME03_TAPE,
      owner,
      view.accepted?.parameters,
      true,
      (parameters) => {
        callbacks.push(marker);
        setDraft(String(parameters.emittedEnergy));
      },
      { restoreFromLocation: false, draftRevision: revision },
    );
    return <output>{draft}</output>;
  }
  const current = () => {
    assert(link?.recordingTarget?.kind === "worker");
    return link.recordingTarget;
  };
  const render = async (marker: string) => {
    await act(async () => root?.render(<Form marker={marker} />));
  };
  // Inline restoration is explicit even when the surrounding URL contains a tape.
  window.history.replaceState({}, "", "/discover/mass-energy/?tape=unrelated");
  root = createRoot(container);
  await render("first");
  return {
    owner,
    tape: recorded.tape,
    callbacks,
    current,
    render,
    edit: (text: string) => edit(text),
  };
}

test("a stable recording target synchronizes a pre-existing draft through the latest callback", async () => {
  const form = await mountedForm();
  const before = form.owner.getSnapshot();
  const target = form.current();
  await act(async () => form.edit("unfinished"));
  await form.render("latest");
  expect(form.current()).toBe(target);
  expect(form.owner.getSnapshot()).toBe(before);
  expect(container.querySelector("output")?.textContent).toBe("unfinished");
  expect(form.callbacks).toEqual([]);

  await act(async () => expect(await target.restore(form.tape)).toEqual({ kind: "restored" }));
  expect(form.owner.acceptedParameters().emittedEnergy).toBe(4);
  expect(container.querySelector("output")?.textContent).toBe("4");
  expect(form.callbacks).toEqual(["latest"]);
  expect(form.current()).toBe(target);
});

for (const returnToOriginalText of [false, true]) {
  test(`an in-flight restore preserves newer form work${returnToOriginalText ? " even when its text returns to the original value" : ""}`, async () => {
    const form = await mountedForm();
    const before = form.owner.getSnapshot();
    const target = form.current();
    const original = String(form.owner.acceptedParameters().emittedEnergy);
    await act(async () => {
      const pending = target.restore(form.tape);
      form.edit("unfinished");
      if (returnToOriginalText) form.edit(original);
      const result = await pending;
      assert(result.kind === "not-restored");
      expect(result.notice).toContain("unfinished edits have been kept");
    });
    expect(form.owner.getSnapshot()).toBe(before);
    expect(form.callbacks).toEqual([]);
    expect(container.querySelector("output")?.textContent).toBe(
      returnToOriginalText ? original : "unfinished",
    );
    expect(form.current()).toBe(target);
  });
}
