/**
 * dom-text.ts — the single audited sink for untrusted text.
 *
 * Every word, title or message that came from the model, the server or
 * storage is written with `setText` (textContent) or as a form `value`.
 * No HTML-parsing sink (innerHTML, outerHTML, insertAdjacentHTML,
 * document.write) is used on these paths.
 *
 * Refs: SNAP-7.1, SNAP-7.2; design section 5.
 */

/** Write `text` as plain text. Never parses HTML. */
export function setText(node: Node, text: string): void {
  node.textContent = text;
}

/** Create an element with an optional class and plain-text content. */
export function textEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text = '',
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className !== '') el.className = className;
  if (text !== '') setText(el, text);
  return el;
}
