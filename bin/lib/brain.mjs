// The brain: a vault of markdown notes (Obsidian-compatible) the agenX reads and writes, one folder per
// repo plus notes that serve every repo at the root. Shared by the CLI and the dashboard.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { AGENT_NOTE, brainFolder } from '../../core/run-core.ts'
import { HOME, frontmatter } from './store.mjs'

export const BRAIN_DIR = join(HOME, 'cerebro')
const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const SEED = join(ROOT, 'skills', 'agenx', 'references', 'cerebro')
export const TRASH = '.trash'
const MAX_NOTE = 1_000_000
const INDEX = 'Cérebro'
/** What a note's name may not carry (Obsidian's own rule, plus control characters). */
const BAD_NAME = /[\\/:*?"<>|#^[\]\u0000-\u001f]/

export const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const fold = s =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()

const toSlash = p => p.split(sep).join('/')

// ---------------------------------------------------------------- paths

/**
 * A path inside the brain from a path relative to it, or an error. Refuses `..`, absolute paths, hidden
 * segments (`.obsidian`, `.trash`) and anything that resolves outside the vault through a link.
 */
export function inBrain(rel, { mustExist = false, isNote = true } = {}) {
  const text = String(rel ?? '').replace(/\\/g, '/').replace(/^\/+/, '').trim()
  if (!text) return { error: 'caminho vazio' }
  const parts = text.split('/')
  if (parts.some(p => !p || p === '.' || p === '..' || p.startsWith('.'))) return { error: 'caminho inválido' }
  if (parts.some(p => /[\u0000-\u001f<>:"|?*]/.test(p))) return { error: 'caminho com caracteres inválidos' }
  if (isNote && !/\.md$/i.test(text)) return { error: 'só notas .md' }
  const abs = resolve(BRAIN_DIR, ...parts)
  const root = resolve(BRAIN_DIR)
  if (abs !== root && !abs.startsWith(root + sep)) return { error: 'fora do cérebro' }
  // A link inside the vault may point anywhere: check where the nearest existing part really is.
  let probe = abs
  while (!existsSync(probe) && probe !== root) probe = dirname(probe)
  try {
    const real = realpathSync(probe)
    const realRoot = realpathSync(root)
    // A repo folder may be reached through a junction from the repo (repo/cerebro → here); that is inside.
    if (real !== realRoot && !real.startsWith(realRoot + sep)) return { error: 'fora do cérebro' }
  } catch {}
  if (mustExist && !existsSync(abs)) return { error: 'não encontrado' }
  return { abs, rel: parts.join('/') }
}

const noteName = rel => basename(rel).replace(/\.md$/i, '')

// ---------------------------------------------------------------- the vault

function fill(text, vars) {
  return text.replace(/\{\{(\w+)\}\}/g, (all, k) => (k in vars ? vars[k] : all))
}

/** Creates the vault's root (rules, index, templates, root folders) where it is missing; never overwrites. */
export function ensureBrain() {
  mkdirSync(BRAIN_DIR, { recursive: true })
  for (const dir of ['Conceitos', 'Insights', 'Templates', 'Agentes']) mkdirSync(join(BRAIN_DIR, dir), { recursive: true })
  const vars = { date: today() }
  for (const name of ['Regras do cérebro.md', `${INDEX}.md`]) {
    const to = join(BRAIN_DIR, name)
    if (!existsSync(to) && existsSync(join(SEED, name))) writeFileSync(to, fill(readFileSync(join(SEED, name), 'utf8'), vars), { flag: 'wx' })
  }
  const seedTemplates = join(SEED, 'Templates')
  if (existsSync(seedTemplates)) {
    for (const f of readdirSync(seedTemplates)) {
      const to = join(BRAIN_DIR, 'Templates', f)
      if (!existsSync(to)) copyFileSync(join(seedTemplates, f), to)
    }
  }
  // Obsidian opens the folder as a vault, with the templates where the plugin looks.
  const obsidian = join(BRAIN_DIR, '.obsidian')
  if (!existsSync(obsidian)) {
    mkdirSync(obsidian, { recursive: true })
    writeFileSync(join(obsidian, 'templates.json'), JSON.stringify({ folder: 'Templates', dateFormat: 'YYYY-MM-DD', timeFormat: 'HH:mm' }, null, 2))
  }
  return BRAIN_DIR
}

/** The repo's hub: the note in `<folder>/Projetos/` whose frontmatter is the main hub, else the first hub there. */
export function repoHub(folder) {
  const dir = join(BRAIN_DIR, folder, 'Projetos')
  if (!existsSync(dir)) return null
  const hubs = readdirSync(dir)
    .filter(f => f.endsWith('.md'))
    .map(f => ({ f, fm: safeFrontmatter(join(dir, f)) }))
    .filter(h => h.fm.tipo === 'hub')
  const main = hubs.find(h => h.fm.principal === 'true' || h.fm.principal === true) ?? hubs.find(h => !/Hub acima/.test(read(join(dir, h.f)))) ?? hubs[0]
  return main ? `${folder}/Projetos/${main.f}` : null
}

function safeFrontmatter(file) {
  try {
    return frontmatter(readFileSync(file, 'utf8'))
  } catch {
    return {}
  }
}

const read = file => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

/**
 * The repo's folder, created with its hub where missing, and linked from the index. `repo` is
 * `owner/repo` or a bare name (a folder outside git has no repo and gets nothing).
 */
export function ensureRepo(repo) {
  ensureBrain()
  const folder = brainFolder(repo)
  for (const dir of ['Projetos', 'Bug', 'Conceitos', 'Decisões']) mkdirSync(join(BRAIN_DIR, folder, dir), { recursive: true })
  let hub = repoHub(folder)
  if (!hub) {
    const title = folder
    const template = read(join(BRAIN_DIR, 'Templates', 'Template Hub.md')) || read(join(SEED, 'Templates', 'Template Hub.md'))
    const text = fill(template, { title, date: today(), repo, hub: INDEX }).replace('Hub acima:', 'Índice:')
    hub = `${folder}/Projetos/${title}.md`
    writeFileSync(join(BRAIN_DIR, hub), text, { flag: 'wx' })
  }
  linkFromIndex(noteName(hub))
  if (existsSync(join(BRAIN_DIR, folder, AGENT_NOTE))) linkAgent(folder, hub)
  return { folder, hub }
}

/** The hub points at the repo's reviewer agent (by path: every repo has one with the same name). */
function linkAgent(folder, hub) {
  const file = join(BRAIN_DIR, hub)
  const text = read(file)
  const link = `[[${folder}/${AGENT_NOTE.replace(/\.md$/, '')}]]`
  if (!text || text.includes(link)) return
  const line = `Agente revisor de PRs: ${link}\n`
  const at = /^# .*\n/m.exec(text)
  writeFileSync(file, at ? `${text.slice(0, at.index + at[0].length)}\n${line}${text.slice(at.index + at[0].length)}` : `${text.trimEnd()}\n\n${line}`)
}

/** Every repo folder with a reviewer agent gets its hub (agents moved in from before the brain). */
export function ensureAgentRepos() {
  for (const folder of agentFolders()) {
    const fm = safeFrontmatter(join(BRAIN_DIR, folder, AGENT_NOTE))
    ensureRepo(typeof fm.repo === 'string' && fm.repo ? fm.repo : folder)
  }
}

/** Adds `- [[name]]` at the end of the "Repositórios" list in the index, once, kept in order. */
function linkFromIndex(name) {
  linkInSection(`${INDEX}.md`, 'Repositórios', `[[${name}]]`)
}

/** Adds `- <link>` to a section's list in a note (the section is created at the end if missing), once, kept in order. */
export function linkInSection(rel, heading, link) {
  const file = join(BRAIN_DIR, ...rel.split('/'))
  const text = read(file)
  const target = link.replace(/\|.*\]\]$/, ']]')
  if (!text || text.includes(link) || text.includes(target)) return
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const head = lines.findIndex(l => new RegExp(`^## ${heading}\\s*$`).test(l))
  if (head < 0) return writeFileSync(file, `${text.trimEnd()}\n\n## ${heading}\n\n- ${link}\n`)
  let end = lines.findIndex((l, i) => i > head && /^## /.test(l))
  if (end < 0) end = lines.length
  const items = lines.slice(head + 1, end).filter(l => l.trim())
  items.push(`- ${link}`)
  items.sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }))
  const rest = lines.slice(end)
  writeFileSync(file, [...lines.slice(0, head + 1), '', ...items, '', ...rest].join('\n').replace(/\n{3,}/g, '\n\n'))
}

