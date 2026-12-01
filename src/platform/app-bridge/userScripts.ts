/**
 * The bridge's document-start user script (App plan §7.1). The iPhone app
 * injects exactly this text, and only when its SHA-256 matches the one the
 * edition export recorded; native code evaluates no other JavaScript.
 *
 * The script is `installBridge`, compiled to a string with its arguments, so the
 * function the tests run is the text the app injects. Inside a browser, where
 * `window.webkit.messageHandlers.amEdition` does not exist, it returns at once
 * and defines nothing: the website never loads it anyway.
 *
 * What it does in the app, version 1:
 * - defines a frozen `window.__AM_APP__` with bridgeVersion, capabilities, the
 *   app's settings snapshot (settingsSnapshot.ts, injected just before this), and
 *   `dispatch`, which re-emits only the enumerated native events as
 *   `am-app:<name>` DOM events;
 * - sets the page's type size to the one the app maps from the reader's system
 *   text size, unless the reader chose a size in the page, and follows it live;
 *   posts `settings.changed` with the type size the page shows;
 * - posts `route.changed` (route, anchor, title) when the document is ready and
 *   on every hashchange and popstate, which gives the app the page's title and
 *   a readiness point instead of guessing from the web view's URL;
 * - posts `settings.changed` with the reader's chosen theme, or "system" while
 *   the page is following the device, when the document is ready and whenever
 *   the theme changes, so the app's chrome matches the page;
 * - rewrites the app's own origin to https://annus-mirabilis.com in text the
 *   page copies (navigator.clipboard.writeText) or shares (navigator.share),
 *   so a copied link opens for the person it is sent to;
 * - mirrors the reader's own data (every key under "am:") into the app's store
 *   and puts it back if WebKit ever comes up empty.
 */

import {
  BRIDGE_VERSION,
  MESSAGE_HANDLER_NAME,
  NATIVE_EVENT_NAMES,
  SITE_ORIGIN,
} from "./schemas.ts";
import { APP_READING_PREFERENCES, type AppReadingPreference } from "./readingPreferences.ts";
import { SITE_TYPE_SCALE_KEY, SITE_TYPE_SIZES } from "./settingsSnapshot.ts";

/**
 * The site's theme storage key, its "no choice yet" value, and its theme ids:
 * THEME_STORAGE_KEY, THEME_FOLLOW_SYSTEM and KNOWN_THEME_IDS in
 * src/app/theme/themeInit.inline.ts, which a test asserts these equal. Copied,
 * not imported, because that module's extensionless imports do not load in Node.
 */
export const SITE_THEME_KEY = "am:settings:v1:theme";
export const SITE_THEME_FOLLOW_SYSTEM = "follow-system";
export const SITE_THEME_IDS: readonly string[] = ["annalen", "kramgasse-night"];

/**
 * Every key the site stores starts with this (src/platform/storage/keys.ts and the
 * notebook, journeys, predictions and tours stores); the mirror copies exactly those.
 */
export const SITE_STORAGE_PREFIX = "am:";

/** UTF-8 bytes. A base64-encoded part still fits the bridge envelope. Also used by Swift. */
export const SNAPSHOT_PART_BYTES = 128 * 1024;
export const MAX_SNAPSHOT_BYTES = 32 * 1024 * 1024;

/**
 * The one record the mirror writes: every site key and its value, as a JSON object. The app
 * reads it back from the same place to restore the page, list the reader's data and export it.
 */
export const SNAPSHOT_RECORD = { namespace: "localStorage", key: "snapshot" } as const;

/** What the app offers in version 1; the page may branch on these strings. */
export const BRIDGE_CAPABILITIES: readonly string[] = [
  "route",
  "theme",
  "share",
  "storage",
  "print",
  "find",
  "facsimile",
];

