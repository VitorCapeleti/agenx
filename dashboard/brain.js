// The Cérebro tab: the agenX's vault, Obsidian style. A tree on the left, the note in the middle (read,
// or edit the markdown), links, backlinks and tags on the right, a search, a graph, and a red hologram
// while no note is open. The agenX writes here during its flows; the tab follows along.
import { drawBrainHolo } from './brain-holo.js'
import { blocks, sectionId, splitFrontmatter } from './markdown.js'

const $ = id => document.getElementById(id)
const STORE = 'agenx.brain.open'
const POLL_MS = 4000
const TIPO_COLOR = { hub: '#9b6bff', bug: '#f2b84b', decisao: '#8f9bff', conceito: '#5fd0c5', insight: '#d58cff', agente: '#e8dccb', regras: '#8b94a7' }

const B = {
  isMounted: false,
  isVisible: false,
  tree: [],
  templates: [],
  hubs: {},
  notes: [],
  note: null,
  isEditing: false,
  /** `note` | `graph` | `empty` */
  pane: 'empty',
  folder: '',
  open: new Set(),
  results: null,
  form: null,
  toast: () => {},
  graph: null,
  raf: 0,
  pollTimer: 0,
  pendingSection: null,
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue
    if (k === 'class') node.className = v
    else if (k === 'style') node.style.cssText = v
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v)
    else if (k in node && typeof v !== 'string') node[k] = v
    else node.setAttribute(k, v === true ? '' : v)
  }
  for (const c of children.flat(Infinity)) if (c !== null && c !== undefined && c !== false) node.append(c instanceof Node ? c : String(c))
  return node
}

const fold = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const baseName = p => p.split('/').pop().replace(/\.md$/i, '')
const parentOf = p => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
export const hrefFor = path => `#/cerebro/${String(path).split('/').map(encodeURIComponent).join('/')}`

async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined)
  let data = {}
  try {
    data = await r.json()
  } catch {}
  if (!r.ok) throw Object.assign(new Error(data.error ?? `erro ${r.status}`), { status: r.status, data })
  return data
}

// ---------------------------------------------------------------- links

