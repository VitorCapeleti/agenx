// A small markdown renderer for the brain's notes, Obsidian flavoured: frontmatter, headings, lists with
// tasks, tables, code, callouts (> [!note]), wikilinks ([[note#section|label]]), tags and links.
// It builds DOM nodes and never HTML, so a note's text can never run as markup.

const LINK_SCHEMES = /^(https?:|mailto:)/i

/** The YAML frontmatter's flat keys (lists as arrays) and the text after it. */
export function splitFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  if (!m) return { props: null, body: text }
  const props = {}
  let listKey = null
  for (const line of m[1].split(/\r?\n/)) {
    const item = /^\s*-\s*(.*)$/.exec(line)
    if (item && listKey) {
      if (!Array.isArray(props[listKey])) props[listKey] = []
      props[listKey].push(unquote(item[1]))
      continue
    }
    const kv = /^([\w-]+):\s*(.*?)\s*$/.exec(line)
    if (!kv) continue
    listKey = kv[2] === '' ? kv[1] : null
    props[kv[1]] = /^\[.*\]$/.test(kv[2]) ? kv[2].slice(1, -1).split(',').map(unquote).filter(Boolean) : unquote(kv[2])
  }
  return { props, body: text.slice(m[0].length) }
}

const unquote = s => s.trim().replace(/^(["'])(.*)\1$/, '$2')

function h(tag, cls, ...children) {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  for (const c of children.flat(Infinity)) if (c !== null && c !== undefined && c !== false) node.append(c instanceof Node ? c : String(c))
  return node
}

// ---------------------------------------------------------------- inline

const INLINE = [
  { re: /`([^`\n]+)`/y, make: m => h('code', null, m[1]) },
  { re: /(!?)\[\[([^\]|#\n]+)(?:#([^\]|\n]+))?(?:\|([^\]\n]+))?\]\]/y, make: (m, o) => wikilink(m, o) },
  { re: /\[([^\]\n]+)\]\(([^)\s]+)\)/y, make: (m, o) => extLink(m[2], inline(m[1], o)) },
  { re: /(\*\*|__)(?=\S)([\s\S]*?\S)\1/y, make: (m, o) => h('strong', null, inline(m[2], o)) },
  { re: /~~(?=\S)([\s\S]*?\S)~~/y, make: (m, o) => h('del', null, inline(m[1], o)) },
  { re: /==(?=\S)([\s\S]*?\S)==/y, make: (m, o) => h('mark', null, inline(m[1], o)) },
  { re: /(?<![\w*])(\*|_)(?=\S)([^*_\n]*?\S)\1(?![\w*])/y, make: (m, o) => h('em', null, inline(m[2], o)) },
  { re: /https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/y, make: m => extLink(m[0], m[0]) },
  { re: /(^|(?<=\s))#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/uy, make: (m, o) => tag(m[2], o) },
]

function extLink(href, label) {
  if (!LINK_SCHEMES.test(href)) return h('span', 'md-badlink', label)
  const a = h('a', 'md-ext', label)
  a.href = href
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  return a
}

function wikilink(m, o) {
  const [, bang, target, section, label] = m
  const path = o.resolve?.(target.trim()) ?? null
  const text = label ?? (section ? `${target.trim()} › ${section.trim()}` : target.trim())
  const a = h('a', `md-wiki${path ? '' : ' md-missing'}${bang ? ' md-embed' : ''}`, text)
  a.href = '#'
  a.title = path ? path : `${target.trim()} (ainda não existe)`
  a.addEventListener('click', e => {
    e.preventDefault()
    o.onLink?.(target.trim(), section?.trim() ?? null, path)
  })
  return a
}

function tag(name, o) {
  const t = h('a', 'md-tag', `#${name}`)
  t.href = '#'
  t.addEventListener('click', e => {
    e.preventDefault()
    o.onTag?.(name)
  })
  return t
}

/** Inline markdown → nodes: the earliest match wins, text in between stays text. */
export function inline(text, o = {}) {
  const out = []
  let i = 0
  let plain = ''
  while (i < text.length) {
    let hit = null
    for (const rule of INLINE) {
      rule.re.lastIndex = i
      const m = rule.re.exec(text)
      if (m && m.index === i) {
        hit = { m, rule }
        break
      }
    }
    if (hit) {
      if (plain) out.push(plain)
      plain = ''
      out.push(hit.rule.make(hit.m, o))
      i += hit.m[0].length
      continue
    }
    // An escaped character stays as it is.
    if (text[i] === '\\' && i + 1 < text.length && /[\\`*_{}\[\]()#+\-.!|~=]/.test(text[i + 1])) {
      plain += text[i + 1]
      i += 2
      continue
    }
    plain += text[i]
    i++
  }
  if (plain) out.push(plain)
  return out
}

// ---------------------------------------------------------------- blocks

const RE = {
  fence: /^(\s*)(```+|~~~+)\s*([\w+-]*)\s*$/,
  heading: /^(#{1,6})\s+(.*?)\s*#*\s*$/,
  hr: /^\s*([-*_])(\s*\1){2,}\s*$/,
  quote: /^\s*>\s?(.*)$/,
  list: /^(\s*)([-*+]|\d+[.)])\s+(.*)$/,
  tableSep: /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/,
}

const isBlockStart = line => RE.fence.test(line) || RE.heading.test(line) || RE.hr.test(line) || RE.quote.test(line) || RE.list.test(line) || /^\s*\|/.test(line)

const cells = line =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map(c => c.trim().replace(/\\\|/g, '|'))

/** Heading text → the id Obsidian-style section links aim at. */
export const sectionId = text => `sec-${String(text).trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w]+/g, '-')}`

function list(lines, start, o) {
  // Collects the items at this indentation; deeper lines go to the item above them.
  const first = RE.list.exec(lines[start])
  const indent = first[1].replace(/\t/g, '    ').length
  const isOrdered = /\d/.test(first[2])
  const root = h(isOrdered ? 'ol' : 'ul', 'md-list')
  let i = start
  let item = null
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      if (i + 1 < lines.length && RE.list.test(lines[i + 1]) && RE.list.exec(lines[i + 1])[1].replace(/\t/g, '    ').length >= indent) {
        i++
        continue
      }
      break
    }
    const m = RE.list.exec(line)
    const lineIndent = (m ? m[1] : /^\s*/.exec(line)[0]).replace(/\t/g, '    ').length
    if (m && lineIndent === indent) {
      item = h('li')
      let content = m[3]
      const task = /^\[( |x|X)\]\s+(.*)$/.exec(content)
      if (task) {
        item.className = 'md-task'
        const box = h('input')
        box.type = 'checkbox'
        box.checked = task[1] !== ' '
        box.disabled = true
        item.append(box, ' ')
        content = task[2]
      }
      item.append(...inline(content, o))
      root.append(item)
      i++
      continue
    }
    if (m && lineIndent > indent && item) {
      const sub = list(lines, i, o)
      item.append(sub.node)
      i = sub.next
      continue
    }
    if (!m && lineIndent > indent && item) {
      item.append(' ', ...inline(line.trim(), o))
      i++
      continue
    }
    break
  }
  return { node: root, next: i }
}

/** Markdown → a fragment of nodes. */
export function blocks(text, o = {}) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n')
  const frag = document.createDocumentFragment()
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i++
      continue
    }
    const fence = RE.fence.exec(line)
    if (fence) {
      const close = fence[2][0].repeat(fence[2].length)
      const body = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith(close)) body.push(lines[i++])
      i++
      const code = h('code', fence[3] ? `lang-${fence[3]}` : null, body.join('\n'))
      frag.append(h('pre', 'md-code', code))
      continue
    }
    const head = RE.heading.exec(line)
    if (head) {
      const node = h(`h${head[1].length}`, 'md-h', inline(head[2], o))
      node.id = sectionId(head[2])
      frag.append(node)
      i++
      continue
    }
    if (RE.hr.test(line)) {
      frag.append(h('hr'))
      i++
      continue
    }
    if (/^\s*\|/.test(line) && i + 1 < lines.length && RE.tableSep.test(lines[i + 1])) {
      const head = cells(line)
      const aligns = cells(lines[i + 1]).map(c => (/^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : ''))
      const table = h('table', 'md-table')
      const thead = h('thead', null, h('tr', null, head.map((c, k) => Object.assign(h('th', null, inline(c, o)), { style: aligns[k] ? `text-align:${aligns[k]}` : '' }))))
      const tbody = h('tbody')
      i += 2
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        const row = cells(lines[i])
        tbody.append(h('tr', null, head.map((_, k) => Object.assign(h('td', null, inline(row[k] ?? '', o)), { style: aligns[k] ? `text-align:${aligns[k]}` : '' }))))
        i++
      }
      table.append(thead, tbody)
      frag.append(h('div', 'md-table-wrap', table))
      continue
    }
    if (RE.quote.test(line)) {
      const inner = []
      while (i < lines.length && RE.quote.test(lines[i])) inner.push(RE.quote.exec(lines[i++])[1])
      const callout = /^\[!(\w+)\]([+-]?)\s*(.*)$/.exec(inner[0] ?? '')
      if (callout) {
        const kind = callout[1].toLowerCase()
        const box = h('div', `md-callout md-callout-${kind}`)
        box.append(h('div', 'md-callout-title', callout[3] ? inline(callout[3], o) : kind[0].toUpperCase() + kind.slice(1)))
        const rest = inner.slice(1).join('\n')
        if (rest.trim()) box.append(h('div', 'md-callout-body', blocks(rest, o)))
        frag.append(box)
      } else frag.append(h('blockquote', 'md-quote', blocks(inner.join('\n'), o)))
      continue
    }
    if (RE.list.test(line)) {
      const l = list(lines, i, o)
      frag.append(l.node)
      i = l.next
      continue
    }
    const para = []
    while (i < lines.length && lines[i].trim() && !(para.length && isBlockStart(lines[i]))) para.push(lines[i++].trim())
    const p = h('p')
    para.forEach((t, k) => {
      if (k) p.append(h('br'))
      p.append(...inline(t, o))
    })
    frag.append(p)
  }
  return frag
}