export function installBridge(
  handlerName: string,
  version: number,
  capabilities: readonly string[],
  eventNames: readonly string[],
  themeKey: string,
  followSystem: string,
  themeIds: readonly string[],
  siteOrigin: string,
  storagePrefix: string,
  partBytes: number,
  maxSnapshotBytes: number,
  snapshotRecord: { readonly namespace: string; readonly key: string },
  typeScaleKey: string,
  typeSizes: readonly number[],
  preferenceRows: readonly AppReadingPreference[],
): void {
  const w = window as unknown as {
    __AM_APP__?: unknown;
    __AM_APP_SETTINGS__?: { typeSize?: unknown };
    webkit?: { messageHandlers?: Record<string, { postMessage: (message: unknown) => unknown }> };
  };
  const handler = w.webkit?.messageHandlers?.[handlerName];
  if (handler === undefined || w.__AM_APP__ !== undefined) {
    return;
  }
  const post = (type: string, body: Record<string, unknown>) => {
    try {
      handler.postMessage({ v: version, type, body });
    } catch {
      /* A bridge failure never reaches the page. */
    }
  };
  const request = (type: string, body: Record<string, unknown>): Promise<unknown> => {
    try {
      return Promise.resolve(handler.postMessage({ v: version, type, body }));
    } catch {
      return Promise.resolve(undefined);
    }
  };
  // Native can cover the reader before React mounts. Retain that state for late subscribers.
  let nativeVisibility: "visible" | "hidden" | null = null;
  const dispatch = (name: string, payload: unknown): boolean | Promise<boolean> => {
    if (eventNames.indexOf(name) === -1) {
      return false;
    }
    if (name === "settings.changed" && payload && typeof payload === "object" && "key" in payload) {
      if (!("value" in payload)) return false;
      return changePreference(payload.key, payload.value);
    }
    if (name === "storage.clear") {
      const key = payload !== null && typeof payload === "object" && "key" in payload ? payload.key : null;
      return typeof key === "string" && key.startsWith(storagePrefix) && key.length <= 256
        ? clearSavedNamespace(key) : false;
    }
    if (name === "lifecycle.visibility") {
      const state =
        payload !== null && typeof payload === "object" && "state" in payload
          ? payload.state
          : undefined;
      if (state !== "visible" && state !== "hidden") return false;
      nativeVisibility = state;
    }
    try {
      window.dispatchEvent(new CustomEvent(`am-app:${name}`, { detail: payload }));
    } catch {
      return false;
    }
    return true;
  };
  Object.defineProperty(window, "__AM_APP__", {
    value: Object.freeze({
      bridgeVersion: version,
      capabilities: Object.freeze(capabilities.slice()),
      settings: w.__AM_APP_SETTINGS__ ?? Object.freeze({}),
      // Native reads only this fixed list. Notes and other stored records cannot enter the sheet.
      async readingPreferences() {
        if (needsRestore) await restore();
        if (needsRestore || !document.documentElement) return null;
        try {
          return JSON.stringify(preferenceRows.map((row) => {
            const value = localStorage.getItem(row.key);
            const custom = row.options.some((option) => option.value === value);
            const systemSize = row.key === typeScaleKey;
            return {
              key: row.key, title: row.title, help: row.help, options: row.options, systemSize,
              selected: custom ? value : systemSize ? null : row.defaultValue,
            };
          }));
        } catch {
          return null;
        }
      },
      get visibility() {
        return nativeVisibility;
      },
      dispatch,
    }),
    writable: false,
    configurable: false,
    enumerable: false,
  });
  // The syllabus and worksheet use the browser print API. Keep the worksheet in its
  // print layout until UIKit dismisses its sheet, including when the reader cancels.
  if (capabilities.includes("print")) {
    let printing = false;
    const afterPrint = () => {
      printing = false;
      window.dispatchEvent(new Event("afterprint"));
    };
    window.print = () => {
      if (printing) return;
      printing = true;
      window.dispatchEvent(new Event("beforeprint"));
      void request("print.request", {}).then(afterPrint, afterPrint);
    };
  }
  // Links the page copies or shares name the app's own origin (the site builds
  // them from location.origin). Rewritten to the website's, they open for
  // whoever receives them; untouched, they would open nothing.
  const editionOrigin = location.origin;
  if (
    typeof editionOrigin === "string" &&
    editionOrigin !== siteOrigin &&
    editionOrigin !== "null"
  ) {
    const escaped = editionOrigin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Not followed by a hostname character, so "am-edition://editionX" is left alone.
    const pattern = new RegExp(`${escaped}(?![A-Za-z0-9.-])`, "g");
    const toSite = (text: string) => text.replace(pattern, siteOrigin);
    const nav = navigator as Navigator & {
      clipboard?: { writeText?: (text: string) => Promise<void> };
    };
    const clipboard = nav.clipboard;
    if (clipboard && typeof clipboard.writeText === "function") {
      const writeText = clipboard.writeText.bind(clipboard);
      try {
        Object.defineProperty(clipboard, "writeText", {
          value: (text: string) => writeText(toSite(String(text))),
          configurable: true,
        });
      } catch {
        /* Leave the clipboard as it was. */
      }
    }
    if (typeof nav.share === "function") {
      const share = nav.share.bind(nav);
      try {
        Object.defineProperty(nav, "share", {
          value: (data: ShareData) =>
            share({
              ...data,
              ...(data?.url === undefined ? {} : { url: toSite(String(data.url)) }),
              ...(data?.text === undefined ? {} : { text: toSite(String(data.text)) }),
            }),
          configurable: true,
        });
      } catch {
        /* Leave sharing as it was. */
      }
    }
  }
  const reportRoute = () => {
    let anchor: string | null = null;
    if (location.hash.length > 1) {
      try {
        anchor = decodeURIComponent(location.hash.slice(1));
      } catch {
        anchor = location.hash.slice(1);
      }
    }
    post("route.changed", {
      route: location.pathname + location.search,
      anchor,
      title: (document.title || "").slice(0, 512),
    });
  };
  // The page's theme, so the app's own chrome (the band behind the status bar,
  // the status bar itself, native sheets) matches the page rather than the device.
  // "system" while the reader has not chosen: the page is following the device,
  // so the app must too. Only an explicit choice is reported as a theme.
  let reportedTheme: string | null = null;
  const reportTheme = () => {
    const theme = document.documentElement?.getAttribute("data-theme") ?? null;
    if (theme === null) {
      return;
    }
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(themeKey);
    } catch {
      stored = null;
    }
    const chosen = stored !== null && stored !== followSystem && themeIds.indexOf(stored) !== -1;
    const value = chosen ? theme : "system";
    if (value === reportedTheme) {
      return;
    }
    reportedTheme = value;
    post("settings.changed", { theme: value.slice(0, 64) });
  };
  // The type size the app maps from the reader's system text size (Dynamic Type). A size the
  // reader chose in the page is stored under the site's key, and it wins: this only fills in
  // for a reader who has not chosen. What the page then shows is reported to the app.
  const snapshotSize = w.__AM_APP_SETTINGS__?.typeSize;
  let appTypeSize: number | null =
    typeof snapshotSize === "number" && typeSizes.indexOf(snapshotSize) !== -1
      ? snapshotSize
      : null;
  const readerChoseTypeSize = (): boolean => {
    try {
      const stored = localStorage.getItem(typeScaleKey);
      return stored !== null && typeSizes.indexOf(Number(stored)) !== -1;
    } catch {
      return false;
    }
  };
  let reportedTypeSize: number | null = null;
  const applyTypeSize = () => {
    const root = document.documentElement;
    if (!root) {
      return;
    }
    if (appTypeSize !== null && !readerChoseTypeSize()) {
      const wanted = String(appTypeSize);
      if (root.getAttribute("data-type-scale") !== wanted) {
        root.setAttribute("data-type-scale", wanted);
      }
    }
    const shown = Number(root.getAttribute("data-type-scale"));
    if (typeSizes.indexOf(shown) !== -1 && shown !== reportedTypeSize) {
      reportedTypeSize = shown;
      post("settings.changed", { typeSize: shown });
    }
  };
  // A native choice goes through Web Storage just like a choice made in the edition. The
  // existing mirror backs it up; the next document's pre-paint sees it synchronously.
  function displayPreference(row: AppReadingPreference): void {
    const root = document.documentElement;
    if (!root) return;
    const saved = localStorage.getItem(row.key);
    const value = row.options.some((option) => option.value === saved) ? saved : null;
    const fallback = row.key === typeScaleKey && appTypeSize !== null ? String(appTypeSize) : row.defaultValue;
    root.setAttribute(row.attribute, value ?? fallback);
    if (row.key === typeScaleKey) applyTypeSize();
  }
  function changePreference(key: unknown, value: unknown): boolean {
    const row = preferenceRows.find((candidate) => candidate.key === key);
    if (!row || !document.documentElement || needsRestore) return false;
    try {
      if (value === null && key === typeScaleKey) localStorage.removeItem(row.key);
      else if (typeof value === "string" && row.options.some((option) => option.value === value)) {
        localStorage.setItem(row.key, value);
      } else return false;
      if (localStorage.getItem(row.key) !== value) return false;
      displayPreference(row);
      mirror();
      return true;
    } catch {
      return false;
    }
  }
  // The reader's own data (notes, predictions, journeys, settings: every key under
  // the site's prefix) is mirrored into the app's store, so it survives if WebKit
  // ever clears the page's storage. When WebKit comes up empty and the app's
  // store has a snapshot, the snapshot is put back and the page loads once more.
  // A marker outside the site's namespace survives an interrupted restoration without
  // becoming part of the exported reader data. A new page must not mirror a partial restore.
  const restoringKey = "am-app:restoring-snapshot";
  const siteData = (): Record<string, string> | null => {
    const data: Record<string, string> = {};
    try {
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index);
        if (key !== null && key.indexOf(storagePrefix) === 0) {
          const value = localStorage.getItem(key);
          if (value !== null) data[key] = value;
        }
      }
      return data;
    } catch {
      return null;
    }
  };
  const removedDuringRestore = new Set<string>();
  let needsRestore = true;
  try {
    // At document start, before the page has a chance to write new defaults into an evicted store.
    const marker = localStorage.getItem(restoringKey);
    needsRestore = marker !== "commit" && (marker !== null || Object.keys(siteData() ?? {}).length === 0);
    if (marker?.startsWith("[")) {
      const removed: unknown = JSON.parse(marker);
      if (Array.isArray(removed)) {
        for (const key of removed) {
          if (typeof key === "string" && key.startsWith(storagePrefix)) removedDuringRestore.add(key);
        }
      }
    }
  } catch {
    /* An unreadable store is never authoritative. */
  }
  let restoration: Promise<void> | undefined;
  let mirrored: string | null = null;
  let writing = false;
  let flushAfterWrite = false;
  let pending: ReturnType<typeof setTimeout> | undefined;
  type SnapshotReply = {
    status?: string; reason?: string; transfer?: string; bytes?: number; value?: unknown;
  };
  // Parts use byte offsets so UTF-8 characters can safely span two messages. The alternate
  // slash also bounds the wire size on systems that JSON-escape every slash in a string.
  const encodePart = (bytes: Uint8Array): string => {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    return btoa(binary).replace(/\//g, "_");
  };
  const partRequest = async (type: string, body: Record<string, unknown>) => {
    let reply = await request(type, body) as SnapshotReply | undefined;
    if (reply?.status === "rejected" && reply.reason === "rate-limited") {
      await new Promise((resolve) => setTimeout(resolve, 1050));
      reply = await request(type, body) as SnapshotReply | undefined;
    }
    return reply;
  };
  const saveSnapshot = async (text: string): Promise<boolean> => {
    // Even six escaped bytes per UTF-16 code unit plus the envelope fit one message.
    if (text.length <= 40 * 1024) {
      const reply = await request("storage.write", { ...snapshotRecord, value: text }) as SnapshotReply | undefined;
      return reply?.status === "ok";
    }
    const bytes = new TextEncoder().encode(text);
    if (bytes.length > maxSnapshotBytes) return false;
    const start = await partRequest("storage.beginSnapshot", { bytes: bytes.length });
    if (start?.status !== "ok" || typeof start.transfer !== "string") return false;
    for (let offset = 0; offset < bytes.length; offset += partBytes) {
      const reply = await partRequest("storage.appendSnapshot", {
        transfer: start.transfer, offset, data: encodePart(bytes.subarray(offset, offset + partBytes)),
      });
      if (reply?.status !== "ok") return false;
    }
    return true;
  };
  const readSnapshot = async (retrySuperseded = true): Promise<string | null | undefined> => {
    const result = await request("storage.read", { ...snapshotRecord, chunked: true }) as SnapshotReply | undefined;
    if (result?.status === "missing") return null;
    if (result?.status !== "ok") return undefined;
    if (typeof result.value === "string") return result.value;
    const { bytes, transfer } = result;
    if (typeof transfer !== "string" || typeof bytes !== "number" || !Number.isSafeInteger(bytes)
      || bytes <= 0 || bytes > maxSnapshotBytes) return undefined;
    const buffer = new Uint8Array(bytes);
    for (let offset = 0; offset < bytes && needsRestore; offset += partBytes) {
      const part = await partRequest("storage.readSnapshotPart", { transfer, offset });
      // A newer committed snapshot invalidates the old receipt. Reopen it once without
      // applying any bytes from the abandoned snapshot to Web Storage.
      if (part?.status === "missing" && retrySuperseded && needsRestore) return readSnapshot(false);
      if (part?.status !== "ok" || typeof part.value !== "string") return undefined;
      const binary = atob(part.value.replace(/_/g, "/"));
      if (binary.length !== Math.min(bytes - offset, partBytes)) return undefined;
      for (let i = 0; i < binary.length; i++) buffer[offset + i] = binary.charCodeAt(i);
    }
    return needsRestore ? new TextDecoder("utf-8", { fatal: true }).decode(buffer) : undefined;
  };
  const mirror = () => {
    if (pending !== undefined) {
      clearTimeout(pending);
      pending = undefined;
    }
    const data = siteData();
    if (data === null) return;
    if (needsRestore) {
      void restore();
      return;
    }
    if (writing) {
      flushAfterWrite = true;
      return;
    }
    const text = JSON.stringify(data);
    if (text === mirrored) return;
    writing = true;
    void saveSnapshot(text).then(finishWrite, () => finishWrite(false));
    function finishWrite(saved: boolean) {
      mirrored = saved ? text : null;
      if (saved) {
        try {
          if (localStorage.getItem(restoringKey) === "commit" && JSON.stringify(siteData()) === text) {
            removeItem?.call(localStorage, restoringKey);
          }
        } catch {
          /* Retaining the marker only retries the same snapshot on the next page. */
        }
      }
      writing = false;
      if (flushAfterWrite) {
        flushAfterWrite = false;
        mirror();
      }
    }
  };
  const scheduleMirror = () => {
    if (pending !== undefined) {
      clearTimeout(pending);
    }
    pending = setTimeout(mirror, 300);
  };
  let setItem: ((key: string, value: string) => void) | undefined;
  let removeItem: ((key: string) => void) | undefined;
  const markRecovery = () => setItem?.call(localStorage, restoringKey,
    removedDuringRestore.size ? JSON.stringify([...removedDuringRestore]) : "1",
  );
  const storageChanged = (key: string | null, removed: boolean) => {
    if (key === null) {
      // An intentionally emptied store must not be mistaken for eviction on relaunch
      // while the native erasure is still unacknowledged.
      needsRestore = false;
      removedDuringRestore.clear();
      mirrored = null;
      setItem?.call(localStorage, restoringKey, "commit");
    } else if (key.startsWith(storagePrefix)) {
      if (needsRestore) {
        if (removed) removedDuringRestore.add(key);
        markRecovery();
      } else if (removed && mirrored !== JSON.stringify(siteData())) {
        setItem?.call(localStorage, restoringKey, "commit");
      }
    }
    scheduleMirror();
  };
  try {
    const proto = Storage.prototype;
    setItem = proto.setItem;
    removeItem = proto.removeItem;
    for (const name of ["setItem", "removeItem", "clear"] as const) {
      const original = proto[name] as (...args: unknown[]) => unknown;
      Object.defineProperty(proto, name, {
        configurable: true,
        writable: true,
        value(this: Storage, ...args: unknown[]) {
          const result = original.apply(this, args);
          try {
            if (this === localStorage) {
              if (name === "clear") storageChanged(null, true);
              else if (typeof args[0] === "string") storageChanged(args[0], name === "removeItem");
            }
          } catch {
            /* Storage blocked. */
          }
          return result;
        },
      });
    }
  } catch {
    setItem = undefined;
  }
  // Same-origin windows share Web Storage, but their mutations bypass this page's prototype.
  // Apply their removals to a pending native restore before it can put the old values back.
  window.addEventListener("storage", (event) => {
    try {
      if (event.storageArea !== localStorage || (event.key !== null && !event.key.startsWith(storagePrefix))) return;
      storageChanged(event.key, event.newValue === null);
      for (const row of preferenceRows) {
        if (event.key === null || event.key === row.key) displayPreference(row);
      }
    } catch {
      /* A blocked store will retry recovery on the next readable page. */
    }
  });
  // The native confirmation sheet waits for both copies. Going through the wrapped
  // removeItem records a tombstone even if WebKit is midway through a restore.
  const clearSavedNamespace = async (key: string): Promise<boolean> => {
    if (!setItem || !removeItem) return false;
    try {
      const allowed = await request("storage.clear", { namespace: key, checkOnly: true }) as SnapshotReply | undefined;
      if (allowed?.status !== "ok") return false;
      const oldValue = localStorage.getItem(key);
      localStorage.removeItem(key);
      if (localStorage.getItem(key) !== null) return false;
      const cleared = await request("storage.clear", { namespace: key }) as SnapshotReply | undefined;
      if (cleared?.status !== "ok" || localStorage.getItem(key) !== null) return false;
      const row = preferenceRows.find((candidate) => candidate.key === key);
      if (row) displayPreference(row);
      if (oldValue !== null && typeof StorageEvent === "function") {
        window.dispatchEvent(new StorageEvent("storage", { key, oldValue, newValue: null, storageArea: localStorage, url: location.href }));
      }
      return true;
    } catch {
      return false;
    }
  };
  window.addEventListener("pagehide", mirror);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      mirror();
    }
  });
  const restore = (): Promise<void> => {
    restoration ??= restoreFromNative().finally(() => { restoration = undefined; });
    return restoration;
  };
  const restoreFromNative = async () => {
    if (setItem === undefined || removeItem === undefined) return;
    try {
      const snapshot = await readSnapshot();
      if (!needsRestore) return;
      let restored = 0;
      if (snapshot === null) {
        mirrored = "{}";
      } else if (typeof snapshot === "string") {
        const data: unknown = JSON.parse(snapshot);
        if (data === null || typeof data !== "object" || Array.isArray(data)) return;
        const entries = Object.entries(data).filter(([key]) => key.startsWith(storagePrefix));
        if (entries.some(([, value]) => typeof value !== "string")) return;
        for (const [key, value] of entries) {
          if (!removedDuringRestore.has(key) && localStorage.getItem(key) === null) {
            if (restored === 0) markRecovery();
            setItem.call(localStorage, key, value);
            restored++;
          }
        }
        mirrored = snapshot;
      } else {
        return;
      }
      const current = siteData();
      if (current === null) return;
      if (JSON.stringify(current) === mirrored) removeItem.call(localStorage, restoringKey);
      else setItem.call(localStorage, restoringKey, "commit");
      needsRestore = false;
      removedDuringRestore.clear();
      mirror();
      if (restored > 0 && sessionStorage.getItem("am-app:restored") === null) {
        sessionStorage.setItem("am-app:restored", "1");
        location.reload();
      }
    } catch {
      /* Failures while reading or restoring leave the native copy intact. A later flush retries. */
    }
  };
  const ready = () => {
    reportRoute();
    reportTheme();
    applyTypeSize();
    if (needsRestore) mirror();
    else scheduleMirror();
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", ready, { once: true });
  } else {
    ready();
  }
  window.addEventListener("hashchange", reportRoute);
  window.addEventListener("popstate", reportRoute);
  if (typeof MutationObserver === "function" && document.documentElement) {
    new MutationObserver(reportTheme).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    // The site's pre-paint sets its stored or default size after this script; the callback
    // runs before the first paint and puts the app's size back when the reader chose none.
    new MutationObserver(applyTypeSize).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-type-scale"],
    });
  }
  window.addEventListener("am-app:settings.changed", (event) => {
    const size = (event as unknown as { detail?: { typeSize?: unknown } }).detail?.typeSize;
    if (typeof size === "number" && typeSizes.indexOf(size) !== -1) {
      appTypeSize = size;
      applyTypeSize();
    }
  });
  applyTypeSize();
}

export const BRIDGE_USER_SCRIPT_SOURCE = `(${installBridge.toString()})(${[
  MESSAGE_HANDLER_NAME,
  BRIDGE_VERSION,
  BRIDGE_CAPABILITIES,
  NATIVE_EVENT_NAMES,
  SITE_THEME_KEY,
  SITE_THEME_FOLLOW_SYSTEM,
  SITE_THEME_IDS,
  SITE_ORIGIN,
  SITE_STORAGE_PREFIX,
  SNAPSHOT_PART_BYTES,
  MAX_SNAPSHOT_BYTES,
  SNAPSHOT_RECORD,
  SITE_TYPE_SCALE_KEY,
  SITE_TYPE_SIZES,
  APP_READING_PREFERENCES,
]
  .map((argument) => JSON.stringify(argument))
  .join(",")});`;
