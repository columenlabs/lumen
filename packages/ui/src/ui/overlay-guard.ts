// Esc closes the topmost thing only. A Radix overlay (Dialog, Sheet, AlertDialog) hears Esc on the
// document before a base-ui picker open inside it (LumenSelector, Combobox), which isn't one of
// Radix's layers, so one Esc closed both. While such a picker is open the overlay leaves Esc to it.

const OPEN_PICKER = '[data-slot="lumen-selector"][data-open], [data-slot="combobox-content"][data-open]';

/** Whether a picker is open, so a panel that closes on Esc leaves this one to it. */
export const pickerOpen = () => !!document.querySelector(OPEN_PICKER);

/** The overlay's `onEscapeKeyDown`: ignores Esc while a picker is open, else runs the caller's. */
export function escapeToPicker(own?: (e: KeyboardEvent) => void) {
  return (e: KeyboardEvent) => {
    if (document.querySelector(OPEN_PICKER)) {
      e.preventDefault();
      return;
    }
    own?.(e);
  };
}

// A layer another script puts on the page (a password manager's save prompt, a grammar checker, a
// support chat) is not the app's. Every element the kit draws carries `data-slot`, so a top-level
// element of the page that neither is nor holds one belongs to someone else. While a modal overlay is
// open, theme.css keeps such a layer clickable, and a click or focus in it is not "outside" the
// overlay: closing it never closes ours.

/** Whether `target` sits in a layer the app did not draw (see above). */
export function inForeignLayer(target: EventTarget | null): boolean {
  let node = target instanceof Node ? target : null;
  // Out of shadow roots to their hosts, then up to the page's top-level element.
  while (node) {
    const root = node.getRootNode();
    if (root instanceof ShadowRoot) {
      node = root.host;
      continue;
    }
    const parent = node.parentNode;
    if (!parent || parent === document.body || parent === document.documentElement) break;
    node = parent;
  }
  if (!(node instanceof Element) || node === document.body || node === document.documentElement) {
    return false;
  }
  return !node.matches('[data-slot]') && !node.querySelector('[data-slot]');
}

/** The overlay's `onInteractOutside`: ignores a click or focus in a foreign layer, else runs the caller's. */
export function keepForForeign<E extends Event>(own?: (e: E) => void) {
  return (e: E) => {
    if (inForeignLayer(e.target)) {
      e.preventDefault();
      return;
    }
    own?.(e);
  };
}
