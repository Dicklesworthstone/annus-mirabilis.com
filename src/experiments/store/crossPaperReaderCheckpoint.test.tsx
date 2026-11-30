import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AvogadroLab } from "../../components/lab/avogadro/AvogadroLab.tsx";
import { LightThreadLab } from "../../components/lab/lightThread/LightThreadLab.tsx";
import sourceDigests from "../../generated/lab-source-digests.json";
import type { LabReference } from "../../reader/stack/stackStore.ts";
import { installDom, uninstallDom } from "../../testing/reactDom.ts";
import { AVOGADRO_READER_CHECKPOINT } from "../avogadro/readerCheckpoint.ts";
import { LIGHT_THREAD_READER_CHECKPOINT } from "../lightThread/readerCheckpoint.ts";
import { checkpointJson } from "./instanceCheckpoint.ts";
import {
  type CheckpointSession,
  inspectReaderCheckpoint,
  MAX_READER_CHECKPOINT_BYTES,
  type ReaderCheckpointBinding,
  readerCheckpointDigest,
} from "./readerCheckpoint.ts";
import { RetainedSessionProvider } from "./retainedSession.tsx";
import { createSessionRetention, type SessionRetention } from "./sessionRetention.ts";

const cases = [
  {
    id: "avogadro-lab",
    binding: AVOGADRO_READER_CHECKPOINT,
    sourceDigest: sourceDigests["avogadro-lab"],
    changes: {
      constantBasis: 1,
      temperature: 310,
      meanSquareUm2: 1.2,
      radiusInterval: 1,
      radiusLowerUm: 0.4,
      radiusUpperUm: 0.6,
    },
    constants: "einstein-1905-brownian-printed",
  },
  {
    id: "light-thread",
    binding: LIGHT_THREAD_READER_CHECKPOINT,
    sourceDigest: sourceDigests["light-thread"],
    changes: {
      constantSetId: "einstein-1905-light-quanta-printed",
      frequencyHz: 7e14,
      pulseEnergyJ: 2,
      beta: -0.4,
      angleDeg: 30,
    },
    constants: "einstein-1905-light-quanta-printed",
  },
] as const;

function owner(binding: ReaderCheckpointBinding, instanceId: string) {
  const session = binding.tape.createSession(instanceId);
  assert.ok("exportCheckpoint" in session && "restoreCheckpoint" in session);
  // Checkpoint owners expose the full store view, including observer revisions.
  // Keep the tape's deliberately smaller getSnapshot contract out of the overload set.
  return session as Omit<typeof session, "getSnapshot"> & CheckpointSession;
}

function record(entry: (typeof cases)[number]) {
  const identity = {
    experimentId: entry.id,
    instanceId: `${entry.id}-reader`,
    sourceDigest: entry.sourceDigest,
  };
  const placement = `/papers/light-quanta/s6/#${entry.id}`;
  const original = owner(entry.binding, `${identity.instanceId}/retained-1`);
  const settings = { ...entry.binding.tape.defaults, ...entry.changes };
  expect(original.startNewRun?.(settings).kind).toBe("accepted");
  expect(original.startNewRun?.(settings).kind).toBe("accepted");
  const accepted = original.getSnapshot().accepted;
  assert.ok(accepted?.runId);
  const archive = entry.binding.capture(original, identity, placement);
  assert.ok(archive, `${entry.id} must archive a complete accepted comparison`);
  const reference: LabReference = {
    ...archive,
    experimentId: entry.id,
    instanceId: `${identity.instanceId}/retained-1`,
    runId: accepted.runId,
    modelIdentity: entry.sourceDigest,
  };
  return { identity, placement, original, accepted, reference, settings };
}