/** Rewrites links written by path (`[[folder/Old note]]`, with or without `#…`/`|…`) to a new path, in the whole vault. */
export function relinkPath(oldPath, newPath) {
  const esc = oldPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(!?\\[\\[)${esc}(?=[\\]|#])`, 'gi')
  let count = 0
  for (const p of allNotes()) {
    const file = join(BRAIN_DIR, p)
    const text = read(file)
    if (!re.test(text)) continue
    re.lastIndex = 0
    writeFileSync(file, text.replace(re, `$1${newPath}`))
    count++
  }
  return count
}

// ---------------------------------------------------------------- listing

/** Every folder and note, folders first; hidden entries (`.obsidian`, `.trash`) are left out. */
export function tree(dir = BRAIN_DIR, rel = '') {
  if (!existsSync(dir)) return []
  const out = []
  for (const name of readdirSync(dir).sort((a, b) => a.localeCompare(b, 'pt-BR'))) {
    if (name.startsWith('.')) continue
    const abs = join(dir, name)
    const path = rel ? `${rel}/${name}` : name
    let st
    try {
      st = statSync(abs)
    } catch {
      continue
    }
    if (st.isDirectory()) out.push({ kind: 'folder', name, path, children: tree(abs, path) })
    else if (/\.md$/i.test(name)) out.push({ kind: 'note', name: noteName(name), path, mtime: st.mtimeMs })
  }
  return out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'folder' ? -1 : 1))
}

/** Every note's path, flat. */
export function allNotes() {
  const out = []
  const walk = nodes => {
    for (const n of nodes) n.kind === 'folder' ? walk(n.children) : out.push(n.path)
  }
  walk(tree())
  return out
}

// ---------------------------------------------------------------- links

/** The wikilinks in a text: `[[target#section|label]]`, embeds included. */
export function wikilinks(text) {
  const out = []
  for (const m of String(text).matchAll(/!?\[\[([^\]|#\n]+)(?:#([^\]|\n]+))?(?:\|([^\]\n]+))?\]\]/g)) out.push({ target: m[1].trim(), section: m[2]?.trim() ?? null })
  return out
}

/**
 * Resolves a link's target to a note: a path (`a/b`), else a name, preferring the same repo folder as
 * the note it is written in, then the root, then anywhere. The same rule the dashboard uses.
 */
export function resolveLink(target, from, notes = allNotes()) {
  const t = fold(target.replace(/\.md$/i, ''))
  // A path only when the link has one (`a/b`): a bare name goes by the closest note of that name.
  const byPath = t.includes('/') ? notes.find(p => fold(p.replace(/\.md$/i, '')) === t) : null
  if (byPath) return byPath
  const named = notes.filter(p => fold(noteName(p)) === t)
  if (named.length <= 1) return named[0] ?? null
  const top = from?.includes('/') ? from.slice(0, from.indexOf('/')) : ''
  return named.find(p => top && p.startsWith(`${top}/`)) ?? named.find(p => !p.includes('/') || /^(Conceitos|Insights|Templates)\//.test(p)) ?? named[0]
}

/** Every note with its links resolved; the base of backlinks and of the graph. */
function linkMap() {
  const notes = allNotes()
  const map = new Map()
  for (const p of notes) {
    const text = read(join(BRAIN_DIR, p))
    const out = new Set()
    for (const l of wikilinks(text)) {
      const to = resolveLink(l.target, p, notes)
      if (to && to !== p) out.add(to)
    }
    map.set(p, { out: [...out], fm: frontmatter(text) })
  }
  return map
}

// ---------------------------------------------------------------- notes

/** A note with its frontmatter, its links and the notes that link to it. */
export function readNote(rel) {
  const p = inBrain(rel, { mustExist: true })
  if (p.error) return p
  const st = statSync(p.abs)
  const text = readFileSync(p.abs, 'utf8')
  const map = linkMap()
  const notes = [...map.keys()]
  const backlinks = notes.filter(n => n !== p.rel && !/(^|\/)Templates\//.test(n) && map.get(n).out.includes(p.rel))
  const links = wikilinks(text).map(l => ({ ...l, path: resolveLink(l.target, p.rel, notes) }))
  return { path: p.rel, name: noteName(p.rel), text, mtime: st.mtimeMs, frontmatter: frontmatter(text), links, backlinks }
}

/** Saves a note. `baseMtime`: the version the person edited; a newer one on disk is a conflict, not overwritten. */
export function writeNote(rel, text, baseMtime) {
  const p = inBrain(rel)
  if (p.error) return p
  if (typeof text !== 'string') return { error: 'texto inválido' }
  if (Buffer.byteLength(text) > MAX_NOTE) return { error: 'nota grande demais' }
  if (existsSync(p.abs) && baseMtime != null && Math.abs(statSync(p.abs).mtimeMs - Number(baseMtime)) > 1) {
    return { error: 'a nota mudou desde que você abriu (o agenX pode ter escrito nela); recarregue antes de salvar', conflict: true }
  }
  mkdirSync(dirname(p.abs), { recursive: true })
  const tmp = `${p.abs}.${process.pid}.tmp`
  writeFileSync(tmp, text)
  renameSync(tmp, p.abs)
  return { ok: true, path: p.rel, mtime: statSync(p.abs).mtimeMs }
}

/** The templates in `Templates/`, by name. */
export function templates() {
  const dir = join(BRAIN_DIR, 'Templates')
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter(f => f.endsWith('.md'))
    .map(f => ({ name: noteName(f).replace(/^Template /, ''), path: `Templates/${f}` }))
}

/** The hub a new note in `folder` links to: the repo's hub, or the index at the root. */
function hubFor(rel) {
  const top = rel.includes('/') ? rel.slice(0, rel.indexOf('/')) : ''
  if (!top || ['Conceitos', 'Insights', 'Templates', 'Agentes'].includes(top)) return { hub: INDEX, repo: '' }
  const hub = repoHub(top)
  const fm = hub ? safeFrontmatter(join(BRAIN_DIR, hub)) : {}
  return { hub: hub ? noteName(hub) : INDEX, repo: fm.repo || top }
}

/** A new note, from a template when one is named; never over an existing one. */
export function createNote(rel, template) {
  const p = inBrain(rel)
  if (p.error) return p
  if (BAD_NAME.test(noteName(p.rel))) return { error: 'nome com caracteres que o Obsidian não aceita' }
  if (existsSync(p.abs)) return { error: 'já existe uma nota com esse nome' }
  let text = `# ${noteName(p.rel)}\n`
  if (template) {
    const t = templates().find(x => x.name === template || x.path === template)
    if (!t) return { error: 'template não encontrado' }
    text = fill(read(join(BRAIN_DIR, t.path)), { title: noteName(p.rel), date: today(), ...hubFor(p.rel) })
  }
  mkdirSync(dirname(p.abs), { recursive: true })
  writeFileSync(p.abs, text, { flag: 'wx' })
  return { ok: true, path: p.rel, mtime: statSync(p.abs).mtimeMs }
}

export function createFolder(rel) {
  const p = inBrain(rel, { isNote: false })
  if (p.error) return p
  if (p.rel.split('/').some(s => BAD_NAME.test(s))) return { error: 'nome com caracteres que o Obsidian não aceita' }
  if (existsSync(p.abs)) return { error: 'já existe' }
  mkdirSync(p.abs, { recursive: true })
  return { ok: true, path: p.rel }
}

/**
 * Renames or moves a note or folder. Moving a note under a new name rewrites the `[[old name]]`
 * links in the rest of the vault, as Obsidian does.
 */
export function renamePath(from, to) {
  const isNote = /\.md$/i.test(String(from))
  const a = inBrain(from, { mustExist: true, isNote })
  if (a.error) return a
  const b = inBrain(to, { isNote })
  if (b.error) return b
  if (b.rel.split('/').some(s => BAD_NAME.test(s.replace(/\.md$/i, '')))) return { error: 'nome com caracteres que o Obsidian não aceita' }
  if (existsSync(b.abs)) return { error: 'já existe algo com esse nome' }
  mkdirSync(dirname(b.abs), { recursive: true })
  renameSync(a.abs, b.abs)
  let relinked = 0
  if (isNote && noteName(a.rel) !== noteName(b.rel)) relinked = relink(noteName(a.rel), noteName(b.rel))
  return { ok: true, path: b.rel, relinked }
}

function relink(oldName, newName) {
  const esc = oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(!?\\[\\[)${esc}(?=[\\]|#])`, 'gi')
  let count = 0
  for (const p of allNotes()) {
    const file = join(BRAIN_DIR, p)
    const text = read(file)
    if (!re.test(text)) continue
    re.lastIndex = 0
    writeFileSync(file, text.replace(re, `$1${newName}`))
    count++
  }
  return count
}

/** Sends a note or folder to `.trash/` in the vault (Obsidian's own trash), never deleting it. */
export function trashPath(rel) {
  const isNote = /\.md$/i.test(String(rel))
  const p = inBrain(rel, { mustExist: true, isNote })
  if (p.error) return p
  let to = join(BRAIN_DIR, TRASH, ...p.rel.split('/'))
  if (existsSync(to)) to = to.replace(/(\.md)?$/i, m => ` ${Date.now()}${m}`)
  mkdirSync(dirname(to), { recursive: true })
  renameSync(p.abs, to)
  return { ok: true, trashed: toSlash(relative(BRAIN_DIR, to)) }
}

// ---------------------------------------------------------------- search

/** The words a query is made of, without accents and short words. */
const terms = q => [...new Set(fold(q).split(/[^\p{L}\p{N}_.-]+/u).filter(w => w.length >= 2))]

/**
 * The notes that best match the query, best first, each with its strongest lines. `scope` is a repo
 * folder (that folder plus the root) or `all`. Kept short on purpose: the agenX reads only what came.
 */
export function search(query, { scope = 'all', limit = 8 } = {}) {
  const words = terms(query)
  if (!words.length) return []
  const top = scope && scope !== 'all' ? brainFolder(scope) : null
  const rootDirs = /^(Conceitos|Insights)\//
  const hits = []
  for (const p of allNotes()) {
    if (/(^|\/)Templates\//.test(p)) continue
    if (top && p.includes('/') && !p.startsWith(`${top}/`) && !rootDirs.test(p)) continue
    const text = read(join(BRAIN_DIR, p))
    const fm = frontmatter(text)
    const title = fold(noteName(p))
    const meta = fold([fm.aliases, fm.tags, fm.repo].flat().filter(Boolean).join(' '))
    const body = fold(text.replace(/^---[\s\S]*?\n---/, ''))
    let score = 0
    let matched = 0
    for (const w of words) {
      const inTitle = title.includes(w)
      const inMeta = meta.includes(w)
      const count = body.split(w).length - 1
      if (inTitle || inMeta || count) matched++
      score += (inTitle ? 6 : 0) + (inMeta ? 3 : 0) + Math.min(count, 5)
    }
    if (!score) continue
    // A note that has every word beats one that repeats a single word.
    score *= matched / words.length
    if (top && p.startsWith(`${top}/`)) score *= 1.25
    const lines = text
      .replace(/^---[\s\S]*?\n---\r?\n/, '')
      .split(/\r?\n/)
      .map((line, i) => ({ line: line.trim(), i, n: words.filter(w => fold(line).includes(w)).length }))
      .filter(l => l.n && l.line && !/^#+\s*$/.test(l.line))
      .sort((a, b) => b.n - a.n || a.i - b.i)
      .slice(0, 2)
      .sort((a, b) => a.i - b.i)
      .map(l => (l.line.length > 180 ? `${l.line.slice(0, 177)}…` : l.line))
    hits.push({ path: p, name: noteName(p), tipo: fm.tipo || '', status: fm.status || '', score: Math.round(score * 10) / 10, lines })
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit)
}

/** One `## Seção` of a note (with its subsections), or null. */
export function section(text, name) {
  const lines = String(text).split(/\r?\n/)
  const want = fold(name).replace(/^#+\s*/, '').trim()
  const start = lines.findIndex(l => /^#{1,6}\s/.test(l) && fold(l.replace(/^#+\s*/, '')).trim() === want)
  if (start < 0) return null
  const level = /^#+/.exec(lines[start])[0].length
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    const m = /^(#{1,6})\s/.exec(lines[i])
    if (m && m[1].length <= level) {
      end = i
      break
    }
  }
  return lines.slice(start, end).join('\n').trim()
}

/** A note by path or by name (the same resolution as a wikilink). */
export function findNote(nameOrPath, from) {
  const text = String(nameOrPath).replace(/\\/g, '/')
  // A path is taken as it is; a bare name goes to the closest note of that name (the repo's first).
  if (text.includes('/')) {
    const direct = inBrain(text.endsWith('.md') ? text : `${text}.md`)
    if (!direct.error && existsSync(direct.abs)) return direct.rel
  }
  return resolveLink(text, from)
}

// ---------------------------------------------------------------- graph

/** Notes and the links between them; `scope` a repo folder (with the root) or `all`. */
export function graph(scope = 'all') {
  const map = linkMap()
  const top = scope && scope !== 'all' ? brainFolder(scope) : null
  const keep = p => !/(^|\/)Templates\//.test(p) && (!top || !p.includes('/') || p.startsWith(`${top}/`) || /^(Conceitos|Insights)\//.test(p))
  const nodes = [...map.keys()].filter(keep).map(p => ({ id: p, name: noteName(p), tipo: map.get(p).fm.tipo || '', group: p.includes('/') ? p.slice(0, p.indexOf('/')) : '' }))
  const ids = new Set(nodes.map(n => n.id))
  const edges = []
  for (const [p, v] of map) if (ids.has(p)) for (const to of v.out) if (ids.has(to)) edges.push({ from: p, to })
  return { nodes, edges }
}

// ---------------------------------------------------------------- the reviewer agent

/** Where a repo's reviewer agent lives in the brain. */
export const agentNote = repo => `${brainFolder(repo)}/${AGENT_NOTE}`
export const agentPath = repo => join(BRAIN_DIR, brainFolder(repo), AGENT_NOTE)

/** Repo folders that hold a reviewer agent. */
export function agentFolders() {
  if (!existsSync(BRAIN_DIR)) return []
  return readdirSync(BRAIN_DIR).filter(f => !f.startsWith('.') && existsSync(join(BRAIN_DIR, f, AGENT_NOTE)))
}
