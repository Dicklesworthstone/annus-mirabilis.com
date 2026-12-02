import { createStorageContext, type StorageContext } from "../platform/storage/store.ts";
import type { JourneyWriteStatus } from "./journeyStorage.ts";

export const JOURNEY_CHOICE_CHANGE = "am:journey-choice-change";
export type JourneyChoiceChange = Readonly<{
  forkId: string;
  status: JourneyWriteStatus;
  cleared: boolean;
}>;

// Fork choices and saved places must share unsaved edits, including when storage is blocked.
// The last mounted island releases this page's fallback; no private state survives by accident.
const pages = new WeakMap<Window, { context: StorageContext; users: number }>();

export function acquireJourneyContext(window: Window) {
  let entry = pages.get(window);
  if (!entry) {
    entry = { context: createStorageContext(), users: 0 };
    pages.set(window, entry);
  }
  const current = entry;
  current.users += 1;
  return {
    context: current.context,
    release() {
      current.users -= 1;
      if (current.users === 0) pages.delete(window);
    },
  };
}

export function announceJourneyChoice(window: Window, change: JourneyChoiceChange) {
  window.dispatchEvent(
    new CustomEvent<JourneyChoiceChange>(JOURNEY_CHOICE_CHANGE, { detail: change }),
  );
}
