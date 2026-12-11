import {
  type JourneySourceNavigation,
  propagateSourceReturnHref,
  type SourceReturnContext,
} from "./sourceHandoff.ts";

type OwnedLink = { original: string; decorated: string; added: ReadonlyMap<string, string> };

function withoutOwnedFields(href: string, entry: OwnedLink): string {
  if (href === entry.decorated) return entry.original;
  const hashAt = href.indexOf("#");
  const address = hashAt < 0 ? href : href.slice(0, hashAt);
  const fragment = hashAt < 0 ? "" : href.slice(hashAt);
  const queryAt = address.indexOf("?");
  if (queryAt < 0) return href;
  // Another reader controller may add its own query or fragment after ours. Remove only the
  // exact fields we added, retaining its bytes and every field that existed before enhancement.
  const fields = address.slice(queryAt + 1).split("&");
  const remaining = fields.filter((field) => {
    const pairs = [...new URLSearchParams(field)];
    const pair = pairs.length === 1 ? pairs[0] : undefined;
    return !pair || entry.added.get(pair[0]) !== pair[1];
  });
  return `${address.slice(0, queryAt)}${remaining.length ? `?${remaining.join("&")}` : ""}${fragment}`;
}

/** Real hrefs preserve keyboard, copy-link and new-tab navigation without intercepting clicks. */
export function mountSourceReturnLinks(
  root: HTMLElement,
  context: SourceReturnContext,
  navigation: readonly JourneySourceNavigation[],
): () => void {
  const owned = new Map<HTMLAnchorElement, OwnedLink>();
  const view = root.ownerDocument.defaultView;
  const updateAnchor = (anchor: HTMLAnchorElement) => {
    const value = anchor.getAttribute("href");
    if (value === null) return;
    const previous = owned.get(anchor);
    const eligible =
      !anchor.hasAttribute("download") &&
      (!anchor.target || anchor.target === "_self" || anchor.target === "_blank");
    if (eligible && value === previous?.decorated) return;
    const original = previous ? withoutOwnedFields(value, previous) : value;
    let decorated: string | null = null;
    if (view && eligible) {
      try {
        const target = new URL(original, view.location.href);
        if (target.origin === view.location.origin) {
          decorated = propagateSourceReturnHref(
            target.pathname + target.search + target.hash,
            context,
            navigation,
          );
        }
      } catch {
        // A malformed or non-navigation address stays untouched.
      }
    }
    if (decorated === null) {
      if (previous && original !== value) anchor.setAttribute("href", original);
      owned.delete(anchor);
      return;
    }
    const originalQuery = new URL(original, view?.location.href).searchParams;
    const added = new Map(
      [...new URL(decorated, view?.location.href).searchParams].filter(
        ([key]) => !originalQuery.has(key),
      ),
    );
    if (added.size === 0) {
      owned.delete(anchor);
      return;
    }
    owned.set(anchor, { original, decorated, added });
    if (value !== decorated) anchor.setAttribute("href", decorated);
  };
  const update = () => {
    for (const anchor of owned.keys()) if (!root.contains(anchor)) owned.delete(anchor);
    for (const anchor of root.querySelectorAll<HTMLAnchorElement>("a[href]")) updateAnchor(anchor);
  };
  const refresh = (event: Event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest<HTMLAnchorElement>("a[href]");
    if (anchor && root.contains(anchor)) updateAnchor(anchor);
  };
  update();
  const observer = view ? new view.MutationObserver(update) : null;
  observer?.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["href", "download", "target"],
  });
  const events = ["pointerdown", "focusin", "contextmenu", "auxclick", "click"] as const;
  for (const event of events) {
    root.addEventListener(event, refresh, true);
    // Split readers refresh their destination and fragment in a descendant bubble handler.
    // Reapply the admitted return after that handler, before native activation or copying.
    root.addEventListener(event, refresh);
  }
  return () => {
    observer?.disconnect();
    for (const event of events) {
      root.removeEventListener(event, refresh, true);
      root.removeEventListener(event, refresh);
    }
    for (const [anchor, entry] of owned) {
      const value = anchor.getAttribute("href");
      if (value !== null) {
        const original = withoutOwnedFields(value, entry);
        if (original !== value) anchor.setAttribute("href", original);
      }
    }
    owned.clear();
  };
}