describe("cross-paper scientific checkpoint owners", () => {
  for (const entry of cases) {
    test(`${entry.id} restores exact results, constants and run after recreation`, () => {
      const saved = record(entry);
      const archive = inspectReaderCheckpoint(
        entry.binding,
        saved.reference,
        saved.identity,
        saved.placement,
      );
      expect(archive.tape.constantSetId).toBe(entry.constants);
      const restored = entry.binding.restore(
        saved.reference,
        saved.identity,
        saved.placement,
        (id) => owner(entry.binding, id),
      );
      assert.equal(restored.kind, "restored");
      expect(restored.session).not.toBe(saved.original);
      expect(restored.session.getSnapshot().accepted).toEqual(saved.accepted);
      expect(restored.session.acceptedParameters()).toEqual(saved.settings);
      if (entry.id === "light-thread") {
        const before = restored.session.getSnapshot().accepted;
        assert.ok(before);
        expect(restored.session.apply({ ...saved.settings, beta: 0.3 }).kind).toBe("accepted");
        const after = restored.session.getSnapshot().accepted;
        expect(after?.runId).toBe(before.runId);
        expect(after?.revisions.input).toBe(before.revisions.input);
        expect(after?.revisions.observer).toBeGreaterThan(before.revisions.observer);
      }
    });

    test(`${entry.id} rejects rehashed false numbers before creating a visible owner`, () => {
      const saved = record(entry);
      const archive = JSON.parse(saved.reference.compactTape);
      const output = JSON.parse(archive.checkpoint.accepted.outputs[0]);
      assert.equal(output.status, "value");
      assert.equal(typeof output.value, "number");
      output.value *= 1.01;
      archive.checkpoint.accepted.outputs[0] = checkpointJson(output);
      const forged: LabReference = {
        ...saved.reference,
        compactTape: checkpointJson(archive, MAX_READER_CHECKPOINT_BYTES),
        checkpointDigest: readerCheckpointDigest(archive),
      };
      let visibleCreations = 0;
      const result = entry.binding.restore(forged, saved.identity, saved.placement, (id) => {
        visibleCreations++;
        return owner(entry.binding, id);
      });
      assert.equal(result.kind, "not-restored");
      expect(result.notice).toContain("does not reproduce");
      expect(visibleCreations).toBe(0);
      expect(saved.original.getSnapshot().accepted).toBe(saved.accepted);
    });

    test(`${entry.id} refuses a foreign source or changed constant header`, () => {
      const saved = record(entry);
      const foreignSource = {
        ...saved.identity,
        sourceDigest: `source:sha256:${"0".repeat(64)}`,
      };
      const archive = JSON.parse(saved.reference.compactTape);
      archive.tape.constantSetId = "modern-si-2019";
      const falseConstants = {
        ...saved.reference,
        compactTape: checkpointJson(archive, MAX_READER_CHECKPOINT_BYTES),
        checkpointDigest: readerCheckpointDigest(archive),
      };
      for (const [reference, identity] of [
        [saved.reference, foreignSource],
        [falseConstants, saved.identity],
      ] as const) {
        const result = entry.binding.restore(reference, identity, saved.placement, (id) =>
          owner(entry.binding, id),
        );
        expect(result.kind).toBe("not-restored");
      }
    });
  }
});

describe("published cross-paper laboratories after reader eviction", () => {
  let root: Root;
  let container: HTMLElement;
  let cache: SessionRetention;
  let reference: LabReference | null;

  beforeEach(async () => {
    await installDom();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    cache = createSessionRetention({ maxIdleSessions: 0 });
    reference = null;
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    cache.dispose();
    await uninstallDom();
  });

  const report = (next: LabReference) => {
    reference = next;
  };

  async function render(entry: (typeof cases)[number]) {
    await act(async () => {
      root.render(
        <RetainedSessionProvider
          cache={cache}
          placementKey={`/papers/light-quanta/s6/#${entry.id}`}
          instanceId="cross-paper-view"
          previous={reference}
          onReference={report}
        >
          {entry.id === "avogadro-lab" ? (
            <AvogadroLab
              instanceId="cross-paper-view"
              sourceDigest={entry.sourceDigest}
              restoreFromLocation={false}
            />
          ) : (
            <LightThreadLab
              instanceId="cross-paper-view"
              sourceDigest={entry.sourceDigest}
              restoreFromLocation={false}
            />
          )}
        </RetainedSessionProvider>,
      );
    });
  }

  async function change(name: string, value: string) {
    const field = container.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`);
    assert.ok(field, `The real laboratory must offer ${name}`);
    await act(async () => {
      if (field instanceof HTMLInputElement) {
        // React DOM was imported before this test installed its document. As in the existing
        // Avogadro mounted tests, drive the real input's handler rather than its inactive polyfill.
        const key = Object.getOwnPropertyNames(field).find((name) =>
          name.startsWith("__reactProps$"),
        );
        assert.ok(key, "The mounted input must have its real change handler.");
        const handlers = (
          field as unknown as Record<string, { onChange: (event: unknown) => void }>
        )[key];
        assert.ok(handlers);
        field.value = value;
        handlers.onChange({ target: field, currentTarget: field });
        return;
      }
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
      assert.ok(setter);
      setter.call(field, value);
      field.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  for (const entry of cases) {
    test(`${entry.id} reopens the accepted comparison and form after the old owner is gone`, async () => {
      await render(entry);
      for (const [name, value] of Object.entries(entry.changes)) await change(name, String(value));
      const form = container.querySelector("form");
      assert.ok(form);
      await act(async () =>
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
      );
      const saved = reference;
      assert.ok(saved?.compactTape, "The mounted laboratory must report its accepted archive.");
      const archive = JSON.parse(saved.compactTape);
      for (const [name, value] of Object.entries(entry.changes))
        expect(archive.checkpoint.accepted.parameters[name]).toBe(value);
      const section = container.querySelector<HTMLElement>(`[data-instrument-id="${entry.id}"]`);
      assert.ok(section);
      const acceptedIdentity = { ...section.dataset };
      // An unapplied draft is deliberately excluded from the accepted experiment's archive.
      await change(entry.id === "avogadro-lab" ? "temperature" : "beta", "0");
      await act(async () => root.render(null));
      expect(cache.size()).toBe(0);
      await render(entry);
      expect({
        ...container.querySelector<HTMLElement>(`[data-instrument-id="${entry.id}"]`)?.dataset,
      }).toEqual(acceptedIdentity);
      expect(reference?.compactTape).toBe(saved.compactTape);
      for (const [name, value] of Object.entries(entry.changes))
        expect(container.querySelector<HTMLInputElement>(`[name="${name}"]`)?.value).toBe(
          String(value),
        );
      expect(container.querySelector("[data-lab-return-notice]")?.textContent).toContain(
        "Restored the recorded accepted experiment",
      );
    });
  }
});
