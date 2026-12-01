/**
 * The exact text the app injects, run in a sandbox: inert without the app's
 * message handler, and every message it posts passes the bridge schema.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runInNewContext } from "node:vm";
import { emptyNotebook, parseNotebookDocument } from "../../reader/notebook/schema.ts";
import { MAX_MESSAGE_BYTES, NATIVE_EVENT_NAMES, validateEditionMessage } from "./schemas.ts";
import {
  SETTINGS_SNAPSHOT_PLACEHOLDER,
  SETTINGS_SNAPSHOT_TEMPLATE,
  SITE_TYPE_SCALE_KEY,
  SITE_TYPE_SIZES,
} from "./settingsSnapshot.ts";
import {
  BRIDGE_CAPABILITIES,
  BRIDGE_USER_SCRIPT_SOURCE,
  SNAPSHOT_PART_BYTES,
  SITE_STORAGE_PREFIX,
  SITE_THEME_FOLLOW_SYSTEM,
  SITE_THEME_IDS,
  SITE_THEME_KEY,
} from "./userScripts.ts";

type Listener = (event: unknown) => void;
type Message = { v: number; type: string; body: Record<string, unknown> };

/** A small Web Storage, enough for the script: the prototype is what it wraps. */
class FakeStorage {
  data = new Map<string, string>();
  get length() {
    return this.data.size;
  }
  key(index: number) {
    return [...this.data.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, String(value));
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
  clear() {
    this.data.clear();
  }
}

function sandbox(options: {
  inApp: boolean;
  readyState?: string;
  hash?: string;
  throwOnPost?: boolean;
  theme?: string;
  stored?: Record<string, string>;
  session?: Record<string, string>;
  replies?: Record<string, unknown>;
  respond?: (message: Message) => unknown;
  /** <html>'s data-type-scale at document start; null means <html> exists without it. */
  typeScale?: string | null;
  /** The JSON the app fills into the settings snapshot, which then runs before the bridge. */
  appSettings?: string;
}) {
  // Each sandbox gets its own Storage class, since the script wraps the prototype.
  class Storage extends FakeStorage {}
  const localStorage = new Storage();
  for (const [key, value] of Object.entries(options.stored ?? {}))
    localStorage.data.set(key, value);
  const sessionStorage = new Storage();
  for (const [key, value] of Object.entries(options.session ?? {}))
    sessionStorage.data.set(key, value);

  const posted: Message[] = [];
  const windowListeners = new Map<string, Listener[]>();
  const documentListeners = new Map<string, Listener[]>();
  const dispatched: { type: string; detail: unknown }[] = [];
  let reloads = 0;
  const location = {
    origin: "am-edition://edition",
    pathname: "/papers/brownian-motion/",
    search: "?detail=2",
    hash: options.hash ?? "",
    reload: () => {
      reloads++;
    },
  };
  const copied: string[] = [];
  const shared: unknown[] = [];
  const navigator = {
    clipboard: {
      writeText: (text: string) => {
        copied.push(text);
        return Promise.resolve();
      },
    },
    share: (data: unknown) => {
      shared.push(data);
      return Promise.resolve();
    },
  };
  const theme = { value: options.theme ?? null };
  const observers: (() => void)[] = [];
  class MutationObserver {
    callback: () => void;
    constructor(callback: () => void) {
      this.callback = callback;
    }
    observe() {
      observers.push(this.callback);
    }
  }
  const attributes = new Map<string, string>();
  if (typeof options.typeScale === "string") attributes.set("data-type-scale", options.typeScale);
  const documentElement =
    options.theme === undefined && options.typeScale === undefined
      ? undefined
      : {
          getAttribute: (name: string) =>
            name === "data-theme" ? theme.value : (attributes.get(name) ?? null),
          setAttribute: (name: string, value: string) => {
            attributes.set(name, String(value));
          },
        };
  const document = {
    readyState: options.readyState ?? "complete",
    title: "Brownian motion",
    visibilityState: "visible",
    documentElement,
    addEventListener: (type: string, listener: Listener) => {
      documentListeners.set(type, [...(documentListeners.get(type) ?? []), listener]);
    },
  };
  class CustomEvent {
    type: string;
    detail: unknown;
    constructor(type: string, init: { detail: unknown }) {
      this.type = type;
      this.detail = init.detail;
    }
  }
  const timers: (() => void)[] = [];
  const window: Record<string, unknown> = {
    addEventListener: (type: string, listener: Listener) => {
      windowListeners.set(type, [...(windowListeners.get(type) ?? []), listener]);
    },
    dispatchEvent: (event: { type: string; detail: unknown }) => {
      dispatched.push({ type: event.type, detail: event.detail });
      for (const listener of windowListeners.get(event.type) ?? []) listener(event);
      return true;
    },
  };
  if (options.inApp) {
    window.webkit = {
      messageHandlers: {
        amEdition: {
          postMessage: (message: unknown) => {
            if (options.throwOnPost) {
              throw new TypeError("handler gone");
            }
            const copy = JSON.parse(JSON.stringify(message)) as Message;
            posted.push(copy);
            return Promise.resolve(
              options.respond?.(copy) ?? options.replies?.[copy.type] ?? (copy.type === "storage.write" ? { status: "ok" } : undefined),
            );
          },
        },
      },
    };
  }
  const context = {
    window,
    document,
    location,
    navigator,
    localStorage,
    sessionStorage,
    Storage,
    CustomEvent,
    Event,
    MutationObserver,
    decodeURIComponent,
    btoa,
    atob,
    TextEncoder,
    TextDecoder,
    setTimeout: (callback: () => void) => timers.push(callback),
    clearTimeout: () => {},
  };
  const run = () => {
    if (options.appSettings !== undefined) {
      runInNewContext(
        SETTINGS_SNAPSHOT_TEMPLATE.replace(SETTINGS_SNAPSHOT_PLACEHOLDER, options.appSettings),
        context,
      );
    }
    runInNewContext(BRIDGE_USER_SCRIPT_SOURCE, context);
  };
  /** The site's pre-paint (or its settings panel) sets <html>'s type size; observers then run. */
  const setTypeScale = (value: string) => {
    attributes.set("data-type-scale", value);
    for (const observer of observers) observer();
  };
  const typeScale = () => attributes.get("data-type-scale") ?? null;
  const fire = (target: "window" | "document", type: string, fields: Record<string, unknown> = {}) => {
    for (const listener of (target === "window" ? windowListeners : documentListeners).get(type) ??
      []) {
      listener({ type, ...fields });
    }
  };
  const setTheme = (value: string, stored?: string) => {
    theme.value = value;
    if (stored !== undefined) localStorage.data.set(SITE_THEME_KEY, stored);
    for (const observer of observers) observer();
  };
  /** Runs the timers the script set, as the event loop would. */
  const tick = () => {
    for (const timer of timers.splice(0)) timer();
  };
  /** Lets the script's promise callbacks run. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const of = (type: string) => posted.filter((message) => message.type === type);
  return {
    window,
    location,
    navigator,
    localStorage,
    sessionStorage,
    copied,
    shared,
    posted,
    dispatched,
    run,
    fire,
    setTheme,
    setTypeScale,
    typeScale,
    attribute: (name: string) => attributes.get(name),
    tick,
    settle,
    of,
    reloads: () => reloads,
  };
}

describe("the bridge user script", () => {
  it("does nothing at all in a browser, where the app's handler does not exist", () => {
    const page = sandbox({ inApp: false });
    page.run();
    assert.equal(page.window.__AM_APP__, undefined);
    assert.deepEqual(page.posted, []);
  });

  it("defines a frozen __AM_APP__ and reports the route, anchor and title when the page is ready", () => {
    const page = sandbox({ inApp: true, hash: "#s4-p2" });
    page.run();
    const app = page.window.__AM_APP__ as { bridgeVersion: number; capabilities: string[] };
    assert.equal(app.bridgeVersion, 1);
    assert.deepEqual([...app.capabilities], [...BRIDGE_CAPABILITIES]);
    assert.equal(Object.isFrozen(app), true);
    assert.deepEqual(page.of("route.changed"), [
      {
        v: 1,
        type: "route.changed",
        body: {
          route: "/papers/brownian-motion/?detail=2",
          anchor: "s4-p2",
          title: "Brownian motion",
        },
      },
    ]);
  });

  it("waits for DOMContentLoaded while the document is still loading, then reports on anchor changes", () => {
    const page = sandbox({ inApp: true, readyState: "loading" });
    page.run();
    assert.equal(page.of("route.changed").length, 0);
    page.fire("document", "DOMContentLoaded");
    assert.equal(page.of("route.changed").length, 1);
    page.location.hash = "#eq-5";
    page.fire("window", "hashchange");
    assert.equal(page.of("route.changed")[1]?.body.anchor, "eq-5");
  });

  it("posts only messages the schema accepts", async () => {
    const page = sandbox({
      inApp: true,
      hash: "#s1",
      theme: "annalen",
      stored: { "am:notebook:v1": "[]" },
    });
    page.run();
    page.fire("window", "popstate");
    page.localStorage.setItem("am:predictions:v1:bm-01", "{}");
    page.tick();
    await page.settle();
    assert.ok(page.posted.length >= 4);
    for (const message of page.posted) {
      const verdict = validateEditionMessage(message);
      assert.equal(verdict.ok, true, verdict.ok ? "" : verdict.detail);
    }
  });

  it("re-emits only the enumerated native events", () => {
    const page = sandbox({ inApp: true });
    page.run();
    const app = page.window.__AM_APP__ as { dispatch: (name: string, payload: unknown) => boolean };
    assert.equal(app.dispatch(NATIVE_EVENT_NAMES[0], { theme: "annalen" }), true);
    assert.equal(app.dispatch("eval", "alert(1)"), false);
    assert.deepEqual(JSON.parse(JSON.stringify(page.dispatched)), [
      { type: `am-app:${NATIVE_EVENT_NAMES[0]}`, detail: { theme: "annalen" } },
    ]);
  });

  it("installs once, and a failing handler never throws into the page", () => {
    const page = sandbox({ inApp: true, throwOnPost: true });
    assert.doesNotThrow(() => page.run());
    const first = page.window.__AM_APP__;
    assert.doesNotThrow(() => page.run());
    assert.equal(page.window.__AM_APP__, first);
  });

  it("retains native visibility before subscribers mount and updates it before emitting", () => {
    const page = sandbox({ inApp: true, readyState: "loading" });
    page.run();
    const app = page.window.__AM_APP__ as {
      readonly visibility: "visible" | "hidden" | null;
      dispatch(name: string, payload: unknown): boolean;
    };
    assert.equal(app.visibility, null);
    assert.equal(app.dispatch("lifecycle.visibility", { state: "hidden" }), true);
    assert.equal(app.visibility, "hidden", "a later subscriber can observe the earlier hide");
    const seen: unknown[] = [];
    (page.window.addEventListener as (type: string, listener: Listener) => void)(
      "am-app:lifecycle.visibility",
      () => seen.push(app.visibility),
    );
    app.dispatch("lifecycle.visibility", { state: "visible" });
    assert.deepEqual(seen, ["visible"]);
    assert.equal(Object.isFrozen(app), true);
  });

  it("malformed native visibility cannot wake a hidden reader or emit a misleading event", () => {
    const page = sandbox({ inApp: true });
    page.run();
    const app = page.window.__AM_APP__ as {
      readonly visibility: string | null;
      dispatch(name: string, payload: unknown): boolean;
    };
    app.dispatch("lifecycle.visibility", { state: "hidden" });
    const emitted = page.dispatched.length;
    for (const invalid of [null, true, "visible", {}, { state: true }, { state: "background" }]) {
      assert.equal(app.dispatch("lifecycle.visibility", invalid), false);
      assert.equal(app.visibility, "hidden");
    }
    assert.equal(page.dispatched.length, emitted);
  });
});

describe("theme", () => {
  const themes = (page: ReturnType<typeof sandbox>) =>
    page.of("settings.changed").map((message) => message.body.theme);

  it("reports 'system' while the page follows the device, and the theme once the reader chooses", () => {
    const page = sandbox({ inApp: true, theme: "annalen" });
    page.run();
    assert.deepEqual(themes(page), ["system"]);
    page.setTheme("kramgasse-night");
    assert.deepEqual(themes(page), ["system"], "a device change is still 'system'");
    page.setTheme("kramgasse-night", "kramgasse-night");
    page.setTheme("kramgasse-night");
    assert.deepEqual(themes(page), ["system", "kramgasse-night"], "the choice once, not repeated");
    page.setTheme("annalen", "annalen");
    assert.deepEqual(themes(page), ["system", "kramgasse-night", "annalen"]);
  });

  it("treats the stored follow-system value and an unknown value as no choice", () => {
    for (const stored of ["follow-system", "slate"]) {
      const page = sandbox({ inApp: true, theme: "annalen", stored: { [SITE_THEME_KEY]: stored } });
      page.run();
      assert.deepEqual(themes(page), ["system"], stored);
    }
  });

  it("sends no theme when the page has none", () => {
    const page = sandbox({ inApp: true });
    page.run();
    assert.deepEqual(themes(page), []);
  });

  // The site's modules import without extensions, which Node's loader refuses; Bun,
  // the lane this file runs in, resolves them. Under Node the comparison is skipped, not faked.
  it("uses the site's own theme key and values", {
    skip: "Bun" in globalThis ? false : "the site's theme module does not load in Node",
  }, async () => {
    const site = await import("../../app/theme/themeInit.inline.ts");
    assert.equal(SITE_THEME_KEY, site.THEME_STORAGE_KEY);
    assert.equal(SITE_THEME_FOLLOW_SYSTEM, site.THEME_FOLLOW_SYSTEM);
    assert.deepEqual([...SITE_THEME_IDS], [...site.KNOWN_THEME_IDS]);
    assert.ok(site.THEME_STORAGE_KEY.startsWith(SITE_STORAGE_PREFIX));
  });
});

describe("printing from the edition", () => {
  it("keeps worksheet print styles active until the single native print sheet closes", async () => {
    let dismiss!: () => void;
    const closed = new Promise<void>((resolve) => {
      dismiss = resolve;
    });
    const page = sandbox({
      inApp: true,
      respond: ({ type }) => (type === "print.request" ? closed : undefined),
    });
    page.run();
    const print = page.window.print as () => void;
    print();
    print();
    assert.deepEqual(page.of("print.request"), [{ v: 1, type: "print.request", body: {} }]);
    assert.deepEqual(page.dispatched.map((event) => event.type), ["beforeprint"]);
    dismiss();
    await page.settle();
    assert.deepEqual(page.dispatched.map((event) => event.type), ["beforeprint", "afterprint"]);
    print();
    assert.equal(page.of("print.request").length, 2);
  });

  it("restores page layout when the bridge is unavailable and preserves browser printing outside the app", async () => {
    const app = sandbox({ inApp: true, throwOnPost: true });
    app.run();
    (app.window.print as () => void)();
    await app.settle();
    assert.deepEqual(app.dispatched.map((event) => event.type), ["beforeprint", "afterprint"]);
    const browser = sandbox({ inApp: false });
    const print = () => {};
    browser.window.print = print;
    browser.run();
    assert.equal(browser.window.print, print);
  });
});

describe("links the page copies or shares", () => {
  it("rewrites the app's origin to the website's in copied text, and leaves everything else alone", async () => {
    const page = sandbox({ inApp: true });
    page.run();
    await page.navigator.clipboard.writeText("am-edition://edition/lab/bm-01/?tape=abc#lab-bm-01");
    await page.navigator.clipboard.writeText(
      "see am-edition://edition and am-edition://edition/papers/",
    );
    await page.navigator.clipboard.writeText("am-edition://editionX/not-ours https://example.com/");
    assert.deepEqual(page.copied, [
      "https://annus-mirabilis.com/lab/bm-01/?tape=abc#lab-bm-01",
      "see https://annus-mirabilis.com and https://annus-mirabilis.com/papers/",
      "am-edition://editionX/not-ours https://example.com/",
    ]);
  });

  it("rewrites the url and text of a native share, keeping the title", async () => {
    const page = sandbox({ inApp: true });
    page.run();
    await page.navigator.share({
      title: "Brownian motion",
      url: "am-edition://edition/papers/brownian-motion/#s4",
    });
    // Objects built inside the vm sandbox belong to another realm; compare their JSON.
    assert.deepEqual(JSON.parse(JSON.stringify(page.shared)), [
      { title: "Brownian motion", url: "https://annus-mirabilis.com/papers/brownian-motion/#s4" },
    ]);
  });

  it("leaves the clipboard alone in a browser", async () => {
    const page = sandbox({ inApp: false });
    page.run();
    await page.navigator.clipboard.writeText("am-edition://edition/papers/");
    assert.deepEqual(page.copied, ["am-edition://edition/papers/"]);
  });
});

describe("the reader's data mirrored into the app", () => {
  const snapshots = (page: ReturnType<typeof sandbox>) =>
    page
      .of("storage.write")
      .map((message) => JSON.parse(String(message.body.value)) as Record<string, string>);

  it("mirrors the site's keys, and only those, after a write settles", async () => {
    const page = sandbox({ inApp: true, stored: { "am:notebook:v1": "[1]", "other-site": "x" } });
    page.run();
    page.tick();
    await page.settle();
    page.localStorage.setItem("am:predictions:v1:bm-01", "{}");
    page.tick();
    await page.settle();
    assert.deepEqual(snapshots(page), [
      { "am:notebook:v1": "[1]" },
      { "am:notebook:v1": "[1]", "am:predictions:v1:bm-01": "{}" },
    ]);
    for (const message of page.of("storage.write")) {
      assert.deepEqual([message.body.namespace, message.body.key], ["localStorage", "snapshot"]);
    }
  });

  it("mirrors a removal and a clear, and sends nothing when nothing changed", async () => {
    const page = sandbox({ inApp: true, stored: { "am:notebook:v1": "[1]", "am:tours:v1": "x" } });
    page.run();
    page.tick();
    await page.settle();
    page.localStorage.setItem("am:notebook:v1", "[1]");
    page.tick();
    await page.settle();
    page.localStorage.removeItem("am:tours:v1");
    page.tick();
    await page.settle();
    page.localStorage.clear();
    page.tick();
    await page.settle();
    assert.deepEqual(snapshots(page), [
      { "am:notebook:v1": "[1]", "am:tours:v1": "x" },
      { "am:notebook:v1": "[1]" },
      {},
    ]);
  });

  it("mirrors at once when the page is hidden, without waiting for the timer", () => {
    const page = sandbox({ inApp: true, stored: { "am:notebook:v1": "[1]" } });
    page.run();
    page.localStorage.setItem("am:notebook:v1", "[2]");
    page.fire("window", "pagehide");
    assert.deepEqual(snapshots(page).at(-1), { "am:notebook:v1": "[2]" });
  });

  it("protects a native notebook while an empty page is awaiting restoration", async () => {
    const page = sandbox({
      inApp: true,
      replies: {
        "storage.read": { status: "ok", value: JSON.stringify({ "am:notebook:v1": "saved" }) },
      },
    });
    page.run();
    page.fire("window", "pagehide");
    assert.deepEqual(snapshots(page), []);
    await page.settle();
    assert.equal(page.localStorage.getItem("am:notebook:v1"), "saved");
    assert.deepEqual(snapshots(page), []);
  });

  it("cannot replace the backup with a partial snapshot when enumeration fails", () => {
    const page = sandbox({ inApp: true, stored: { "am:notes": "[1]", "am:settings": "{}" } });
    page.run();
    page.localStorage.key = (index) => {
      if (index === 0) return "am:notes";
      throw new Error("WebKit storage is unavailable");
    };
    page.tick();
    page.fire("window", "pagehide");
    assert.deepEqual(snapshots(page), []);
  });

  it("retries a refused native write on the next flush without another edit", async () => {
    const replies = { "storage.write": { status: "quota" } };
    const page = sandbox({ inApp: true, stored: { "am:notes": "kept" }, replies });
    page.run();
    page.tick();
    await page.settle();
    replies["storage.write"] = { status: "ok" };
    page.fire("window", "pagehide");
    await page.settle();
    page.fire("window", "pagehide");
    assert.deepEqual(snapshots(page), [{ "am:notes": "kept" }, { "am:notes": "kept" }]);
  });

  it("flushes the latest page when the preceding snapshot is still being acknowledged", async () => {
    let acknowledge: ((reply: { status: string }) => void) | undefined;
    const reply = new Promise<{ status: string }>((resolve) => { acknowledge = resolve; });
    const replies: Record<string, unknown> = { "storage.write": reply };
    const page = sandbox({ inApp: true, stored: { "am:notes": "first" }, replies });
    page.run();
    page.tick();
    page.localStorage.setItem("am:notes", "last");
    page.fire("window", "pagehide");
    assert.deepEqual(snapshots(page), [{ "am:notes": "first" }]);
    replies["storage.write"] = { status: "ok" };
    acknowledge?.({ status: "ok" });
    await page.settle();
    assert.deepEqual(snapshots(page), [{ "am:notes": "first" }, { "am:notes": "last" }]);
  });

  it("keeps edits made during recovery and never resurrects an explicit clear", async () => {
    const replies = { "storage.read": { status: "ok", value: '{"am:notes":"saved","am:theme":"old"}' } };
    const edited = sandbox({ inApp: true, readyState: "loading", replies });
    edited.run();
    edited.localStorage.setItem("am:theme", "new");
    edited.fire("document", "DOMContentLoaded");
    await edited.settle();
    assert.deepEqual(snapshots(edited), [{ "am:theme": "new", "am:notes": "saved" }]);
    const cleared = sandbox({ inApp: true, replies });
    cleared.run();
    cleared.localStorage.clear();
    cleared.tick();
    await cleared.settle();
    assert.equal(cleared.localStorage.length, 0);
    assert.deepEqual(snapshots(cleared), [{}]);
  });

  it("retains a clear across relaunch if the native erasure has not been acknowledged", async () => {
    const before = sandbox({
      inApp: true, stored: { "am:notes": "saved" }, replies: { "storage.write": { status: "quota" } },
    });
    before.run();
    before.localStorage.clear();
    before.fire("window", "pagehide");
    await before.settle();
    const after = sandbox({
      inApp: true, stored: Object.fromEntries(before.localStorage.data),
      replies: { "storage.read": { status: "ok", value: '{"am:notes":"saved"}' } },
    });
    after.run();
    after.tick();
    await after.settle();
    assert.equal(after.localStorage.length, 0);
    assert.deepEqual(snapshots(after), [{}]);
    assert.deepEqual(after.of("storage.read"), []);
  });

  it("preserves a single removal across relaunch without losing the other pending records", async () => {
    const before = sandbox({ inApp: true, replies: { "storage.read": { status: "unavailable" } } });
    before.run();
    before.localStorage.removeItem("am:notes");
    await before.settle();
    const after = sandbox({
      inApp: true, stored: Object.fromEntries(before.localStorage.data),
      replies: { "storage.read": { status: "ok", value: '{"am:notes":"old","am:journey":"keep"}' } },
    });
    after.run();
    await after.settle();
    assert.equal(after.localStorage.getItem("am:notes"), null);
    assert.equal(after.localStorage.getItem("am:journey"), "keep");
    assert.equal(after.localStorage.getItem("am-app:restoring-snapshot"), null);
    assert.deepEqual(snapshots(after), [{ "am:journey": "keep" }]);
  });

  it("finishes a previously interrupted restore before any partial WebKit data can be mirrored", async () => {
    const page = sandbox({
      inApp: true,
      stored: { "am-app:restoring-snapshot": "1", "am:notes": "first" },
      replies: { "storage.read": { status: "ok", value: '{"am:notes":"first","am:journey":"second"}' } },
    });
    page.run();
    page.fire("window", "pagehide");
    await page.settle();
    assert.equal(page.localStorage.getItem("am:journey"), "second");
    assert.equal(page.localStorage.getItem("am-app:restoring-snapshot"), null);
    assert.deepEqual(snapshots(page), []);
  });

  it("confirms a native removal only after the registry, WebKit and the native store agree", async () => {
    const key = "am:notebook:v1";
    let blocked = true;
    let saved = true;
    const page = sandbox({
      inApp: true, stored: { [key]: "notes", "am:tours:v1": "keep" },
      respond: ({ type, body }) => {
        if (type !== "storage.clear") return;
        if (body.namespace !== key || blocked) return { status: "unavailable" };
        if (body.checkOnly === true) return { status: "ok" };
        return { status: saved ? "ok" : "quota" };
      },
    });
    page.run();
    const app = page.window.__AM_APP__ as { dispatch(name: string, payload: unknown): boolean | Promise<boolean> };
    assert.equal(await app.dispatch("storage.clear", { key }), false);
    assert.equal(page.localStorage.getItem(key), "notes");
    blocked = false;
    saved = false;
    assert.equal(await app.dispatch("storage.clear", { key }), false);
    assert.equal(page.localStorage.getItem(key), null);
    saved = true;
    assert.equal(await app.dispatch("storage.clear", { key }), true);
    assert.equal(page.localStorage.getItem("am:tours:v1"), "keep");
    assert.equal(await app.dispatch("storage.clear", { key: "other" }), false);
  });

  it("a clear requested during restoration cannot resurrect the erased namespace", async () => {
    let finishRead!: (reply: unknown) => void;
    const native = { "am:notebook:v1": "erase", "am:tours:v1": "keep" };
    const page = sandbox({ inApp: true, replies: {
      "storage.read": new Promise((resolve) => { finishRead = resolve; }),
      "storage.clear": { status: "ok" },
    } });
    page.run();
    const app = page.window.__AM_APP__ as { dispatch(name: string, payload: unknown): Promise<boolean> };
    assert.equal(await app.dispatch("storage.clear", { key: "am:notebook:v1" }), true);
    finishRead({ status: "ok", value: JSON.stringify(native) });
    await page.settle();
    assert.equal(page.localStorage.getItem("am:notebook:v1"), null);
    assert.equal(page.localStorage.getItem("am:tours:v1"), "keep");
    assert.deepEqual(snapshots(page), [{ "am:tours:v1": "keep" }]);
  });

  it("respects other windows' removals and full clears during a pending recovery", async () => {
    for (const erased of ["am:notes", null]) {
      let finishRead!: (reply: unknown) => void;
      const page = sandbox({ inApp: true, replies: {
        "storage.read": new Promise((resolve) => { finishRead = resolve; }),
      } });
      page.run();
      page.fire("window", "storage", { storageArea: page.localStorage, key: erased, newValue: null });
      finishRead({ status: "ok", value: JSON.stringify({ "am:notes": "old", "am:tours": "keep" }) });
      await page.settle();
      page.tick();
      await page.settle();
      assert.equal(page.localStorage.getItem("am:notes"), null);
      assert.equal(page.localStorage.getItem("am:tours"), erased === null ? null : "keep");
      assert.deepEqual(snapshots(page).at(-1), erased === null ? {} : { "am:tours": "keep" });
    }
  });

  it("backs up and recovers a valid multilingual notebook larger than one bridge message", async () => {
    const notebook = JSON.stringify(parseNotebookDocument({
      ...emptyNotebook(),
      entries: Array.from({ length: 100 }, (_, i) => ({
        id: `n-${i}`, kind: "note", title: "Observation", text: '光/🔬"'.repeat(400),
        frame: { paper: "brownian-motion", anchor: "arg-bm-observable", view: "reading", detail: 1, lens: "paper", open: "" },
        createdAt: "2026-09-17T14:00:00.000Z",
      })),
    }));
    const stored = { "am:notebook:v1": notebook };
    const snapshot = Buffer.from(JSON.stringify(stored));
    assert.ok(snapshot.length > MAX_MESSAGE_BYTES);
    let committed = Buffer.from('{"am:notes":"previous"}');
    let parts: Buffer[] = [];
    let expectedSize = 0;
    let interrupt = true;
    const respond = (message: Message) => {
      assert.equal(validateEditionMessage(message).ok, true);
      const { type, body } = message;
      if (type === "storage.beginSnapshot") {
        expectedSize = Number(body.bytes);
        parts = [];
        return { status: "ok", transfer: "upload" };
      }
      if (type === "storage.appendSnapshot") {
        if (interrupt && parts.length === 1) return { status: "unavailable" };
        assert.equal(body.transfer, "upload");
        const received = parts.reduce((n, part) => n + part.length, 0);
        assert.equal(body.offset, received);
        const part = Buffer.from(String(body.data), "base64url");
        parts.push(part);
        if (received + part.length === expectedSize) committed = Buffer.concat(parts);
        return { status: "ok" };
      }
      if (type === "storage.read") {
        assert.equal(body.chunked, true);
        return { status: "ok", transfer: "download", bytes: committed.length };
      }
      if (type === "storage.readSnapshotPart") {
        assert.equal(body.transfer, "download");
        const offset = Number(body.offset);
        if (interrupt && offset > 0) return { status: "missing" };
        return { status: "ok", value: committed.subarray(offset, offset + SNAPSHOT_PART_BYTES).toString("base64").replace(/\//g, "_") };
      }
    };
    const writer = sandbox({ inApp: true, stored, respond });
    writer.run();
    writer.tick();
    await writer.settle();
    assert.equal(committed.toString(), '{"am:notes":"previous"}');
    interrupt = false;
    writer.fire("window", "pagehide");
    await writer.settle();
    assert.deepEqual(committed, snapshot);
    assert.ok(writer.of("storage.appendSnapshot").length > 2);
    const reader = sandbox({ inApp: true, respond });
    interrupt = true;
    reader.run();
    await reader.settle();
    assert.equal(reader.localStorage.length, 0);
    assert.equal(reader.reloads(), 0);
    interrupt = false;
    reader.fire("window", "pagehide");
    await reader.settle();
    assert.equal(reader.localStorage.getItem("am:notebook:v1"), notebook);
    assert.equal(reader.reloads(), 1);
    assert.equal(reader.of("storage.beginSnapshot").length, 0);
  });

  it("restores a snapshot into an empty store and loads the page once more, and only once", async () => {
    const snapshot = JSON.stringify({
      [SITE_THEME_KEY]: "kramgasse-night",
      "am:notebook:v1": "[1]",
      "evil:key": "x",
    });
    const replies = { "storage.read": { status: "ok", value: snapshot } };
    const page = sandbox({ inApp: true, replies });
    page.run();
    await page.settle();
    assert.deepEqual(
      page.of("storage.read").map((message) => message.body),
      [{ namespace: "localStorage", key: "snapshot", chunked: true }],
    );
    assert.equal(page.localStorage.getItem(SITE_THEME_KEY), "kramgasse-night");
    assert.equal(page.localStorage.getItem("am:notebook:v1"), "[1]");
    assert.equal(page.localStorage.getItem("evil:key"), null, "only the site's own keys come back");
    assert.equal(page.reloads(), 1);

    const again = sandbox({ inApp: true, replies, session: { "am-app:restored": "1" } });
    again.run();
    await again.settle();
    assert.equal(again.reloads(), 0, "a second restore in the same session never reloads");
  });

  it("does not ask for a snapshot when the page already has its data, or reload when there is none", async () => {
    const withData = sandbox({ inApp: true, stored: { "am:notebook:v1": "[1]" } });
    withData.run();
    await withData.settle();
    assert.deepEqual(withData.of("storage.read"), []);

    const missing = sandbox({ inApp: true, replies: { "storage.read": { status: "missing" } } });
    missing.run();
    await missing.settle();
    assert.equal(missing.reloads(), 0);
    assert.equal(missing.localStorage.length, 0);
  });
});

describe("the type size the app maps from the reader's system text size", () => {
  const sizes = (page: ReturnType<typeof sandbox>) =>
    page
      .of("settings.changed")
      .flatMap((message) => (message.body.typeSize === undefined ? [] : [message.body.typeSize]));
  const settingsOf = (page: ReturnType<typeof sandbox>) =>
    JSON.parse(JSON.stringify((page.window.__AM_APP__ as { settings: unknown }).settings));

  it("is the site's own four steps, from its registry", () => {
    assert.deepEqual([...SITE_TYPE_SIZES], [100, 112, 125, 150]);
  });

  it("fills in for a reader who chose no size, and is put back after the site's pre-paint", () => {
    const page = sandbox({ inApp: true, typeScale: null, appSettings: '{"typeSize":150}' });
    page.run();
    assert.equal(page.typeScale(), "150");
    // The site's pre-paint then writes its default; the observer runs before the first paint.
    page.setTypeScale("100");
    assert.equal(page.typeScale(), "150");
    assert.deepEqual(sizes(page), [150]);
    assert.deepEqual(settingsOf(page), { typeSize: 150 });
  });

  it("leaves a size the reader chose in the page alone, and reports that one", () => {
    const page = sandbox({
      inApp: true,
      typeScale: null,
      appSettings: '{"typeSize":150}',
      stored: { [SITE_TYPE_SCALE_KEY]: "112" },
    });
    page.run();
    page.setTypeScale("112");
    assert.equal(page.typeScale(), "112");
    assert.deepEqual(sizes(page), [112]);
  });

  it("follows a new system text size live, through settings.changed", () => {
    const page = sandbox({ inApp: true, typeScale: null, appSettings: '{"typeSize":100}' });
    page.run();
    page.setTypeScale("100");
    const app = page.window.__AM_APP__ as { dispatch: (name: string, payload: unknown) => boolean };
    assert.equal(app.dispatch("settings.changed", { typeSize: 125 }), true);
    assert.equal(page.typeScale(), "125");
    // A size the site does not have is ignored.
    app.dispatch("settings.changed", { typeSize: 300 });
    assert.equal(page.typeScale(), "125");
    assert.deepEqual(sizes(page), [100, 125]);
  });

  it("keeps only a size the site has: anything else in the snapshot never reaches the page", () => {
    for (const json of ['{"typeSize":133}', '{"typeSize":"150"}', '{"theme":"x"}', "7", "null"]) {
      const page = sandbox({ inApp: true, typeScale: null, appSettings: json });
      page.run();
      page.setTypeScale("100");
      assert.equal(page.typeScale(), "100", json);
      assert.deepEqual(settingsOf(page), {}, json);
    }
  });

  it("without the app's snapshot, the page's own size stands and is reported", () => {
    const page = sandbox({ inApp: true, typeScale: null });
    page.run();
    page.setTypeScale("125");
    assert.equal(page.typeScale(), "125");
    assert.deepEqual(sizes(page), [125]);
  });
});


describe("native reading preferences in the installed edition", () => {
  type Row = { key: string; selected: string | null; options: { value: string; label: string }[] };
  const readingOnly = "am:settings:v1:readingOnly";
  const measure = "am:settings:v1:measure";
  function controls(page: ReturnType<typeof sandbox>) {
    const app = page.window.__AM_APP__ as {
      dispatch: (name: string, payload: unknown) => boolean;
      readingPreferences: () => Promise<string | null>;
    };
    return {
      rows: async () => JSON.parse((await app.readingPreferences())!) as Row[],
      change: (key: string, value: unknown) => app.dispatch("settings.changed", { key, value }),
    };
  }

  it("edits the website's five registered preferences, including a stored choice made on the page", async () => {
    const page = sandbox({ inApp: true, typeScale: null, stored: { [measure]: "wide", "am:notebook:v1": "private" } });
    page.run();
    const { rows, change } = controls(page);
    assert.equal((await rows()).length, 5);
    assert.equal((await rows()).some((row) => row.key.includes("notebook")), false);
    assert.equal((await rows()).find((row) => row.key === measure)?.selected, "wide");
    for (const [key, attr, choice] of [
      [readingOnly, "data-reading-only", "on"], [measure, "data-measure", "narrow"],
      [SITE_TYPE_SCALE_KEY, "data-type-scale", "150"], ["am:settings:v1:contrast", "data-contrast", "high"],
      ["am:settings:v1:paragraphSpacing", "data-paragraph-spacing", "relaxed"],
    ] as const) {
      assert.equal(change(key, choice), true);
      assert.equal(page.attribute(attr), choice);
      assert.equal(page.localStorage.getItem(key), choice);
    }
    page.tick();
    await page.settle();
    const mirrored = JSON.parse(String(page.of("storage.write").at(-1)?.body.value));
    assert.deepEqual(mirrored, Object.fromEntries(page.localStorage.data));
    const nextDocument = sandbox({ inApp: true, typeScale: null, stored: mirrored });
    nextDocument.run();
    assert.deepEqual(await controls(nextDocument).rows(), await rows());
    assert.equal(change("am:notebook:v1", "replacement"), false);
    assert.equal(change(readingOnly, "true"), false);
    assert.equal(change(readingOnly, null), false);
    assert.equal(page.localStorage.getItem("am:notebook:v1"), "private");
    assert.equal(page.reloads(), 0);
  });

  it("switches between a fixed step and current Dynamic Type, including changes from another window", async () => {
    const page = sandbox({ inApp: true, typeScale: null, appSettings: '{"typeSize":125}', stored: { [readingOnly]: "off" } });
    page.run();
    const { rows, change } = controls(page);
    const typeRow = async () => (await rows()).find((row) => row.key === SITE_TYPE_SCALE_KEY);
    assert.equal((await typeRow())?.selected, null);
    assert.equal(change(SITE_TYPE_SCALE_KEY, "112"), true);
    (page.window.__AM_APP__ as { dispatch: (name: string, value: unknown) => boolean }).dispatch("settings.changed", { typeSize: 150 });
    assert.equal(page.typeScale(), "112");
    assert.equal(change(SITE_TYPE_SCALE_KEY, null), true);
    assert.equal(page.typeScale(), "150");
    assert.equal(page.localStorage.getItem(SITE_TYPE_SCALE_KEY), null);
    assert.equal((await typeRow())?.selected, null);
    page.localStorage.data.set(readingOnly, "on");
    page.fire("window", "storage", { key: readingOnly, newValue: "on", storageArea: page.localStorage });
    assert.equal(page.attribute("data-reading-only"), "on");
    assert.equal((await rows()).find((row) => row.key === readingOnly)?.selected, "on");
    page.localStorage.data.delete(readingOnly);
    page.fire("window", "storage", { key: readingOnly, newValue: null, storageArea: page.localStorage });
    assert.equal(page.attribute("data-reading-only"), "off");
  });

  it("keeps saved choices intact while a lost WebKit store is being recovered", async () => {
    const page = sandbox({
      inApp: true, typeScale: null,
      replies: { "storage.read": { status: "ok", value: JSON.stringify({ [readingOnly]: "on" }) } },
    });
    page.run();
    const { rows, change } = controls(page);
    assert.equal(change(readingOnly, "off"), false);
    assert.equal((await rows()).find((row) => row.key === readingOnly)?.selected, "on");
    assert.equal(page.of("storage.read").length, 1);
    assert.equal(page.reloads(), 1);
  });
});
