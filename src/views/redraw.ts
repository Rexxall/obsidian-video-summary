/**
 * Draws a part of the panel again without replacing what did not change, so a job event never
 * takes away the scroll place, the focus or a picture that is already on screen.
 *
 * The new drawing is made off screen and compared with the one shown. `part` marks an element
 * with no handler of its own: it stays, and only what differs inside it changes. Anything else
 * stays when it was drawn the same and is swapped when it was not.
 */
const parts = new WeakSet<Element>();
const kept = new WeakSet<Element>();
const keys = new WeakMap<Element, string>();
const facts = new WeakMap<Element, string>();
const drawn = new WeakMap<Element, string>();
const shells = new WeakMap<Element, Map<string, string>>();

export function part<T extends Element>(el: T, key?: string): T {
  parts.add(el);
  if (key !== undefined) keys.set(el, key);
  return el;
}

/** The element shown under this key stays exactly as it is (a field being typed in). */
export function keep<T extends Element>(el: T, key: string): T {
  kept.add(el);
  keys.set(el, key);
  return el;
}

/** What the handlers of this element remember and its text does not show. */
export function knows<T extends Element>(el: T, ...known: unknown[]): T {
  facts.set(el, JSON.stringify(known));
  return el;
}

/** Whether the element shown under this key was drawn from the same facts. */
export function isShown(host: Element | null | undefined, key: string, ...known: unknown[]) {
  const shown = Array.from(host?.children ?? []).find((el) => keys.get(el) === key);
  return !!shown && facts.get(shown) === JSON.stringify(known);
}

const look = (el: Element) => `${facts.get(el) ?? ''}${el.outerHTML}`;
const shellOf = (el: Element) =>
  new Map(Array.from(el.attributes).map(({ name, value }) => [name, value]));

function remember(el: Element) {
  if (kept.has(el)) return;
  if (!parts.has(el)) {
    drawn.set(el, look(el));
    return;
  }
  shells.set(el, shellOf(el));
  Array.from(el.children).forEach(remember);
}

/** Puts these elements in the host in this order, moving only those out of place. */
export function place(host: Element, nodes: Element[]) {
  const wanted = new Set(nodes);
  Array.from(host.children).forEach((el) => {
    if (!wanted.has(el)) el.remove();
  });
  let at = host.firstElementChild;
  nodes.forEach((node) => {
    if (node === at) at = node.nextElementSibling;
    else host.insertBefore(node, at);
  });
}

function update(shown: Element, next: Element) {
  const before = shells.get(shown) ?? new Map<string, string>();
  const now = shellOf(next);
  // Only what the drawing itself changed: a class set while in use (focus) stays.
  now.forEach((value, name) => {
    if (before.get(name) !== value) shown.setAttribute(name, value);
  });
  before.forEach((_, name) => {
    if (!now.has(name)) shown.removeAttribute(name);
  });
  shells.set(shown, now);
  const known = facts.get(next);
  if (known !== undefined) facts.set(shown, known);
  if (next.childElementCount > 0) {
    if (shown.childElementCount === 0) shown.textContent = '';
    updateChildren(shown, next);
  } else if (shown.childElementCount > 0 || shown.textContent !== next.textContent) {
    shown.textContent = next.textContent;
  }
}

function updateChildren(host: Element, fresh: Element) {
  const keyed = new Map<string, Element>();
  const plain: Element[] = [];
  Array.from(host.children).forEach((el) => {
    const key = keys.get(el);
    if (key === undefined) plain.push(el);
    else keyed.set(key, el);
  });
  const nodes = Array.from(fresh.children).map((next) => {
    const key = keys.get(next);
    const isPart = parts.has(next);
    const asDrawn = isPart || kept.has(next) ? '' : look(next);
    let shown: Element | undefined;
    if (key !== undefined) {
      shown = keyed.get(key);
    } else {
      const index = plain.findIndex((el) =>
        isPart
          ? parts.has(el) && el.tagName === next.tagName && el.classList[0] === next.classList[0]
          : drawn.get(el) === asDrawn,
      );
      if (index >= 0) [shown] = plain.splice(index, 1);
    }
    if (shown && kept.has(next)) return shown;
    if (shown && isPart && parts.has(shown)) {
      update(shown, next);
      return shown;
    }
    if (shown && !isPart && drawn.get(shown) === asDrawn) return shown;
    remember(next);
    return next;
  });
  place(host, nodes);
}

const alike = (root: Element, el: Element) => {
  const cls = el.classList[0];
  return Array.from(root.querySelectorAll(el.tagName + (cls ? `.${CSS.escape(cls)}` : '')));
};

/** Runs a redraw inside `root`; what had the focus has it again after, with the same selection. */
export function holdFocus(root: HTMLElement, draw: () => void) {
  const active = root.ownerDocument.activeElement;
  if (!active || active === root || !root.contains(active)) {
    draw();
    return;
  }
  const field = active as HTMLTextAreaElement;
  const { selectionStart, selectionEnd, scrollTop } = field;
  const places: Array<[around: Element, index: number]> = [];
  for (let up = active.parentElement; up; up = up.parentElement) {
    places.push([up, alike(up, active).indexOf(active)]);
    if (up === root) break;
  }
  draw();
  if (active.isConnected) return;
  const found = places.find(([around]) => around.isConnected);
  const again = found && (alike(found[0], active)[found[1]] as HTMLTextAreaElement | undefined);
  if (!again) return;
  again.focus({ preventScroll: true });
  if (typeof selectionStart !== 'number' || typeof again.setSelectionRange !== 'function') return;
  again.setSelectionRange(selectionStart, selectionEnd);
  again.scrollTop = scrollTop;
}

/** Brings what `host` shows up to the drawing in `fresh`. */
export function redraw(host: HTMLElement, fresh: HTMLElement) {
  holdFocus(host, () => updateChildren(host, fresh));
}

/** The same for one element marked as a part. */
export function redrawPart(shown: HTMLElement, next: HTMLElement) {
  holdFocus(shown, () => update(shown, next));
}