/** The same rule as the server: a path, else a name, preferring the note's own repo folder, then the root. */
function resolve(target, from) {
  const t = fold(target.replace(/\.md$/i, ''))
  const byPath = t.includes('/') ? B.notes.find(p => fold(p.replace(/\.md$/i, '')) === t) : null
  if (byPath) return byPath
  const named = B.notes.filter(p => fold(baseName(p)) === t)
  if (named.length <= 1) return named[0] ?? null
  const top = from?.includes('/') ? from.slice(0, from.indexOf('/')) : ''
  return named.find(p => top && p.startsWith(`${top}/`)) ?? named.find(p => !p.includes('/') || /^(Conceitos|Insights|Templates)\//.test(p)) ?? named[0]
}

// ---------------------------------------------------------------- data

async function loadTree() {
  const data = await api('/api/brain/tree')
  B.tree = data.tree
  B.templates = data.templates
  B.hubs = data.hubs ?? {}
  const notes = []
  const walk = nodes => nodes.forEach(n => (n.kind === 'folder' ? walk(n.children) : notes.push(n)))
  walk(B.tree)
  B.notes = notes.map(n => n.path)
  B.mtimes = Object.fromEntries(notes.map(n => [n.path, n.mtime]))
  renderTree()
}

async function openNote(path, section = null) {
  try {
    const note = await api(`/api/brain/note?path=${encodeURIComponent(path)}`)
    B.note = note
    B.isEditing = false
    B.pane = 'note'
    B.folder = parentOf(path)
    for (let p = B.folder; p; p = parentOf(p)) B.open.add(p)
    saveOpen()
    renderTree()
    renderNote(section)
  } catch (err) {
    B.note = null
    B.pane = 'empty'
    renderPane()
    B.toast(err.status === 404 ? `A nota ${baseName(path)} não existe mais` : err.message, true)
  }
}

/** Follows a wikilink: an existing note opens; a missing one is offered for creation. */
function follow(target, section, path) {
  if (path) {
    if (path === B.note?.path && section) return scrollTo(section)
    location.hash = hrefFor(path)
    B.pendingSection = section
    return
  }
  showForm('note', { name: target, folder: B.folder })
}

function scrollTo(section) {
  const node = $(sectionId(section))
  if (node) node.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

// ---------------------------------------------------------------- tree

function saveOpen() {
  try {
    localStorage.setItem(STORE, JSON.stringify([...B.open]))
  } catch {}
}

function loadOpen() {
  try {
    B.open = new Set(JSON.parse(localStorage.getItem(STORE) ?? '[]'))
  } catch {
    B.open = new Set()
  }
}

function renderTree() {
  const box = $('brain-tree')
  if (B.results) {
    box.replaceChildren(
      el('div', { class: 'brain-results-head' }, el('span', {}, `${B.results.hits.length} nota(s) para “${B.results.q}”`), el('button', { class: 'btn btn-ghost btn-xs', type: 'button', onclick: clearSearch }, 'limpar')),
      ...B.results.hits.map(hit =>
        el(
          'a',
          { class: `brain-hit${hit.path === B.note?.path ? ' on' : ''}`, href: hrefFor(hit.path) },
          el('span', { class: 'brain-hit-name' }, dot(hit.tipo), hit.name),
          el('span', { class: 'brain-hit-path' }, parentOf(hit.path) || 'raiz'),
          ...hit.lines.map(l => el('span', { class: 'brain-hit-line' }, l)),
        ),
      ),
    )
    return
  }
  const draw = (nodes, depth) =>
    nodes.map(n => {
      if (n.kind === 'folder') {
        const isOpen = B.open.has(n.path)
        const row = el(
          'button',
          {
            type: 'button',
            class: `brain-row brain-folder${B.folder === n.path && B.pane !== 'note' ? ' on' : ''}`,
            style: `padding-left:${8 + depth * 14}px`,
            'aria-expanded': String(isOpen),
            onclick: () => {
              isOpen ? B.open.delete(n.path) : B.open.add(n.path)
              B.folder = n.path
              saveOpen()
              renderTree()
            },
          },
          el('span', { class: 'brain-caret' }, isOpen ? '▾' : '▸'),
          n.name,
        )
        return [row, isOpen ? draw(n.children, depth + 1) : []]
      }
      return el('a', { class: `brain-row brain-file${B.note?.path === n.path ? ' on' : ''}`, href: hrefFor(n.path), style: `padding-left:${22 + depth * 14}px`, title: n.path }, n.name)
    })
  box.replaceChildren(...draw(B.tree, 0).flat(Infinity))
}

const dot = tipo => el('i', { class: 'brain-dot', style: `background:${TIPO_COLOR[tipo] ?? 'var(--muted)'}` })

// ---------------------------------------------------------------- search

let searchTimer = 0
async function runSearch(q) {
  if (!q.trim()) return clearSearch()
  try {
    const { hits } = await api(`/api/brain/search?q=${encodeURIComponent(q)}`)
    B.results = { q, hits }
  } catch (err) {
    B.toast(err.message, true)
  }
  renderTree()
}

function clearSearch() {
  B.results = null
  $('brain-q').value = ''
  renderTree()
}

// ---------------------------------------------------------------- the note

function renderPane() {
  const showEmpty = B.pane === 'empty'
  $('brain-empty').hidden = !showEmpty
  $('brain-note').hidden = B.pane !== 'note'
  $('brain-graph').hidden = B.pane !== 'graph'
  $('brain-links').hidden = B.pane !== 'note'
  $('brain-graph-btn').classList.toggle('on', B.pane === 'graph')
  if (showEmpty) {
    const repo = B.folder && !B.folder.includes('/') ? B.folder : ''
    $('brain-empty-caption').textContent = repo ? `Pasta ${repo}: escolha uma nota à esquerda.` : 'Escolha uma nota à esquerda, busque, ou abra o grafo.'
  }
  loop()
}

function renderNote(section) {
  const note = B.note
  renderPane()
  const crumbs = note.path.split('/')
  $('brain-crumbs').replaceChildren(
    ...crumbs.slice(0, -1).flatMap((c, i) => [el('span', {}, c), el('span', { class: 'sep' }, '/')]),
    el('strong', {}, baseName(note.path)),
  )
  $('brain-edit').hidden = B.isEditing
  $('brain-rename').hidden = B.isEditing
  $('brain-trash').hidden = B.isEditing
  $('brain-trash').textContent = 'Lixeira'
  $('brain-trash').dataset.armed = ''
  $('brain-save').hidden = !B.isEditing
  $('brain-cancel').hidden = !B.isEditing
  $('brain-conflict').hidden = true
  const view = $('brain-view')
  const editor = $('brain-editor')
  view.hidden = B.isEditing
  editor.hidden = !B.isEditing
  if (B.isEditing) {
    editor.value = note.text
    editor.focus()
  } else {
    const { props, body } = splitFrontmatter(note.text)
    const opts = { resolve: t => resolve(t, note.path), onLink: follow, onTag: t => searchFor(`#${t}`) }
    const parts = []
    if (props && Object.keys(props).length) parts.push(propsTable(props))
    parts.push(blocks(body, opts))
    view.replaceChildren(...parts)
    view.scrollTop = 0
  }
  renderLinks()
  const target = section ?? B.pendingSection
  B.pendingSection = null
  if (target) requestAnimationFrame(() => scrollTo(target))
}

function propsTable(props) {
  return el(
    'dl',
    { class: 'brain-props' },
    Object.entries(props).flatMap(([k, v]) => [
      el('dt', {}, k),
      el(
        'dd',
        {},
        Array.isArray(v)
          ? v.length
            ? v.map(x => (k === 'tags' ? el('a', { class: 'md-tag', href: '#', onclick: e => (e.preventDefault(), searchFor(`#${x}`)) }, `#${x}`) : /^https?:\/\//.test(x) ? el('a', { class: 'md-ext', href: x, target: '_blank', rel: 'noopener noreferrer' }, x) : el('span', { class: 'chip' }, x)))
            : el('span', { class: 'muted' }, '—')
          : String(v || '—'),
      ),
    ]),
  )
}

function renderLinks() {
  const note = B.note
  const item = path =>
    el('li', {}, path ? el('a', { href: hrefFor(path), title: path }, dot(''), baseName(path), el('span', { class: 'brain-link-path' }, parentOf(path) || 'raiz')) : null)
  const back = note.backlinks
  const out = [...new Set(note.links.map(l => l.path).filter(Boolean))]
  const missing = [...new Set(note.links.filter(l => !l.path).map(l => l.target))]
  const tags = new Set([...(Array.isArray(note.frontmatter?.tags) ? note.frontmatter.tags : []), ...[...note.text.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu)].map(m => m[1])])
  $('brain-backlinks').replaceChildren(...(back.length ? back.map(item) : [el('li', { class: 'muted' }, 'Nenhuma nota aponta para esta.')]))
  $('brain-outlinks').replaceChildren(
    ...(out.length || missing.length
      ? [...out.map(item), ...missing.map(t => el('li', {}, el('a', { href: '#', class: 'md-missing', onclick: e => (e.preventDefault(), showForm('note', { name: t, folder: B.folder })) }, t, el('span', { class: 'brain-link-path' }, 'criar'))))]
      : [el('li', { class: 'muted' }, 'Sem links.')]),
  )
  $('brain-tags').replaceChildren(...(tags.size ? [...tags].map(t => el('a', { class: 'md-tag', href: '#', onclick: e => (e.preventDefault(), searchFor(`#${t}`)) }, `#${t}`)) : [el('span', { class: 'muted' }, 'Sem tags.')]))
}

function searchFor(q) {
  $('brain-q').value = q
  runSearch(q)
}

async function save() {
  const text = $('brain-editor').value
  try {
    const r = await api('/api/brain/note', { path: B.note.path, text, mtime: B.note.mtime })
    B.isEditing = false
    B.toast('Nota salva')
    await loadTree()
    await openNote(r.path)
  } catch (err) {
    if (err.status === 409) {
      $('brain-conflict').hidden = false
      return
    }
    B.toast(err.message, true)
  }
}

/** The note changed on disk while being edited: keep the person's text or take the new version. */
async function reloadFromDisk() {
  const keep = $('brain-editor').value
  await openNote(B.note.path)
  B.isEditing = true
  renderNote()
  $('brain-editor').value = keep
  $('brain-conflict').hidden = true
  B.toast('A versão nova foi carregada; o seu texto continua no editor. Salve de novo para gravar por cima.')
}

async function trash() {
  const button = $('brain-trash')
  if (!button.dataset.armed) {
    button.dataset.armed = '1'
    button.textContent = 'Confirmar: mandar para a lixeira'
    setTimeout(() => {
      if (button.dataset.armed) {
        button.dataset.armed = ''
        button.textContent = 'Lixeira'
      }
    }, 8000)
    return
  }
  try {
    const r = await api('/api/brain/trash', { path: B.note.path })
    B.toast(`Na lixeira do cofre: ${r.trashed}`)
    const folder = parentOf(B.note.path)
    B.note = null
    B.pane = 'empty'
    B.folder = folder
    location.hash = '#/cerebro'
    await loadTree()
    renderPane()
  } catch (err) {
    B.toast(err.message, true)
  }
}

// ---------------------------------------------------------------- forms: new note, new folder, rename

function folders() {
  const out = ['']
  const walk = nodes => nodes.forEach(n => n.kind === 'folder' && (out.push(n.path), walk(n.children)))
  walk(B.tree)
  return out.filter(p => !p.startsWith('Templates'))
}

function showForm(kind, preset = {}) {
  B.form = kind
  const box = $('brain-form')
  box.hidden = false
  const name = el('input', { id: 'brain-form-name', placeholder: kind === 'folder' ? 'Nome da pasta' : 'Nome da nota', value: preset.name ?? '', required: true })
  const where = el('select', { id: 'brain-form-folder', 'aria-label': 'Pasta' }, folders().map(f => el('option', { value: f, selected: f === (preset.folder ?? B.folder) }, f || '(raiz)')))
  const template = el('select', { id: 'brain-form-template', 'aria-label': 'Template' }, el('option', { value: '' }, 'sem template'), B.templates.map(t => el('option', { value: t.name }, t.name)))
  const title = { note: 'Nova nota', folder: 'Nova pasta', rename: 'Renomear ou mover' }[kind]
  if (kind === 'rename') name.value = B.note ? B.note.path.replace(/\.md$/i, '') : ''
  const parts = [
    el('strong', {}, title),
    name,
    kind === 'rename' ? el('span', { class: 'muted small' }, 'Caminho completo. Os links [[…]] para a nota acompanham.') : where,
    kind === 'note' ? template : null,
    el('div', { class: 'row-end' }, el('button', { class: 'btn btn-ghost btn-xs', type: 'button', onclick: hideForm }, 'Cancelar'), el('button', { class: 'btn btn-primary btn-xs', type: 'submit' }, kind === 'rename' ? 'Renomear' : 'Criar')),
  ]
  // replaceChildren writes a null as the text "null".
  box.replaceChildren(...parts.filter(Boolean))
  name.focus()
  name.select()
}

function hideForm() {
  B.form = null
  $('brain-form').hidden = true
}

async function submitForm(e) {
  e.preventDefault()
  const name = $('brain-form-name').value.trim().replace(/\.md$/i, '')
  if (!name) return
  try {
    if (B.form === 'rename') {
      const r = await api('/api/brain/rename', { from: B.note.path, to: `${name}.md` })
      hideForm()
      await loadTree()
      B.toast(r.relinked ? `Renomeada; links atualizados em ${r.relinked} nota(s)` : 'Renomeada')
      location.hash = hrefFor(r.path)
      return
    }
    const folder = $('brain-form-folder').value
    const path = folder ? `${folder}/${name}` : name
    if (B.form === 'folder') {
      await api('/api/brain/create', { kind: 'folder', path })
      B.open.add(path)
      for (let p = parentOf(path); p; p = parentOf(p)) B.open.add(p)
      saveOpen()
      hideForm()
      await loadTree()
      return
    }
    const r = await api('/api/brain/create', { kind: 'note', path: `${path}.md`, template: $('brain-form-template').value || null })
    hideForm()
    await loadTree()
    location.hash = hrefFor(r.path)
    B.startEditing = true
  } catch (err) {
    B.toast(err.message, true)
  }
}

// ---------------------------------------------------------------- graph

function buildGraph(data) {
  const w = $('brain-graph-canvas').clientWidth || 800
  const hgt = $('brain-graph-canvas').clientHeight || 600
  const nodes = data.nodes.map((n, i) => {
    const a = (i / Math.max(1, data.nodes.length)) * Math.PI * 2
    return { ...n, x: w / 2 + Math.cos(a) * w * 0.3 + (Math.random() - 0.5) * 20, y: hgt / 2 + Math.sin(a) * hgt * 0.3 + (Math.random() - 0.5) * 20, vx: 0, vy: 0, deg: 0 }
  })
  const byId = new Map(nodes.map(n => [n.id, n]))
  const edges = data.edges.map(e => ({ a: byId.get(e.from), b: byId.get(e.to) })).filter(e => e.a && e.b)
  for (const e of edges) {
    e.a.deg++
    e.b.deg++
  }
  B.graph = { nodes, edges, heat: 1, hover: null, w, h: hgt }
}

function stepGraph() {
  const g = B.graph
  if (!g || g.heat < 0.002) return
  const { nodes, edges } = g
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i]
      const b = nodes[j]
      let dx = a.x - b.x
      let dy = a.y - b.y
      let d2 = dx * dx + dy * dy
      if (d2 < 1) {
        dx = Math.random()
        dy = Math.random()
        d2 = 1
      }
      const f = 5200 / d2
      const d = Math.sqrt(d2)
      a.vx += (dx / d) * f
      a.vy += (dy / d) * f
      b.vx -= (dx / d) * f
      b.vy -= (dy / d) * f
    }
  }
  for (const { a, b } of edges) {
    const dx = b.x - a.x
    const dy = b.y - a.y
    const d = Math.sqrt(dx * dx + dy * dy) || 1
    const f = (d - 120) * 0.025
    a.vx += (dx / d) * f
    a.vy += (dy / d) * f
    b.vx -= (dx / d) * f
    b.vy -= (dy / d) * f
  }
  for (const n of nodes) {
    n.vx += (g.w / 2 - n.x) * 0.002
    n.vy += (g.h / 2 - n.y) * 0.002
    n.x += n.vx * g.heat
    n.y += n.vy * g.heat
    n.vx *= 0.6
    n.vy *= 0.6
    n.x = Math.max(12, Math.min(g.w - 12, n.x))
    n.y = Math.max(12, Math.min(g.h - 12, n.y))
  }
  g.heat *= 0.985
}

