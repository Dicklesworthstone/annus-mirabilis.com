"use client";

import { useEffect, useRef, useState } from "react";
import type { DiscoveryPaper } from "../content/schemas/discovery.ts";
import type { StorageContext } from "../platform/storage/store.ts";
import {
  acquireJourneyContext,
  announceJourneyChoice,
  JOURNEY_CHOICE_CHANGE,
  type JourneyChoiceChange,
} from "./journeyClientContext.ts";
import { journeyPlaceKey } from "./journeyPlace.ts";
import {
  clearJourneyChoice,
  JOURNEY_STORAGE_NAMESPACE,
  notifyJourneyStorageClear,
  readJourneyState,
  retryJourneyChoices,
  saveJourneyChoice,
} from "./journeyStorage.ts";

type PlaceView = Readonly<{
  key: string | undefined;
  ready: boolean;
  raw: string | undefined;
  pending: boolean;
  conflict: boolean;
  message: string;
}>;
const initial: PlaceView = {
  key: undefined,
  ready: false,
  raw: undefined,
  pending: false,
  conflict: false,
  message: "",
};

/** Use the same page-local owner as fork choices, including its pending edits and conflict rules. */
export function useJourneyPlace(paper: DiscoveryPaper) {
  const key = journeyPlaceKey(paper);
  const context = useRef<StorageContext | null>(null);
  const [view, setView] = useState<PlaceView>(initial);
  useEffect(() => {
    const entry = acquireJourneyContext(window);
    const ctx = entry.context;
    context.current = ctx;
    function restore(change?: JourneyChoiceChange) {
      const read = readJourneyState(ctx);
      const raw =
        read.value && Object.hasOwn(read.value.choices, key) ? read.value.choices[key] : undefined;
      const pending = read.pending?.includes(key) === true;
      const conflict = read.conflicts?.includes(key) === true;
      let message = raw !== undefined ? "Saved on this device." : "";
      if (change?.cleared)
        message = "Cleared this route's saved place. Your choices and notes are unchanged.";
      if (pending || read.status === "unavailable")
        message =
          raw !== undefined
            ? "This place stays only while this page is open. It could not be saved on this device; keep its link before leaving."
            : pending
              ? "Cleared for this visit. The change could not be saved, so an earlier place may return after reload."
              : "Saved places are unavailable on this device. You can still bookmark any step's link.";
      if (change?.status === "quota")
        message =
          raw !== undefined
            ? "This device has no room to save the place. It stays in this page; keep its link before leaving."
            : "Cleared for this visit. This device has no room to save the change, so an earlier place may return after reload.";
      if (change?.status === "unregistered")
        message = "The place could not be saved on this device.";
      if (change?.status === "conflict" && pending)
        message =
          "This place stays in this page until the competing changes at the other questions are resolved.";
      if (conflict)
        message =
          "Another tab changed or cleared the saved place. This page keeps your choice here. Keep this page's place to save it, or reload to use the saved version.";
      if (read.status === "corrupt")
        message =
          "Saved journey data could not be read. The earlier data is retained in Your data on this device; you can save a new place.";
      setView({ key, ready: true, raw, pending, conflict, message });
    }
    function changed(event: Event) {
      const change = (event as CustomEvent<JourneyChoiceChange>).detail;
      restore(change?.forkId === key ? change : undefined);
    }
    function storage(event: StorageEvent) {
      if (event.key !== null && event.key !== JOURNEY_STORAGE_NAMESPACE) return;
      if (event.newValue === null) notifyJourneyStorageClear(ctx);
      restore();
    }
    restore();
    window.addEventListener(JOURNEY_CHOICE_CHANGE, changed);
    window.addEventListener("storage", storage);
    return () => {
      window.removeEventListener(JOURNEY_CHOICE_CHANGE, changed);
      window.removeEventListener("storage", storage);
      context.current = null;
      entry.release();
    };
  }, [key]);

  function choose(raw?: string) {
    const ctx = context.current;
    if (!ctx) return;
    const result =
      raw === undefined ? clearJourneyChoice(ctx, key) : saveJourneyChoice(ctx, key, raw);
    announceJourneyChoice(window, {
      forkId: key,
      status: result.status,
      cleared: raw === undefined,
    });
  }
  function retry() {
    const ctx = context.current;
    if (!ctx) return;
    if (view.conflict) choose(view.raw);
    else {
      const result = retryJourneyChoices(ctx);
      announceJourneyChoice(window, {
        forkId: key,
        status: result.status,
        cleared: view.raw === undefined,
      });
    }
  }
  return { ...(view.key === key ? view : initial), choose, retry };
}
