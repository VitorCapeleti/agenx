// The run's files on disk, for the CLI and the dashboard server (Node).
// run.json has one writer: the mod while the session is alive. Everyone else
// appends a command to inbox.jsonl and waits for the mod's ack; when the mod
// has gone quiet (session closed), the command is applied here instead.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

import { AGENT_NOTE, agentName, applyInbox, brainFolder, inboxLines, newRun } from '../../core/run-core.ts'

export const HOME = process.env.AGENX_HOME || join(homedir(), '.claude', 'agenx')
export const ALIVE_MS = 6000

export const DEFAULT_CONFIG = {
  version: 1,
  profile: 'equilibrado',
  /** `auto`: the agenX picks the mode from the task; or a fixed rapido | padrao | pensativo. */
  mode: 'auto',
  port: 4477,
  models: { cheap: 'haiku', standard: 'sonnet', strong: 'opus' },
}

export const paths = sessionId => {
  const dir = join(HOME, 'runs', sessionId)
  return { dir, run: join(dir, 'run.json'), inbox: join(dir, 'inbox.jsonl'), heartbeat: join(dir, 'mod.json') }
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

export function writeJsonAtomic(file, value) {
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 1))
  renameSync(tmp, file)
}

export function readConfig() {
  return { ...DEFAULT_CONFIG, ...readJson(join(HOME, 'config.json'), {}) }
}

export function ensureConfig(profile, mode, extra = {}) {
  const file = join(HOME, 'config.json')
  const isNew = !existsSync(file)
  mkdirSync(HOME, { recursive: true })
  const config = { ...DEFAULT_CONFIG, ...readJson(file, {}), ...(profile ? { profile } : {}), ...(mode ? { mode } : {}), ...extra }
  if (isNew || profile || mode || Object.keys(extra).length) writeJsonAtomic(file, config)
  return { config, isNew }
}

export const readRun = sessionId => readJson(paths(sessionId).run, null)

export function modAlive(sessionId) {
  const beat = readJson(paths(sessionId).heartbeat, null)
  return Boolean(beat && Date.now() - beat.at < ALIVE_MS)
}

/** Applies what is waiting in the inbox here, for a session whose mod is gone. */
export function applyHere(sessionId) {
  const p = paths(sessionId)
  const run = readJson(p.run, null) ?? newRun(sessionId, Date.now())
  const lines = existsSync(p.inbox) ? inboxLines(readFileSync(p.inbox, 'utf8')) : []
  if (lines.length <= run.consumed) return run
  applyInbox(run, lines, Date.now())
  writeJsonAtomic(p.run, run)
  return run
}

const sleep = ms => new Promise(r => setTimeout(r, ms))

/**
 * Leaves a command without waiting for its answer: in the inbox while the mod runs (it applies it on
 * its next pass), applied here otherwise. For notes that cost nothing if lost, like the brain's log.
 */
export function enqueue(sessionId, command, by = 'agenx') {
  const p = paths(sessionId)
  if (!existsSync(p.run)) return
  if (modAlive(sessionId)) appendFileSync(p.inbox, `${JSON.stringify({ ...command, id: randomUUID(), by, at: Date.now() })}\n`)
  else {
    appendFileSync(p.inbox, `${JSON.stringify({ ...command, id: randomUUID(), by, at: Date.now() })}\n`)
    applyHere(sessionId)
  }
}

/** Sends a command and resolves its ack, `{ ok, error? }`, with the run as it then stands. */
export async function submit(sessionId, command, { by = 'cli', waitMs = 8000 } = {}) {
  const p = paths(sessionId)
  mkdirSync(p.dir, { recursive: true })
  const id = randomUUID()
  appendFileSync(p.inbox, `${JSON.stringify({ ...command, id, by, at: Date.now() })}\n`)
  const deadline = Date.now() + waitMs
  while (modAlive(sessionId) && Date.now() < deadline) {
    const run = readJson(p.run, null)
    if (run?.acks?.[id]) return { ...run.acks[id], run }
    await sleep(150)
  }
  // The mod is gone, or did not answer in time: apply it here.
  const run = applyHere(sessionId)
  return { ...(run.acks[id] ?? { ok: false, error: 'o comando não foi aplicado' }), run }
}

// ---------------------------------------------------------------- repo agents