function drawGraph() {
  const g = B.graph
  const canvas = $('brain-graph-canvas')
  if (!g || !canvas) return
  const ratio = Math.min(2, window.devicePixelRatio || 1)
  const w = canvas.clientWidth
  const hgt = canvas.clientHeight
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(hgt * ratio)) {
    canvas.width = Math.round(w * ratio)
    canvas.height = Math.round(hgt * ratio)
    g.w = w
    g.h = hgt
  }
  const ctx = canvas.getContext('2d')
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.clearRect(0, 0, w, hgt)
  const css = getComputedStyle(document.documentElement)
  const near = g.hover ? new Set([g.hover.id, ...g.edges.filter(e => e.a === g.hover || e.b === g.hover).flatMap(e => [e.a.id, e.b.id])]) : null
  ctx.lineWidth = 1
  for (const { a, b } of g.edges) {
    ctx.strokeStyle = near && (near.has(a.id) && near.has(b.id)) ? 'rgba(225,38,59,0.8)' : 'rgba(139,148,167,0.28)'
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
  }
  ctx.font = `11px ${css.getPropertyValue('--mono') || 'monospace'}`
  ctx.textAlign = 'center'
  for (const n of g.nodes) {
    const r = 3.5 + Math.min(8, Math.sqrt(n.deg) * 1.8)
    const isDim = near && !near.has(n.id)
    ctx.globalAlpha = isDim ? 0.25 : 1
    ctx.fillStyle = TIPO_COLOR[n.tipo] ?? '#8b94a7'
    ctx.beginPath()
    ctx.arc(n.x, n.y, r, 0, Math.PI * 2)
    ctx.fill()
    // A big vault labels only its hubs; the rest shows under the mouse, with its neighbours.
    const isLabelled = g.hover === n || (near && near.has(n.id)) || (!near && (g.nodes.length < 30 || n.tipo === 'hub'))
    if (!isDim && isLabelled) {
      ctx.fillStyle = css.getPropertyValue('--text') || '#e6e9ef'
      ctx.fillText(n.name.length > 34 ? `${n.name.slice(0, 32)}…` : n.name, n.x, n.y - r - 4)
    }
  }
  ctx.globalAlpha = 1
}

