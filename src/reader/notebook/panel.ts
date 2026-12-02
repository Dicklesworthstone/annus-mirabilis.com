import { createModalCloseButton, makeDismissible } from "../../a11y/modal/dismiss.ts";
import { capstoneCaptureHref } from "./capstoneEntry.ts";
import { appendCapstoneView } from "./capstoneView.ts";
import { exerciseResponseHref, exerciseResponseText } from "./exerciseEntry.ts";
import { exportNotebookHtml, exportNotebookJson } from "./export.ts";
import { mountNotebookMergePanel } from "./mergePanel.ts";
import type { NotebookReviewResult } from "./mergeReview.ts";
import { readNotebookDocument } from "./migrations/teachBack.ts";
import type { NotebookChange, NotebookStore } from "./notebookStore.ts";
import { NOTEBOOK_RECORDING_PREVIEW_EVENT } from "./recordingLaunch.ts";
import { appendRecordingView } from "./recordingView.ts";
import {
  NOTEBOOK_LIMITS,
  NOTEBOOK_PAPERS,
  type NotebookEntry,
  type NotebookFrame,
  notebookFrameHref,
} from "./schema.ts";
import { teachBackHref } from "./teachBackEntry.ts";

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = ""): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}
function button(label: string, action: () => void) {
  const element = node("button", label);
  element.type = "button";
  element.className = "secondary";
  element.addEventListener("click", action);
  return element;
}
export const NOTEBOOK_KIND_LABELS = {
  question: "Question",
  example: "Example",
  nextStep: "Next step",
  note: "Note",
  replay: "Comparison replay",
  capstone: "Capstone reconstruction",
  teachBack: "Teach-back explanation",
  exercise: "Exercise response",
  recording: "Experiment recording",
} as const;
export type NotebookDraft = Readonly<{ frame: NotebookFrame; title: string }>;
/** The names the rest of the site uses (/papers/, the home plates), not the route slugs. */
const PAPER_NAMES: Readonly<Record<string, string>> = {
  "light-quanta": "Light quanta",
  "brownian-motion": "Brownian motion",
  "special-relativity": "Special relativity",
  "mass-energy": "Mass and energy",
  "molecular-dimensions": "Molecular dimensions (the dissertation)",
};

/**
 * Imperative island: private text never goes into server props, URLs, innerHTML or analytics.
 *
 * Two forms. By default a modal sheet, opened from the header on any page. With `inline`, the
 * notebook is part of the page it is mounted in (/notebook/, TanElk's ruling 66.1: "A page called
 * Notebook that hides the notebook behind a button is one click of friction for nothing"): a plain
 * section, rendered at once, with no X, no press-outside and no Escape, because it is not an
 * overlay. Everything inside it (entries, edit, remove, export, import, clear) is the same code.
 */