/** Where the agents lived before the brain; `migrateAgents` moves them out. */
export const AGENTS_DIR = join(HOME, 'agents')
/** The brain's folder (see brain.mjs; computed here too, so the two modules do not import each other). */
const BRAIN = join(HOME, 'cerebro')
/** A repo's reviewer agent: a note in the repo's brain folder. */
export const agentFile = repo => join(BRAIN, brainFolder(repo), AGENT_NOTE)

/**
 * Moves the agents from ~/.claude/agenx/agents/ into the brain, once: `owner__repo.md` →
 * `cerebro/<repo>/Agentes/Revisor QA.md`, with `tipo: agente` in the frontmatter. A note already there wins.
 */
export function migrateAgents() {
  if (!existsSync(AGENTS_DIR)) return []
  const moved = []
  for (const f of readdirSync(AGENTS_DIR)) {
    const m = /^([A-Za-z0-9_.-]+)__([A-Za-z0-9_.-]+)\.md$/.exec(f)
    if (!m) continue
    const repo = `${m[1]}/${m[2]}`
    const to = agentFile(repo)
    if (existsSync(to)) continue
    mkdirSync(dirname(to), { recursive: true })
    let text = readFileSync(join(AGENTS_DIR, f), 'utf8')
    if (!frontmatter(text).tipo) text = text.replace(/^---\r?\n/, '---\ntipo: agente\n')
    writeFileSync(to, text, { flag: 'wx' })
    renameSync(join(AGENTS_DIR, f), join(AGENTS_DIR, `${f}.migrado`))
    moved.push({ repo, to })
  }
  return moved
}

/** The YAML frontmatter's flat keys; a list (`[a, b]` or `- a` lines) becomes an array. */
export function frontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  if (!m) return {}
  const out = {}
  let listKey = null
  for (const line of m[1].split(/\r?\n/)) {
    const item = /^\s*-\s*(.*)$/.exec(line)
    if (item && listKey) {
      if (!Array.isArray(out[listKey])) out[listKey] = []
      out[listKey].push(unquote(item[1]))
      continue
    }
    const kv = /^([\w-]+):\s*(.*?)\s*$/.exec(line)
    if (!kv) continue
    const [, key, raw] = kv
    listKey = raw === '' ? key : null
    if (/^\[.*\]$/.test(raw)) out[key] = raw.slice(1, -1).split(',').map(unquote).filter(Boolean)
    else out[key] = unquote(raw)
  }
  return out
}

const unquote = s => s.trim().replace(/^(["'])(.*)\1$/, '$2')

/** A repo's agent as its file describes it, or null when there is no file. */
export function readAgent(repo) {
  const file = agentFile(repo)
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return null
  }
  const fm = frontmatter(text)
  const prs = Array.isArray(fm.prs_revisadas) ? fm.prs_revisadas : []
  return {
    file,
    repo: typeof fm.repo === 'string' && fm.repo ? fm.repo : repo,
    name: typeof fm.name === 'string' && fm.name ? fm.name : agentName(repo),
    criado: fm.criado || '',
    atualizado: fm.atualizado || '',
    ultimaRevisao: fm.ultima_revisao || '',
    prs,
  }
}

export function listAgents() {
  if (!existsSync(BRAIN)) return []
  return readdirSync(BRAIN)
    .filter(f => !f.startsWith('.') && existsSync(join(BRAIN, f, AGENT_NOTE)))
    .map(f => {
      const fm = frontmatter(readFileSync(join(BRAIN, f, AGENT_NOTE), 'utf8'))
      return readAgent(typeof fm.repo === 'string' && fm.repo.includes('/') ? fm.repo : f)
    })
    .filter(Boolean)
    .sort((a, b) => a.repo.localeCompare(b.repo))
}

export function listRuns() {
  const dir = join(HOME, 'runs')
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .map(sessionId => {
      const run = readRun(sessionId)
      if (!run || run.revision === 0) return null
      let mtime = run.updatedAt
      try {
        mtime = statSync(paths(sessionId).run).mtimeMs
      } catch {}
      return { sessionId, goal: run.goal, status: run.status, playbook: run.playbook, updatedAt: mtime, isAlive: modAlive(sessionId) }
    })
    .filter(Boolean)
    .sort((a, b) => b.updatedAt - a.updatedAt)
}