/** The graph button: opens the graph (its own address, #/cerebro?grafo), or goes back to the note. */
function toggleGraph() {
  if (B.pane === 'graph') location.hash = B.note ? hrefFor(B.note.path) : '#/cerebro'
  else location.hash = '#/cerebro?grafo'
}

async function showGraph() {
  B.pane = 'graph'
  renderPane()
  const scope = $('brain-graph-scope')
  const tops = B.tree.filter(n => n.kind === 'folder' && !['Conceitos', 'Insights', 'Templates'].includes(n.name)).map(n => n.name)
  const current = scope.value
  scope.replaceChildren(el('option', { value: 'all' }, 'cofre inteiro'), ...tops.map(t => el('option', { value: t }, `${t} (+ raiz)`)))
  scope.value = tops.includes(current) ? current : B.folder && tops.includes(B.folder.split('/')[0]) ? B.folder.split('/')[0] : 'all'
  await loadGraph()
}

async function loadGraph() {
  try {
    buildGraph(await api(`/api/brain/graph?scope=${encodeURIComponent($('brain-graph-scope').value)}`))
    $('brain-graph-caption').textContent = `${B.graph.nodes.length} notas · ${B.graph.edges.length} ligações`
  } catch (err) {
    B.toast(err.message, true)
  }
}

