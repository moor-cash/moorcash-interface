/**
 * Keeps the page alive, and its figures current, while the browser translates it.
 *
 * A translator swaps each piece of text for <font> elements holding its translation. React still has the text node it
 * made: removing it, or placing something before it, throws because the node has left the page, and React then takes
 * the whole page down. Writing to it changes nothing on screen, so a figure would stay at its old value.
 *
 * Here each swapped text node is remembered with the <font> that took its place. React's removal then takes the <font>
 * out, and a new value puts the text back, which the translator picks up and translates again.
 */
const standIns = new WeakMap<Node, Element>();
const taken = new WeakSet<Node>();

const isFont = (node: Node | null): node is Element => node?.nodeName === 'FONT';

/** The <font> that replaced `text`: added in the same step, or put right beside it before the text was taken out. */
function standInFor(text: Node, { addedNodes, previousSibling, nextSibling }: MutationRecord) {
  const font = [...addedNodes, previousSibling, nextSibling].find(
    (node): node is Element => isFont(node) && !taken.has(node),
  );
  if (!font) return false;
  taken.add(font);
  standIns.set(text, font);
  return true;
}

/** From the first translated text on, React's two calls that fail on a node that left the page accept it. */
function acceptMovedNodes() {
  // eslint-disable-next-line @typescript-eslint/unbound-method -- each is called with its own node below
  const { removeChild, insertBefore } = Node.prototype;
  Node.prototype.removeChild = function <T extends Node>(this: Node, child: T): T {
    if (child.parentNode === this) return removeChild.call(this, child) as T;
    const font = standIns.get(child);
    if (font?.parentNode === this) removeChild.call(this, font);
    else if (child.parentNode) removeChild.call(child.parentNode, child);
    return child;
  };
  Node.prototype.insertBefore = function <T extends Node>(
    this: Node,
    node: T,
    before: Node | null,
  ) {
    if (!before || before.parentNode === this) return insertBefore.call(this, node, before) as T;
    const font = standIns.get(before);
    return insertBefore.call(this, node, font?.parentNode === this ? font : null) as T;
  };
}

export function surviveTranslation() {
  let translated = false;
  const values = new MutationObserver((records) => {
    for (const { target } of records) {
      const font = standIns.get(target);
      if (font?.parentNode) font.replaceWith(target);
      standIns.delete(target);
    }
  });
  new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.removedNodes) {
        if (node.nodeType !== Node.TEXT_NODE || node.parentNode) continue;
        if (!standInFor(node, record)) continue;
        values.observe(node, { characterData: true });
        if (!translated) acceptMovedNodes();
        translated = true;
      }
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
}
