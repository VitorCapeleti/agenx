// Building and updating the page. `el` builds an element; `patchChildren` turns a list of fresh elements
// into the page's by changing only what differs, so a redraw never restarts an animation, clears a
// hologram's canvas, or drops the focus and the scroll.

/** One listener per event type, which calls the element's current handler: a redraw swaps the handler. */
function listen(node, type, fn) {
  node.__on ??= {}
  if (!(type in node.__on)) node.addEventListener(type, e => node.__on[type]?.call(node, e))
  node.__on[type] = fn
}

/** Builds an element; strings become text, never HTML. `key` names it among its siblings across redraws. */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue
    if (k === 'key') node.__key = v
    else if (k === 'class') node.className = v
    else if (k === 'style') node.style.cssText = v
    else if (k.startsWith('on')) listen(node, k.slice(2), v)
    else if (k in node && typeof v !== 'string') node[k] = v
    else node.setAttribute(k, v === true ? '' : v)
  }
  for (const c of children.flat(Infinity)) if (c !== null && c !== undefined && c !== false) node.append(c instanceof Node ? c : String(c))
  return node
}

const isSame = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName && a.__key === b.__key && a.__atom === b.__atom

function patchAttributes(old, next) {
  // A canvas's size is set by who draws on it, and writing it clears the drawing.
  const isKept = name => old.nodeName === 'CANVAS' && (name === 'width' || name === 'height')
  for (const { name } of [...old.attributes]) if (!next.hasAttribute(name) && !isKept(name)) old.removeAttribute(name)
  for (const { name, value } of next.attributes) if (!isKept(name) && old.getAttribute(name) !== value) old.setAttribute(name, value)
}

/** Makes `old` (on the page) equal to `next`; returns the one that stays. */
export function patch(old, next) {
  if (old === next) return old
  if (!isSame(old, next)) {
    old.replaceWith(next)
    return next
  }
  if (old.nodeType !== Node.ELEMENT_NODE) {
    if (old.data !== next.data) old.data = next.data
    return old
  }
  old.__sig = next.__sig
  // An atom (an agent's mascot) with the same identity is the same drawing.
  if (old.__atom !== undefined) return old
  patchAttributes(old, next)
  for (const type of Object.keys(old.__on ?? {})) if (!next.__on?.[type]) old.__on[type] = null
  for (const [type, fn] of Object.entries(next.__on ?? {})) listen(old, type, fn)
  next.__adopt?.(old)
  patchChildren(old, [...next.childNodes])
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(old.nodeName) && old !== document.activeElement && old.value !== next.value) old.value = next.value
  return old
}

/**
 * Makes `parent`'s children equal to `next`: elements with a `key` are matched by it, the others by
 * position. An element of `next` that is already a child of `parent` stays as it is.
 */
export function patchChildren(parent, next) {
  const nodes = next.map(n => (n instanceof Node ? n : document.createTextNode(String(n))))
  const wanted = new Set(nodes.map(n => n.__key).filter(k => k !== undefined))
  const byKey = new Map()
  for (const c of [...parent.childNodes]) {
    if (c.__key === undefined) continue
    if (wanted.has(c.__key) && !byKey.has(c.__key)) byKey.set(c.__key, c)
    else c.remove()
  }
  let at = parent.firstChild
  for (const n of nodes) {
    const match = n.parentNode === parent ? n : n.__key !== undefined ? byKey.get(n.__key) : at && isSame(at, n) ? at : null
    if (match && match !== at) parent.insertBefore(match, at)
    if (!match) parent.insertBefore(n, at)
    at = (match ? patch(match, n) : n).nextSibling
  }
  while (at) {
    const after = at.nextSibling
    at.remove()
    at = after
  }
}