function graphAt(e) {
  const g = B.graph
  if (!g) return null
  const rect = $('brain-graph-canvas').getBoundingClientRect()
  const x = e.clientX - rect.left
  const y = e.clientY - rect.top
  let best = null
  let bestD = 14 * 14
  for (const n of g.nodes) {
    const d = (n.x - x) ** 2 + (n.y - y) ** 2
    if (d < bestD) {
      best = n
      bestD = d
    }
  }
  return best
}

// ---------------------------------------------------------------- animation and polling

function loop() {
  cancelAnimationFrame(B.raf)
  if (!B.isVisible) return
  const tick = t => {
    if (!B.isVisible) return
    if (B.pane === 'empty') drawBrainHolo($('brain-holo'), t)
    if (B.pane === 'graph') {
      stepGraph()
      drawGraph()
    }
    if (B.pane !== 'note') B.raf = requestAnimationFrame(tick)
  }
  B.raf = requestAnimationFrame(tick)
}

/** The agenX writes during its flows: refresh the tree, and the open note when it is only being read. */
async function poll() {
  if (!B.isVisible) return
  const before = B.note ? B.mtimes?.[B.note.path] : null
  try {
    await loadTree()
  } catch {
    return
  }
  if (B.note && !B.isEditing && B.mtimes?.[B.note.path] && before && Math.abs(B.mtimes[B.note.path] - B.note.mtime) > 1) {
    const top = $('brain-view').scrollTop
    await openNote(B.note.path)
    $('brain-view').scrollTop = top
    B.toast('Esta nota acabou de ser atualizada')
  }
}