export function mountNotebookPanel(
  host: HTMLElement,
  store: NotebookStore,
  onClear: () => void = () => {},
  options: Readonly<{ inline?: boolean }> = {},
) {
  const dialog = options.inline === true ? null : node("dialog");
  const container: HTMLElement = dialog ?? node("section");
  container.className = dialog ? "notebook-dialog" : "notebook-inline";
  if (dialog) dialog.setAttribute("data-notebook-dialog", "true");
  else container.setAttribute("data-notebook-inline-view", "true");
  const heading = node("h2", dialog ? "Your reading notebook" : "In your notebook");
  heading.id = "reading-notebook-title";
  // On the page, the heading is where focus returns after an action; it is not a tab stop.
  if (!dialog) heading.tabIndex = -1;
  container.setAttribute("aria-labelledby", heading.id);
  const intro = node(
    "p",
    "Private notes on this device. Export important notes before clearing browser data or changing devices. Nothing is uploaded.",
  );
  const close = createModalCloseButton("Close notebook");
  const status = node("p");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  status.setAttribute("aria-atomic", "true");
  const error = node("p");
  error.setAttribute("role", "alert");
  const resume = node("section");
  resume.setAttribute("aria-label", "Last reading place");
  const resumeLink = node("a");
  const recapLabel = node("summary");
  const recap = node("p");
  const recapDetails = node("details");
  recapDetails.append(recapLabel, recap);
  resume.append(resumeLink, recapDetails);
  let previousPlace = "";
  const controls = node("div");
  controls.className = "actions";
  const form = node("form");
  form.hidden = true;
  form.setAttribute("aria-label", "Write a reading note");
  const frameLabel = node("p");
  const label = node("label", "Your note or question");
  const textarea = node("textarea");
  textarea.rows = 5;
  textarea.maxLength = NOTEBOOK_LIMITS.text;
  textarea.id = "reading-notebook-text";
  label.htmlFor = textarea.id;
  const save = node("button", "Save note");
  save.type = "submit";
  const cancel = button("Cancel editing", () => {
    draft = null;
    editing = null;
    textarea.value = "";
    form.hidden = true;
    home();
  });
  form.append(frameLabel, label, textarea, save, cancel);
  const confirmation = node("section");
  confirmation.hidden = true;
  confirmation.setAttribute("aria-label", "Confirm notebook action");
  const list = node("div");
  list.className = "notebook-entries";
  const recovery = button("Download the notebook as it was saved", () => {
    const raw = store.getSnapshot().recoveryRaw;
    if (raw !== null) download(raw, "notebook-preserved-original.txt", "text/plain;charset=utf-8");
  });
  const retry = button("Retry saving", () => {
    report(store.retry());
  });
  const load = button("Load saved notebook", () =>
    confirm(
      "Export any notes from this tab first. Loading the saved notebook replaces this tab's unsaved work.",
      () => {
        const result = store.reloadConfirmed();
        report(result);
        if (!result.ok) return;
        textarea.value = "";
        form.hidden = true;
        draft = null;
        editing = null;
      },
    ),
  );
  const combine = button("Review and combine notebooks", () => {
    importGeneration++;
    importFile.value = "";
    showMerge(store.previewSavedMerge());
  });
  const clear = button("Clear notebook", () =>
    confirm(
      "Clear all saved notes and the remembered reading place? Export first to keep a copy. Other settings and discovery notes are not changed.",
      () => {
        const result = store.clearConfirmed();
        report(result);
        if (result.ok) {
          onClear();
          textarea.value = "";
          form.hidden = true;
          draft = null;
          editing = null;
          if (store.getSnapshot().persistence !== "saved")
            error.textContent =
              "This tab is empty, but saved data could not be cleared on this device. Retry saving when storage is available.";
        }
      },
    ),
  );
  const exportJson = button("Export notebook JSON", () =>
    download(
      exportNotebookJson(store.getSnapshot().document),
      "annus-reading-notebook.json",
      "application/json",
    ),
  );
  const exportReadable = button("Export readable notebook", () =>
    download(
      exportNotebookHtml(store.getSnapshot().document),
      "annus-reading-notebook.html",
      "text/html;charset=utf-8",
    ),
  );
  controls.append(exportJson, exportReadable, retry, recovery, combine, load, clear);
  const importLabel = node("label", "Import an exported notebook JSON file");
  const importFile = node("input");
  importFile.type = "file";
  importFile.accept = ".json,application/json";
  importFile.id = "reading-notebook-import";
  importLabel.htmlFor = importFile.id;
  // In the sheet, the tools come first, as before. On the page the reader's own entries come first
  // and export, import and clear follow them; the page around it already says what the intro says.
  container.append(
    ...(dialog
      ? [
          close,
          heading,
          intro,
          status,
          error,
          controls,
          importLabel,
          importFile,
          confirmation,
          form,
          resume,
          list,
        ]
      : [
          heading,
          status,
          error,
          confirmation,
          form,
          resume,
          list,
          controls,
          importLabel,
          importFile,
        ]),
  );
  host.append(container);
  let previousFocus: HTMLElement | null = null,
    draft: NotebookDraft | null = null,
    editing: string | null = null;
  let renderedEntries: readonly NotebookEntry[] | null = null;
  type EntryView = {
    content: string;
    article: HTMLElement;
    dispose?: () => void;
  };
  const entryViews = new Map<string, EntryView>();
  const paperSections = new Map<string, HTMLElement>();
  function clearEntries() {
    for (const view of entryViews.values()) view.dispose?.();
    entryViews.clear();
    paperSections.clear();
    list.replaceChildren();
    renderedEntries = null;
  }
  const urls = new Map<string, ReturnType<typeof setTimeout>>();
  let disposed = false,
    importGeneration = 0;
  let mergePanel: ReturnType<typeof mountNotebookMergePanel> | null = null;
  function clearMerge() {
    mergePanel?.dispose();
    mergePanel = null;
  }
  function showMerge(result: NotebookReviewResult) {
    clearMerge();
    confirmation.replaceChildren();
    confirmation.hidden = true;
    if (!result.ok) {
      report(result);
      return;
    }
    error.textContent = "";
    confirmation.hidden = false;
    mergePanel = mountNotebookMergePanel(
      confirmation,
      store,
      result.review,
      () => {
        report({ ok: true });
        clearMerge();
        confirmation.hidden = true;
        home();
      },
      () => {
        clearMerge();
        confirmation.hidden = true;
        home();
      },
    );
  }
  importFile.addEventListener("change", () => {
    const generation = ++importGeneration;
    // A new file selection withdraws the old confirmation immediately, even if reading fails.
    clearMerge();
    confirmation.replaceChildren();
    confirmation.hidden = true;
    const file = importFile.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1_048_576) {
      error.textContent = "This file is too large for a reading notebook. Nothing was imported.";
      importFile.value = "";
      return;
    }
    void file
      .text()
      .then((text) => {
        if (disposed || generation !== importGeneration) return;
        const imported = readNotebookDocument(JSON.parse(text));
        showMerge(store.previewImport(imported));
      })
      .catch(() => {
        if (!disposed && generation === importGeneration)
          error.textContent =
            "This file is unsupported or malformed. No entries were imported. Keep the original file.";
      })
      .finally(() => {
        if (!disposed && generation === importGeneration) importFile.value = "";
      });
  });
  function report(result: NotebookChange) {
    error.textContent = result.ok ? "" : result.message;
    if (result.ok) status.textContent = store.getSnapshot().message;
  }
  function download(text: string, filename: string, type: string) {
    try {
      const url = URL.createObjectURL(new Blob([text], { type })),
        link = node("a");
      link.href = url;
      link.download = filename;
      container.append(link);
      link.click();
      link.remove();
      urls.set(
        url,
        setTimeout(() => {
          URL.revokeObjectURL(url);
          urls.delete(url);
        }, 1000),
      );
      status.textContent =
        "Downloaded. The file holds your private notes, so keep it somewhere private.";
    } catch {
      error.textContent = "This browser could not download the notebook. Your notes remain here.";
    }
  }
  function confirm(message: string, action: () => void) {
    importGeneration++;
    importFile.value = "";
    clearMerge();
    confirmation.replaceChildren(
      node("p", message),
      button("Confirm", () => {
        action();
        confirmation.hidden = true;
        home();
      }),
      button("Cancel", () => {
        confirmation.hidden = true;
        home();
      }),
    );
    confirmation.hidden = false;
    confirmation.querySelector("button")?.focus();
  }
  function render() {
    const state = store.getSnapshot();
    status.textContent = state.message;
    container.dataset.persistence = state.persistence;
    retry.hidden = state.persistence !== "session-only";
    recovery.hidden = state.recoveryRaw === null;
    load.hidden = state.persistence !== "conflict";
    combine.hidden = state.persistence !== "conflict";
    clear.disabled = state.persistence === "conflict";
    // An empty notebook offers nothing to export: the two export buttons appear with the first
    // entry. Clear stays while a remembered reading place is left to forget. Import stays always,
    // because it is how a notebook reaches a new device, which is exactly when this one is empty.
    const nothingSaved = state.document.entries.length === 0;
    exportJson.hidden = nothingSaved;
    exportReadable.hidden = nothingSaved;
    clear.hidden = nothingSaved && state.document.lastPlace === null;
    const last = state.document.lastPlace;
    const placeKey = JSON.stringify(last);
    if (placeKey !== previousPlace) {
      previousPlace = placeKey;
      resume.hidden = last === null;
      recapDetails.open = false;
      if (last) {
        resumeLink.href = notebookFrameHref(last.frame);
        resumeLink.textContent = `Continue ${PAPER_NAMES[last.frame.paper]}: ${last.title}`;
        recapLabel.textContent =
          last.recapKind === "page-location"
            ? "Journal page location"
            : last.recapKind === "source-excerpt"
              ? "Read the saved passage excerpt"
              : "Read the recap";
        recap.textContent = last.recap;
      } else {
        resumeLink.removeAttribute("href");
        resumeLink.textContent = "";
        recap.textContent = "";
      }
    }
    if (state.document.entries === renderedEntries) return;
    renderedEntries = state.document.entries;
    // The store validates every commit into new objects, including a change of reading place.
    // Compare complete admitted entries by value, and keep unchanged editors attached: rebuilding
    // the list discarded their private drafts, selection and any comparison already running.
    const contents = new Map(renderedEntries.map((entry) => [entry.id, JSON.stringify(entry)]));
    for (const [id, view] of entryViews) {
      if (contents.get(id) === view.content) continue;
      view.dispose?.();
      view.article.remove();
      entryViews.delete(id);
    }
    for (const [paper, section] of paperSections) {
      if (renderedEntries.some((entry) => entry.frame.paper === paper)) continue;
      section.remove();
      paperSections.delete(paper);
    }
    if (!renderedEntries.length) {
      list.replaceChildren(
        node(
          "p",
          "No entries yet. On a paper page, press the bookmark beside a passage heading to save a question, a next step or a note.",
        ),
      );
      return;
    }
    // Only the empty-state paragraph is replaced; existing paper sections remain connected.
    list.querySelector(":scope > p")?.remove();
    let nextSection = list.firstElementChild;
    for (const paper of NOTEBOOK_PAPERS) {
      const entries = renderedEntries.filter((entry) => entry.frame.paper === paper);
      if (!entries.length) continue;
      let section = paperSections.get(paper);
      if (!section) {
        section = node("section");
        section.append(node("h3", PAPER_NAMES[paper] ?? paper.replaceAll("-", " ")));
        paperSections.set(paper, section);
      }
      if (section !== nextSection) list.insertBefore(section, nextSection);
      nextSection = section.nextElementSibling;
      let nextArticle = section.firstElementChild?.nextElementSibling ?? null;
      for (const entry of entries) {
        const retained = entryViews.get(entry.id);
        if (retained) {
          if (retained.article !== nextArticle) section.insertBefore(retained.article, nextArticle);
          nextArticle = retained.article.nextElementSibling;
          continue;
        }
        const article = node("article");
        article.className = "notebook-entry";
        const entryView: EntryView = { content: JSON.stringify(entry), article };
        entryViews.set(entry.id, entryView);
        const link = node("a", entry.title);
        link.href =
          entry.kind === "capstone"
            ? capstoneCaptureHref(entry.capstone)
            : entry.kind === "teachBack"
              ? teachBackHref(entry.frame.paper, entry.teachBack)
              : entry.kind === "exercise"
                ? exerciseResponseHref(entry.frame.paper, entry.exercise)
                : notebookFrameHref(entry.frame);
        link.addEventListener("click", (event) => {
          if (
            event.button === 0 &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.altKey &&
            !event.shiftKey
          )
            closePanel();
        });
        const body = node(
          "p",
          entry.kind === "exercise" ? exerciseResponseText(entry.text, entry.exercise) : entry.text,
        );
        body.className = "notebook-text";
        const edit = button("Edit note", () => {
          draft = { frame: entry.frame, title: entry.title };
          editing = entry.id;
          frameLabel.textContent = entry.title;
          textarea.maxLength = entry.kind === "replay" ? 10000 : NOTEBOOK_LIMITS.text;
          textarea.value = entry.text;
          save.textContent = "Save changes";
          form.hidden = false;
          textarea.focus();
        });
        edit.setAttribute(
          "aria-label",
          `Edit ${NOTEBOOK_KIND_LABELS[entry.kind].toLowerCase()}: ${entry.title}`,
        );
        const remove = button("Remove entry", () =>
          confirm(`Remove the saved entry “${entry.title}”?`, () => {
            report(store.remove(entry.id));
          }),
        );
        article.append(node("h4", NOTEBOOK_KIND_LABELS[entry.kind]), link);
        if (entry.kind === "teachBack") article.append(node("p", entry.teachBack.prompt));
        if (entry.kind === "exercise") article.append(node("p", entry.exercise.prompt));
        article.append(body);
        if (entry.kind === "replay") {
          const evidenceHost = node("div");
          const inspect = button("Open the saved comparison", () => {
            inspect.disabled = true;
            void Promise.all([import("./replayView.ts"), import("./replayCurrent.ts")])
              .then(([view, current]) => {
                if (disposed || entryViews.get(entry.id) !== entryView || !shown()) return;
                const mounted = view.mountReplayView(
                  evidenceHost,
                  entry,
                  store,
                  current.replayEnvironment(entry.replay),
                );
                entryView.dispose = mounted.dispose;
                inspect.hidden = true;
              })
              .catch(() => {
                if (!disposed && entryViews.get(entry.id) === entryView) {
                  inspect.disabled = false;
                  error.textContent =
                    "The saved comparison could not be opened here. It is still saved, and it can be exported.";
                }
              });
          });
          inspect.dataset.replayInspect = entry.id;
          article.append(inspect, evidenceHost);
        } else if (entry.kind === "exercise") {
          article.append(
            node(
              "p",
              `Saved ${entry.createdAt}, with guide revision ${entry.exercise.guideRevision}. This is your saved response, not a current checker verdict.`,
            ),
          );
          const revise = node("a", "Return to this exercise to restore or revise the response");
          revise.href = exerciseResponseHref(entry.frame.paper, entry.exercise);
          const source = node("a", "Read the linked source passage");
          source.href = notebookFrameHref(entry.frame);
          const reviseLine = node("p");
          const sourceLine = node("p");
          reviseLine.append(revise);
          sourceLine.append(source);
          article.append(reviseLine, sourceLine);
        } else if (entry.kind === "teachBack") {
          article.append(
            node(
              "p",
              `Saved ${entry.createdAt}, with guide revision ${entry.teachBack.guideRevision}. This question and explanation are kept as they were saved.`,
            ),
          );
          const revise = node("a", "Return to this question to save another explanation");
          revise.href = teachBackHref(entry.frame.paper, entry.teachBack);
          const source = node("a", "Read the linked source passage");
          source.href = notebookFrameHref(entry.frame);
          const reviseLine = node("p");
          const sourceLine = node("p");
          reviseLine.append(revise);
          sourceLine.append(source);
          article.append(reviseLine, sourceLine);
        } else {
          if (entry.kind === "capstone") appendCapstoneView(article, entry, download);
          if (entry.kind === "recording") appendRecordingView(article, entry, download);
          article.append(edit);
        }
        article.append(remove);
        section.insertBefore(article, nextArticle);
        nextArticle = article.nextElementSibling;
      }
    }
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!draft) return;
    const result = editing
      ? store.updateText(editing, textarea.value)
      : add("note", draft.frame, draft.title, textarea.value);
    report(result);
    if (result.ok) {
      textarea.value = "";
      draft = null;
      editing = null;
      form.hidden = true;
      home();
    }
  });
  function add(
    kind: Exclude<
      NotebookEntry["kind"],
      "replay" | "capstone" | "teachBack" | "exercise" | "recording"
    >,
    frame: NotebookFrame,
    title: string,
    text: string,
  ): NotebookChange {
    try {
      return store.add({
        id:
          typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `note-${Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("")}`,
        kind,
        frame,
        title,
        text,
        createdAt: new Date().toISOString(),
      });
    } catch {
      return {
        ok: false,
        message: "This browser could not create the note. Your typed text is still available.",
      };
    }
  }
  /** Where focus goes after an action: the X in the sheet, the heading on the page. */
  function home() {
    (dialog ? close : heading).focus();
  }
  function shown() {
    return dialog ? dialog.open : !disposed;
  }
  function openPanel(nextDraft?: NotebookDraft) {
    store.open();
    if (dialog && !dialog.open) {
      previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
    }
    // Already on the page: bring it into view instead of opening a sheet over it.
    if (!dialog) container.scrollIntoView({ block: "start" });
    render();
    if (nextDraft && !draft) {
      draft = nextDraft;
      editing = null;
      frameLabel.textContent = nextDraft.title;
      save.textContent = "Save note";
      form.hidden = false;
    }
    if (draft) textarea.focus();
    else home();
  }
  function closePanel() {
    if (!dialog?.open) return;
    importGeneration++;
    importFile.value = "";
    clearMerge();
    clearEntries();
    dialog.close();
    confirmation.hidden = true;
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  }
  // The X, a press outside, and Escape all close it the same way.
  const dismissal = new AbortController();
  if (dialog)
    makeDismissible(dialog, {
      onDismiss: closePanel,
      signal: dismissal.signal,
      closeButton: close,
    });
  // The same-page recorder announces only an admitted, inert preview. A pending or refused
  // request leaves the notebook open; the recorder then focuses its own visible preview.
  if (dialog)
    window.addEventListener(NOTEBOOK_RECORDING_PREVIEW_EVENT, closePanel, {
      signal: dismissal.signal,
    });
  const unsubscribe = store.subscribe(render);
  // The sheet renders when it opens; the page's notebook is open from the start.
  if (!dialog) render();
  return Object.freeze({
    open: openPanel,
    add,
    isOpen: () => dialog?.open === true,
    dispose() {
      disposed = true;
      importGeneration++;
      clearMerge();
      unsubscribe();
      closePanel();
      clearEntries();
      dismissal.abort();
      container.remove();
      for (const [url, timeout] of urls) {
        clearTimeout(timeout);
        URL.revokeObjectURL(url);
      }
      urls.clear();
    },
  });
}