// ---------------------------------------------------------------- public

export function mountBrain({ toast }) {
  if (B.isMounted) return
  B.isMounted = true
  B.toast = toast
  loadOpen()
  $('brain-q').addEventListener('input', e => {
    clearTimeout(searchTimer)
    searchTimer = setTimeout(() => runSearch(e.target.value), 250)
  })
  $('brain-q').addEventListener('keydown', e => e.key === 'Escape' && clearSearch())
  $('brain-new-note').addEventListener('click', () => showForm('note'))
  $('brain-new-folder').addEventListener('click', () => showForm('folder'))
  $('brain-graph-btn').addEventListener('click', toggleGraph)
  $('brain-graph-scope').addEventListener('change', loadGraph)
  $('brain-form').addEventListener('submit', submitForm)
  $('brain-form').addEventListener('keydown', e => e.key === 'Escape' && hideForm())
  $('brain-edit').addEventListener('click', () => {
    B.isEditing = true
    renderNote()
  })
  // Leaving the editor shows the note as it is on disk now (the agenX may have written meanwhile).
  $('brain-cancel').addEventListener('click', () => openNote(B.note.path))
  $('brain-save').addEventListener('click', save)
  $('brain-reload').addEventListener('click', reloadFromDisk)
  $('brain-rename').addEventListener('click', () => showForm('rename'))
  $('brain-trash').addEventListener('click', trash)
  $('brain-editor').addEventListener('keydown', e => {
    if (e.key === 's' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      save()
    }
    if (e.key === 'Escape') {
      B.isEditing = false
      renderNote()
    }
  })
  const canvas = $('brain-graph-canvas')
  canvas.addEventListener('mousemove', e => {
    if (!B.graph) return
    const n = graphAt(e)
    if (n !== B.graph.hover) {
      B.graph.hover = n
      canvas.style.cursor = n ? 'pointer' : 'default'
      canvas.title = n ? n.id : ''
      if (B.graph.heat < 0.002) drawGraph()
    }
  })
  canvas.addEventListener('click', e => {
    const n = graphAt(e)
    if (n) location.hash = hrefFor(n.id)
  })
}

/** Shows the tab at `target`: a note's path, a folder (opens its hub when it is a repo's), or nothing. */
export async function showBrain(target, isGraph = false) {
  B.isVisible = true
  clearInterval(B.pollTimer)
  B.pollTimer = setInterval(poll, POLL_MS)
  if (!B.notes.length) {
    try {
      await loadTree()
    } catch (err) {
      B.toast(`Sem conexão com o cérebro: ${err.message}`, true)
    }
  }
  if (isGraph) {
    renderTree()
    return showGraph()
  }
  const path = target ?? ''
  if (/\.md$/i.test(path)) {
    await openNote(path)
    if (B.startEditing) {
      B.startEditing = false
      B.isEditing = true
      renderNote()
    }
    return
  }
  if (path) {
    B.folder = path
    for (let p = path; p; p = parentOf(p)) B.open.add(p)
    saveOpen()
    const hub = !path.includes('/') ? B.hubs[path] : null
    if (hub) return openNote(hub)
  }
  B.pane = B.note && !path ? 'note' : 'empty'
  if (B.pane === 'empty') B.note = null
  renderTree()
  if (B.pane === 'note') renderNote()
  else renderPane()
}

export function hideBrain() {
  B.isVisible = false
  clearInterval(B.pollTimer)
  cancelAnimationFrame(B.raf)
}
