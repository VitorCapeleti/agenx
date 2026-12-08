import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { AGENT_NOTE, AGENT_REPO, FLOW_MODE_PT, SCOUT, SEARCH_DEFAULT, SEARCH_TAG, TAG, searchGate, activityOf, agentBlock, agentSlugOf, brainFolder, chatReaches, chatReminder, flowModeOf, nextAgentsOf, parseChat, teamBlock, withBlocks, applyInbox, apply, currentIndex, gate, inboxLines, isApproved, isTerminal, newRun, progress, statusText } from '../core/run-core'
import type { Command, Identity, Model, Run, Step } from '../types'
import { lineFor, momentOf } from '../core/quotes'
import { cells, spark, SPRITE_W } from './sprite'
import type { Pose } from './sprite'

const PANE = 'agenx'
const TITLE = '🤖 agenX'
const DEFAULT_PORT = 4477

// Every session registers itself for the dashboard (presence, below), but the
// flow stays out of the way until /agenx runs in this session: every flow hook
// checks `isActive` first and passes straight through without it.
const activeAtom = atom({ plugin: 'agenx', key: 'isActive' } as const, false)
const runAtom = atom({ plugin: 'agenx', key: 'run' } as const, null, { shape: 'run-1' })
const frameAtom = atom({ plugin: 'agenx', key: 'frame' } as const, 0)
const posAtom = atom({ plugin: 'agenx', key: 'pos' } as const, 0)
const sessionAtom = atom({ plugin: 'agenx', key: 'sessionId' } as const, '')
/** The last task from the dashboard this session ran, so a reload never runs it twice. */
const lastTaskAtom = atom({ plugin: 'agenx', key: 'lastTaskId' } as const, '')
/** This session's repo and the gem the dashboard named it after; null outside a repo. */
const identityAtom = atom({ plugin: 'agenx', key: 'identity' } as const, null, { shape: 'identity-1' })
const NO_REPO_COLOR = '#8a93a6'

const TIER_COLOR: Record<Model, string> = { haiku: '#5fd0c5', sonnet: '#8f9bff', opus: '#d58cff' }
/** The agenX purple: the trail, the current wave and the plan's border. */
const ACCENT = '#9b6bff'
const STEP_MARK: Record<Step['status'], string> = { pending: '○', running: '◉', done: '●', failed: '✖', skipped: '⊘' }

type Paths = { home: string; dir: string; run: string; inbox: string; heartbeat: string; config: string }

// Per load; a reload rebuilds them from disk.
let paths: Paths | null = null
let port = DEFAULT_PORT
let timers: { cancel: () => void }[] = []
let queue: Promise<unknown> = Promise.resolve()
let inboxStamp = ''
/** Each agent's last action line: the same action twice in a row is one line. */
const lastActivity = new Map<string, string>()
/** One chat delivery at a time per agent, so a message never reaches it twice. */
const delivering = new Map<string, Promise<unknown>>()
/** The mirror file is this mod's alone; one write at a time. */
let mirroring: Promise<unknown> = Promise.resolve()
let mirrorSeq = 0
const MAX_MIRROR = 4000
const PERSON = 'Você'
const AGENX = 'agenX'

/**
 * The terminal, mirrored into the DMs: `runs/<sid>/mirror.jsonl` holds what the agenX and the agents
 * write between their actions, what the person types in the terminal, the agenX's actions and whether
 * it is mid-turn. Only this mod writes it (the CLI keeps chat.jsonl); the dashboard reads both.
 */
function mirror($: EngineInterface, entry: Record<string, unknown>): Promise<unknown> {
  const job = mirroring.then(async () => {
    if (!paths) return
    const file = `${paths.dir}/mirror.jsonl`
    const at = await $.clock.now()
    const line = JSON.stringify({ at, ...entry, ...('text' in entry && 'from' in entry ? { id: `m-${at}-${++mirrorSeq}`, mirror: true } : {}) })
    const old = (await $.fs.read(file).catch(() => '')).split('\n').filter(Boolean)
    const lines = [...old, line].slice(-MAX_MIRROR)
    await $.fs.write(file, `${lines.join('\n')}\n`)
  })
  mirroring = job.catch(() => null)
  return job
}

/** A message in someone's DM, as the terminal showed it. */
const mirrorSay = ($: EngineInterface, from: string, thread: string, text: string) =>
  mirror($, { from, to: [from === PERSON ? thread : PERSON], thread, text: text.trim().slice(0, 20_000) })

const slash = (p: string) => p.replace(/\\/g, '/')

/** A path inside the brain (~/.claude/agenx/cerebro/), relative to it; null elsewhere. */
function brainNote(home: string, file: unknown): string | null {
  if (typeof file !== 'string') return null
  const root = `${home}/cerebro/`.toLowerCase()
  const path = slash(file)
  return path.toLowerCase().startsWith(root) && /\.md$/i.test(path) ? path.slice(root.length) : null
}

async function pathsFor($: EngineInterface, sessionId: string): Promise<Paths> {
  const home = slash((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '.')
  const root = `${home}/.claude/agenx`
  const dir = `${root}/runs/${sessionId}`
  return { home: root, dir, run: `${dir}/run.json`, inbox: `${dir}/inbox.jsonl`, heartbeat: `${dir}/mod.json`, config: `${root}/config.json` }
}

async function readJson<T>($: EngineInterface, path: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await $.fs.read(path)) as T
  } catch {
    return fallback
  }
}

const isActive = ($: EngineInterface) => read($, activeAtom)

/** Reads the run, changes it, writes it back; one change at a time. */
function mutate($: EngineInterface, fn: (run: Run, now: number) => string[] | void): Promise<Run | null> {
  const job = queue.then(async () => {
    if (!paths) return null
    const now = await $.clock.now()
    const run = await readJson<Run | null>($, paths.run, null) ?? newRun(await read($, sessionAtom), now)
    const notes = fn(run, now) ?? []
    await $.fs.write(paths.run, JSON.stringify(run, null, 1))
    await update($, runAtom, () => run)
    for (const text of notes) void $.prompt.submit({ text })
    return run
  })
  queue = job.catch(() => null)
  return job
}

const raise = ($: EngineInterface, cmd: Command) =>
  mutate($, (run, now) => {
    apply(run, { ...cmd, by: cmd.by ?? 'agenx' }, now)
  })

/**
 * The block that points at the repo's agent file. The agenX writes the block itself (the CLI prints
 * it); the hook only adds it when missing, since auto mode refuses a call whose input a hook changed.
 * The subagent reads the file, so edits from other sessions of the same repo never change the call.
 */
async function repoBlock($: EngineInterface, repo: string, stepId: string): Promise<string | null> {
  // run.json is only trusted so far: the repo becomes a file name, so it is checked here too.
  if (!paths || !AGENT_REPO.test(repo)) return null
  const file = `${paths.home}/cerebro/${brainFolder(repo)}/${AGENT_NOTE}`
  const isNew = !(await $.fs.exists(file).catch(() => true))
  await raise($, { type: 'repo-agent', stepId, repo, isNew }).catch(() => null)
  return agentBlock(repo, file)
}

/**
 * The chat's messages for an agent it has not read yet, as one reminder; marks them read in the same
 * cursor file the CLI's `chat inbox` keeps, so neither delivers a message twice.
 */
function chatNews($: EngineInterface, name: string): Promise<string | null> {
  const prev = delivering.get(name) ?? Promise.resolve()
  const job = prev.then(async () => {
    if (!paths) return null
    const all = parseChat(await $.fs.read(`${paths.dir}/chat.jsonl`).catch(() => ''))
    const cursor = `${paths.dir}/chat-read/${agentSlugOf(name)}.json`
    const seen = Math.max(0, Number((await readJson<{ seen?: number }>($, cursor, {})).seen) || 0)
    if (all.length <= seen) return null
    const fresh = all.slice(seen).filter(m => chatReaches(m, name))
    await $.fs.write(cursor, JSON.stringify({ seen: all.length, at: await $.clock.now() }))
    return fresh.length ? chatReminder(name, fresh) : null
  })
  delivering.set(name, job.catch(() => null))
  return job
}

/** The run's brain agents, in plan order: the team the chat block names. */
const teamOf = (run: Run) => [...new Set(run.steps.map(s => s.agent?.name).filter((n): n is string => Boolean(n)))]

/** The CLI the blocks name; the same path the mod exports as AGENX_CLI. */
const cliOf = ($: EngineInterface) => `${slash($.plugin.root)}/bin/agenx.mjs`

/** A write into the brain, during a flow, becomes a line in the journey's log. */
async function logBrainWrite($: EngineInterface, file: unknown) {
  const note = paths ? brainNote(paths.home, file) : null
  if (!note || !(await isActive($)) || ((await read($, runAtom))?.revision ?? 0) === 0) return
  await raise($, { type: 'brain', action: 'escreveu', note }).catch(() => null)
}

/** Applies what the CLI or the dashboard left in the inbox. */
/** When the person last wrote in the chat (typed, or through Remote Control); a chat approval needs one after the plan's revision. */
let heardAt: number | null = null

async function drainInbox($: EngineInterface) {
  if (!paths) return
  const stat = (await $.fs.exists(paths.inbox)) ? await $.fs.stat(paths.inbox).catch(() => null) : null
  const stamp = stat ? `${stat.size}:${stat.mtimeMs}` : ''
  if (stamp === inboxStamp) return
  const text = stat ? await $.fs.read(paths.inbox).catch(() => '') : ''
  const lines = inboxLines(text)
  await mutate($, (run, now) => (lines.length > run.consumed ? applyInbox(run, lines, now, { heardAt }) : []))
  inboxStamp = stamp
}

async function heartbeat($: EngineInterface) {
  if (!paths) return
  await $.fs.write(paths.heartbeat, JSON.stringify({ at: await $.clock.now() }))
}

/** Walks the sprite toward the step in progress; ticks the animation. */
async function animate($: EngineInterface) {
  await update($, frameAtom, f => (f + 1) % 1_000_000)
  const run = await read($, runAtom)
  const target = run ? targetColumn(run, 40) : 0
  await update($, posAtom, p => (p === target ? p : p + Math.sign(target - p) * Math.min(2, Math.abs(target - p))))
}

function startTimers($: EngineInterface) {
  stopTimers()
  timers = [
    $.clock.every(1000, () => void drainInbox($).catch(err => $.ui.log(`agenx: inbox: ${String(err)}`, { to: 'debug' }))),
    $.clock.every(2000, () => void heartbeat($).catch(() => {})),
    $.clock.every(500, () => void animate($).catch(() => {})),
  ]
}

function stopTimers() {
  for (const t of timers) t.cancel()
  timers = []
}

function openPane($: EngineInterface) {
  return $.ui.open({ id: PANE, title: TITLE, columns: 44 })
}

/** Turns the mod on for this session: state, pane, timers. */
async function activate($: EngineInterface) {
  const sessionId = await $.session.id()
  paths = await pathsFor($, sessionId)
  const cfg = await readJson<{ port?: number }>($, paths.config, {})
  port = Number(cfg.port) || DEFAULT_PORT
  await update($, sessionAtom, () => sessionId)
  await update($, activeAtom, () => true)
  // What the skill's CLI calls read: which session, and where the CLI is.
  await $.env.set('AGENX_SESSION', sessionId)
  await $.env.set('AGENX_CLI', `${slash($.plugin.root)}/bin/agenx.mjs`)
  const run = await readJson<Run | null>($, paths.run, null)
  if (run) await update($, runAtom, () => run)
  await heartbeat($)
  startTimers($)
  void openPane($)
  // The pane links to the dashboard: have it answer, also in a resumed session where the skill does not run.
  void $.process
    .run(['node', `${slash($.plugin.root)}/bin/agenx.mjs`, 'dashboard', '--no-open', '--session', sessionId], { timeoutMs: 15_000 })
    .catch(err => $.ui.log(`agenx: dashboard não subiu: ${String(err)}`, { to: 'debug' }))
}

const dashboardUrl = (sessionId: string) => `http://127.0.0.1:${port}/?session=${encodeURIComponent(sessionId)}`


/** Where the sprite should stand on a trail `width` columns wide. */
function targetColumn(run: Run, width: number): number {
  const waves = [...new Set(run.steps.map(s => s.wave))].sort((a, b) => a - b)
  const at = currentWave(run, waves)
  const x = stationX(at, waves.length, width)
  return Math.max(0, Math.min(width - SPRITE_W, x - SPRITE_W / 2))
}

function currentWave(run: Run, waves: number[]): number {
  if (run.status === 'done' || run.steps.length === 0) return waves.length
  const i = currentIndex(run)
  const step = run.steps[i]
  return step ? waves.indexOf(step.wave) : waves.length
}

const stationX = (i: number, count: number, width: number) => (count === 0 ? 0 : Math.round((i * (width - 2)) / count))

function poseOf(run: Run | null, isMoving: boolean): Pose {
  if (!run || run.revision === 0) return 'idle'
  if (isMoving) return 'walk'
  if (run.status === 'awaiting_approval') return 'wait'
  if (run.status === 'done') return 'win'
  if (run.status === 'failed' || run.status === 'cancelled' || run.steps.some(s => s.status === 'failed')) return 'fail'
  if (run.steps.some(s => s.status === 'running')) return 'work'
  return 'idle'
}

const trunc = (s: string, n: number) => (n <= 1 ? '' : s.length > n ? `${s.slice(0, n - 1)}…` : s)

function speech(run: Run | null): string {
  if (!run || run.revision === 0) return 'Sem fluxo nesta sessão. Use /agenx <tarefa> ou inicie pelo dashboard.'
  const running = run.steps.filter(s => s.status === 'running')
  switch (run.status) {
    case 'awaiting_approval':
      return run.feedback ? `Refazendo: ${run.feedback}` : 'Aprova o fluxo? Responda "aprovar" ou use o dashboard.'
    case 'approved':
      return 'Aprovado! Partindo…'
    case 'paused':
      return 'Pausado pelo usuário.'
    case 'done':
      return 'Missão cumprida! 🏁'
    case 'failed':
      return 'A jornada falhou.'
    case 'cancelled':
      return 'Jornada cancelada.'
    default:
      return running.length > 1 ? `${running.length} agentes em ação` : running[0] ? `Em ${running[0].id}: ${running[0].title}` : 'Entre ondas…'
  }
}

const isAgenxSkill = (skill: string) => skill === 'agenx' || skill.endsWith(':agenx')

async function onCli($: EngineInterface, command: string) {
  if (!/agenx\.mjs/.test(command)) return
  await followSession($).catch(() => {})
  if (!(await isActive($))) await activate($)
}

// ---------------------------------------------------------------- presence: every session, flow or not

/** The repository a session runs in: `key` names it for the AI names (owner/repo from origin, else the folder). */
type RepoInfo = { key: string; name: string; root: string }
type SessionInfo = { sessionId: string; cwd: string; branch: string | null; repo: RepoInfo | null; startedAt: number; at: number; endedAt?: number }
type Task = { id: string; prompt: string; at: number; takenAt?: number; error?: string }

// Per load, like `paths`; a reload starts presence again from session.start.
let presenceTimers: { cancel: () => void }[] = []
let presence: { file: string; task: string; names: string; info: SessionInfo } | null = null
let taskStamp = ''

async function git($: EngineInterface, cwd: string, args: string[]): Promise<string> {
  const r = await $.process.run(['git', ...args], { cwd, timeoutMs: 5000 }).catch(() => null)
  return r && r.exitCode === 0 ? r.stdout.trim() : ''
}

/** Branch and repository of the folder, or nulls outside a git repository. */
async function gitInfo($: EngineInterface, cwd: string): Promise<{ branch: string | null; repo: RepoInfo | null }> {
  const root = await git($, cwd, ['rev-parse', '--show-toplevel'])
  if (!root) return { branch: null, repo: null }
  const head = await git($, cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])
  const origin = await git($, cwd, ['remote', 'get-url', 'origin'])
  const m = /[:/]([^/:]+)\/([^/]+?)(?:\.git)?\/?$/.exec(origin)
  const name = m ? `${m[1]}/${m[2]}` : (slash(root).split('/').filter(Boolean).pop() ?? root)
  return { branch: head && head !== 'HEAD' ? head : null, repo: { key: name.toLowerCase(), name, root: slash(root) } }
}

/** The AI name and colour the dashboard gave this session's repo, for the pane. */
async function readIdentity($: EngineInterface) {
  if (!presence) return
  const repo = presence.info.repo
  const names = repo && (await $.fs.exists(presence.names)) ? await readJson<{ repos?: Record<string, { name: string; color: string }> }>($, presence.names, {}) : {}
  const ai = repo ? names.repos?.[repo.key] : undefined
  const next: Identity | null = repo ? { name: ai?.name ?? '', color: ai?.color ?? NO_REPO_COLOR, repo: repo.name } : null
  const held = await read($, identityAtom)
  if (JSON.stringify(held) !== JSON.stringify(next)) await update($, identityAtom, () => next)
}

const writePresence = ($: EngineInterface) => (presence ? $.fs.write(presence.file, JSON.stringify(presence.info, null, 1)) : Promise.resolve())

/** Registers this session for the dashboard's Sessions tab and keeps the dashboard up. Draws nothing. */
async function startPresence($: EngineInterface, cwd: string) {
  for (const t of presenceTimers) t.cancel()
  const sessionId = await $.session.id()
  const p = await pathsFor($, sessionId)
  const file = `${p.home}/sessions/${sessionId}.json`
  const held = (await $.fs.exists(file)) ? await readJson<SessionInfo | null>($, file, null) : null
  const now = await $.clock.now()
  presence = {
    file,
    task: `${p.home}/sessions/${sessionId}.task.json`,
    names: `${p.home}/names.json`,
    info: { sessionId, cwd: slash(cwd), ...(await gitInfo($, cwd)), startedAt: held?.startedAt ?? now, at: now },
  }
  await writePresence($)
  await readIdentity($).catch(() => {})
  // The pane shows in every session: agenX waiting, with no flow until /agenx or a task from the dashboard.
  const cfg = await readJson<{ port?: number }>($, p.config, {})
  port = Number(cfg.port) || DEFAULT_PORT
  await update($, sessionAtom, () => sessionId)
  if (!(await read($, runAtom))) {
    const run = await readJson<Run | null>($, p.run, null)
    if (run) await update($, runAtom, () => run)
  }
  void openPane($)
  presenceTimers = [
    $.clock.every(3000, () => {
      if (!presence) return
      void followSession($)
        .then(() => $.clock.now())
        .then(at => {
          if (!presence) return
          presence.info = { ...presence.info, at }
          return writePresence($).then(() => readIdentity($))
        })
        .catch(() => {})
    }),
    $.clock.every(30_000, () => {
      if (!presence) return
      void gitInfo($, presence.info.cwd).then(found => {
        presence!.info = { ...presence!.info, ...found }
      }).catch(() => {})
    }),
    $.clock.every(2000, () => void takeTask($).catch(err => $.ui.log(`agenx: tarefa do dashboard: ${String(err)}`, { to: 'debug' }))),
  ]
  // The dashboard lists every open session, so it is kept up from any of them.
  void $.process
    .run(['node', `${slash($.plugin.root)}/bin/agenx.mjs`, 'dashboard', '--no-open', '--session', sessionId], { timeoutMs: 15_000 })
    .catch(err => $.ui.log(`agenx: dashboard não subiu: ${String(err)}`, { to: 'debug' }))
}

/** A task left by the dashboard runs here as `/agenx <task>`; the plan still waits for the person's approval. */
async function takeTask($: EngineInterface) {
  if (!presence || !(await $.fs.exists(presence.task))) return
  const stat = await $.fs.stat(presence.task).catch(() => null)
  const stamp = stat ? `${stat.size}:${stat.mtimeMs}` : ''
  if (stamp === taskStamp) return
  taskStamp = stamp
  const task = await readJson<Task | null>($, presence.task, null)
  if (!task || task.takenAt || task.id === (await read($, lastTaskAtom))) return
  await update($, lastTaskAtom, () => task.id)
  const takenAt = await $.clock.now()
  await $.fs.write(presence.task, JSON.stringify({ ...task, takenAt }, null, 1))
  const command = (await $.command.list()).find(c => isAgenxSkill(c.name))?.name ?? 'agenx'
  try {
    await $.command.run({ command, args: task.prompt })
  } catch (err) {
    await $.fs.write(presence.task, JSON.stringify({ ...task, takenAt, error: String(err) }, null, 1))
  }
}

/** Writes this session's end for the dashboard. */
async function markEnded($: EngineInterface) {
  if (!presence) return
  const now = await $.clock.now()
  presence.info = { ...presence.info, at: now, endedAt: now }
  await writePresence($)
}

async function endPresence($: EngineInterface) {
  for (const t of presenceTimers) t.cancel()
  presenceTimers = []
  await markEnded($)
}

/** A resumed session, or one reloaded mid-flow, picks its unfinished journey up again. */
async function pickUpFlow($: EngineInterface) {
  const p = await pathsFor($, await $.session.id())
  const run = await readJson<Run | null>($, p.run, null)
  if ((await isActive($)) || (run && run.revision > 0 && !isTerminal(run.status))) await activate($)
}

let following: Promise<void> | null = null

/**
 * `/resume` and `/clear` end the session and carry on in the same process under
 * another id, with no `session.start` for it: presence and the flow move over
 * to the new id here, at the next heartbeat, prompt or CLI call.
 */
function followSession($: EngineInterface): Promise<void> {
  following ??= (async () => {
    if (!presence) return
    const sessionId = await $.session.id()
    if (sessionId === presence.info.sessionId) return
    if (!presence.info.endedAt) await markEnded($)
    // The flow belonged to the old session: let it go before looking at the new one's.
    stopTimers()
    paths = null
    await update($, activeAtom, () => false)
    await update($, runAtom, () => null)
    await startPresence($, await $.session.cwd())
    await pickUpFlow($)
  })().finally(() => {
    following = null
  })
  return following
}

export const register: Register = on => {
  // ------------------------------------------------------------ activation

  // Typing /agenx turns the mod on before the model reads the skill.
  on('prompt.submit', async ($, e, next) => {
    if (!e.isMeta && (e.origin.kind === 'composer' || e.origin.kind === 'bridge')) heardAt = await $.clock.now()
    await followSession($).catch(() => {})
    if (e.command && isAgenxSkill(e.command.name) && !(await isActive($))) await activate($)
    // What the person types in the terminal shows in the agenX's DM; the mod's own notes stay out.
    const typed = e.text.trim()
    if (!e.isMeta && (e.origin.kind === 'composer' || e.origin.kind === 'bridge') && typed && !typed.startsWith('[agenx]') && (await isActive($))) void mirrorSay($, PERSON, AGENX, typed).catch(() => null)
    return next(e)
  }).catch(($, e, next) => next(e))

  // The skill's first CLI call turns it on too, wherever the submit hook did not run.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    await onCli($, e.command)
    return next(e)
  }).catch(($, e, next) => next(e))
  on('tool.call', { tool: 'PowerShell' }, async ($, e, next) => {
    await onCli($, e.command)
    return next(e)
  }).catch(($, e, next) => next(e))

  // A task started from the dashboard arrives as a command, not a typed prompt.
  on('command.run', async ($, e, next) => {
    await followSession($).catch(() => {})
    if (isAgenxSkill(e.command) && !(await isActive($))) await activate($)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('session.start', async ($, e, next) => {
    const r = await next(e)
    // Every open session shows in the dashboard (not `claude -p` or an SDK run); the flow itself still waits for /agenx.
    if (e.isInteractive) await startPresence($, e.cwd).catch(err => $.ui.log(`agenx: presença: ${String(err)}`, { to: 'debug' }))
    // A reload, or a resumed session that already had a journey: pick it up again.
    await pickUpFlow($)
    return r
  })

  on('session.end', async ($, e, next) => {
    stopTimers()
    // After /resume or /clear the process goes on under another id: the heartbeat stays to follow it there.
    const goesOn = e.reason === 'resume' || e.reason === 'clear'
    await (goesOn ? markEnded($) : endPresence($)).catch(() => {})
    return next(e)
  })

  // ------------------------------------------------------------ the flow's agents

  // The notes the agenX writes in its brain go into the journey's log, for the dashboard.
  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    const r = await next(e)
    if (r.isError !== true && r.deny === undefined) await logBrainWrite($, e.file_path)
    return r
  }).catch(($, e, next) => next(e))
  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    const r = await next(e)
    if (r.isError !== true && r.deny === undefined) await logBrainWrite($, e.file_path)
    return r
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    const tag = TAG.exec(e.description ?? '')
    if (!tag || !(await isActive($)) || !paths) return next(e)
    const run = await readJson<Run | null>($, paths.run, null)
    if (tag[1] === SEARCH_TAG) {
      // The search before the plan: no approval needed, and the dashboard's model holds.
      const sg = searchGate(run)
      if (!sg.ok) return { deny: `agenX: ${sg.reason}` }
      const q = sg.search
      await raise($, { type: 'search-agent', toolUseId: e.tool_use_id })
      const isSame = e.model === q.model && e.effort === q.effort && e.subagent_type === SEARCH_DEFAULT.agentType
      return next(isSame ? e : { ...e, model: q.model, effort: q.effort, subagent_type: SEARCH_DEFAULT.agentType })
    }
    const g = gate(run, tag[1]!)
    if (!g.ok) return { deny: `agenX: ${g.reason}` }
    const step = g.step
    // A step that runs as a brain agent needs its note: the CLI writes the approved ones on `status`.
    if (step.agent && !(await $.fs.exists(step.agent.file).catch(() => true))) {
      return { deny: `agenX: a nota do agente ${step.agent.name} ainda não existe (${slash(step.agent.file)}). Rode \`status\` (ele grava no cérebro os agentes do plano aprovado) e lance a etapa de novo.` }
    }
    await raise($, { type: 'agent-start', stepId: step.id, toolUseId: e.tool_use_id })
    const blocks: string[] = []
    const repo = run?.agent
    if (repo && step.mode === 'agent') {
      const b = await repoBlock($, repo, step.id)
      if (b) blocks.push(b)
    }
    if (step.agent && run) blocks.push(teamBlock({ name: step.agent.name, file: step.agent.file, cli: cliOf($), sessionId: run.sessionId, team: teamOf(run), next: nextAgentsOf(run, step.agent.name) }))
    const prompt = blocks.length ? withBlocks(e.prompt ?? '', blocks) : e.prompt
    // The plan decides, so a change made in the dashboard holds even if the call forgot it.
    // A call that already matches goes as it came: auto mode refuses any call a hook changed.
    const isSame = prompt === e.prompt && e.model === step.model && e.effort === step.effort && e.subagent_type === step.agentType
    const ran = await next(isSame ? e : { ...e, prompt, model: step.model, effort: step.effort, subagent_type: step.agentType })
    if (ran.deny !== undefined || ran.isError === true) {
      await raise($, { type: 'step', stepId: step.id, status: 'failed', note: 'o agente não iniciou' })
    }
    return ran
  }).catch(($, e, next) => next(e)) // a fault here never blocks the call

  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    if (r.agentId && (await isActive($))) {
      const run = await read($, runAtom)
      if (run?.steps.some(s => s.toolUseId === e.tool_use_id) || run?.search?.toolUseId === e.tool_use_id) await raise($, { type: 'agent-bind', toolUseId: e.tool_use_id, agentId: r.agentId })
    }
    return r
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    // The agenX's turn is over: its thoughts in its DM stop showing live.
    if (!e.agentId && paths && (await isActive($))) void mirror($, { busy: false }).catch(() => null)
    if (e.agentId && (await isActive($))) {
      const run = await read($, runAtom)
      if (run?.steps.some(s => s.agentId === e.agentId) || run?.search?.agentId === e.agentId) {
        const u = e.usage
        await raise($, {
          type: 'agent-end',
          agentId: e.agentId,
          isOk: e.reason === 'answer',
          report: e.answer,
          usage: u ? { input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens } : undefined,
        })
      }
    }
    return r
  }).catch(($, e, next) => next(e))

  // What each step's agent does, for the dashboard's team: its tool calls carry its agentId. Every
  // action becomes a line of its thoughts (the call itself never waits for it), and once the call
  // ran, what the chat has for the agent rides along as a reminder after the result: the call's
  // input stays as it came, so auto mode has nothing to refuse.
  on('tool.call', async ($, e, next) => {
    const agentId = e.agentId
    if (!agentId && paths && (await isActive($))) {
      // The agenX's own actions: its thoughts in its DM.
      const text = activityOf(e.tool, e as unknown as Record<string, unknown>)
      if (text && lastActivity.get(AGENX) !== text) {
        lastActivity.set(AGENX, text)
        void mirror($, { act: text }).catch(() => null)
      }
    }
    if (!agentId || !paths || !(await isActive($))) return next(e)
    const run = await read($, runAtom)
    const q = run?.search
    if (q && q.agentId === agentId) {
      // The scout: a model change on the dashboard stops it at its next action.
      if (q.status === 'cancelled') return { deny: `agenX: o usuário trocou o modelo da busca para ${q.model}. Pare agora e responda só "busca cancelada".` }
      const said = activityOf(e.tool, e as unknown as Record<string, unknown>)
      if (said && lastActivity.get(agentId) !== said) {
        lastActivity.set(agentId, said)
        void raise($, { type: 'agent-activity', agentId, text: said }).catch(() => null)
      }
      const ran = await next(e)
      if (ran.deny !== undefined) return ran
      const news = await chatNews($, SCOUT).catch(() => null)
      return news ? { ...ran, context: [...(ran.context ?? []), news] } : ran
    }
    const step = run?.steps.find(s => s.agentId === agentId && s.status === 'running')
    if (!step) return next(e)
    const text = activityOf(e.tool, e as unknown as Record<string, unknown>)
    if (text && lastActivity.get(agentId) !== text) {
      lastActivity.set(agentId, text)
      void raise($, { type: 'agent-activity', agentId, text }).catch(() => null)
    }
    const r = await next(e)
    if (r.deny !== undefined || !step.agent) return r
    const news = await chatNews($, step.agent.name).catch(() => null)
    return news ? { ...r, context: [...(r.context ?? []), news] } : r
  }).catch(($, e, next) => next(e))

  // What the agenX writes in the terminal, and what an agent writes between its actions, become their
  // messages in their DMs. An agent's last answer is its report to the agenX: it stays out.
  on('turn.step', async function* ($, e, next) {
    const r = yield* next(e)
    try {
      const text = r.answer.trim()
      if (text && paths && (await isActive($))) {
        if (!e.agentId) void mirrorSay($, AGENX, AGENX, text).catch(() => null)
        else if (r.toolUses.length > 0) {
          const run = await read($, runAtom)
          const step = run?.steps.find(s => s.agentId === e.agentId)
          if (step?.agent) void mirrorSay($, step.agent.name, step.agent.name, text).catch(() => null)
          else if (run?.search?.agentId === e.agentId) void mirrorSay($, SCOUT, SCOUT, text).catch(() => null)
        }
      }
    } catch {}
    return r
  })

  // Whether the agenX is mid-turn: its thoughts show live while it is.
  on('turn.start', async ($, e, next) => {
    if (!e.agentId && paths && (await isActive($))) void mirror($, { busy: true }).catch(() => null)
    return next(e)
  }).catch(($, e, next) => next(e))

  // ------------------------------------------------------------ the pane

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Link } = $.ui.resolve(e)
    const width = Math.max(24, e.props.bodyColumns - 2)
    const run = await read($, runAtom)
    const frame = await read($, frameAtom)
    const pos = await read($, posAtom)
    const sessionId = await read($, sessionAtom)
    const identity = await read($, identityAtom)
    const now = await $.clock.now()

    // `pos` walks on a 40-column trail (see animate); scale it to this width.
    const isMoving = run !== null && pos !== targetColumn(run, 40)
    const left = Math.max(0, Math.min(width - SPRITE_W - 2, Math.round((pos / (40 - SPRITE_W)) * (width - SPRITE_W - 2))))
    const pose = poseOf(run, isMoving)
    const sprite = cells(pose, frame)

    const waves = run ? [...new Set(run.steps.map(s => s.wave))].sort((a, b) => a - b) : []
    const at = run ? currentWave(run, waves) : 0
    const marks: { x: number; ch: string; color: string }[] = []
    waves.forEach((w, i) => {
      const steps = run!.steps.filter(s => s.wave === w)
      const isDone = steps.every(s => s.status === 'done' || s.status === 'skipped')
      const hasFailed = steps.some(s => s.status === 'failed')
      marks.push({ x: stationX(i, waves.length, width), ch: hasFailed ? '✖' : isDone ? '●' : i === at ? '◉' : '○', color: hasFailed || i === at ? ACCENT : isDone ? 'success' : 'subtle' })
    })
    marks.push({ x: Math.min(width - 2, stationX(waves.length, waves.length, width)), ch: run?.status === 'done' ? '🏁' : '⚑', color: run?.status === 'done' ? 'success' : 'subtle' })
    const litUntil = marks[Math.min(at, marks.length - 1)]?.x ?? 0

    const segments: { text: string; color: string }[] = []
    let buf = ''
    let bufColor = ''
    for (let x = 0; x < width; x++) {
      const mark = marks.find(m => m.x === x)
      if (mark) {
        if (buf) segments.push({ text: buf, color: bufColor })
        buf = ''
        segments.push({ text: mark.ch, color: mark.color })
        if (mark.ch === '🏁') x += 1
        continue
      }
      const color = x < litUntil ? ACCENT : 'subtle'
      if (color !== bufColor && buf) {
        segments.push({ text: buf, color: bufColor })
        buf = ''
      }
      bufColor = color
      buf += '━'
    }
    if (buf) segments.push({ text: buf, color: bufColor })

    const { done, total } = run ? progress(run) : { done: 0, total: 0 }
    const rows = Math.max(4, (e.viewport?.rows ?? 30) - 16)
    const steps = run ? run.steps.slice(0, rows) : []
    const pad = ' '.repeat(left)

    return (
      <Box flexDirection="column" paddingX={1}>
        {identity ? (
          <Text wrap="truncate">
            <Text color={identity.color} bold>
              ◉ {identity.name || '…'}
            </Text>
            <Text dimColor> · {trunc(identity.repo, width - (identity.name.length || 1) - 6)}</Text>
          </Text>
        ) : (
          <Text dimColor>○ sessão sem repositório</Text>
        )}
        {sprite.map((row, i) => (
          <Text key={`s${i}`}>
            {pad}
            {row.map((c, j) => (
              <Text key={`c${j}`} color={c.fg} backgroundColor={c.bg}>
                {c.ch}
              </Text>
            ))}
            {i === 1 ? <Text color="#fff1dc">{spark(pose, frame)}</Text> : ''}
          </Text>
        ))}
        <Text>
          {segments.map((s, i) => (
            <Text key={`t${i}`} color={s.color}>
              {s.text}
            </Text>
          ))}
        </Text>
        <Box borderStyle="round" borderColor={ACCENT} paddingX={1} marginTop={1}>
          <Box flexDirection="column">
            <Text wrap="wrap" bold>
              {lineFor(run, momentOf(run, isMoving), now)}
            </Text>
            <Text wrap="wrap" dimColor>
              {speech(run)}
            </Text>
          </Box>
        </Box>
        {run && run.revision > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Text bold wrap="truncate">
              {trunc(run.goal, width)}
            </Text>
            <Text dimColor wrap="truncate">
              {run.playbook} · {FLOW_MODE_PT[flowModeOf(run)]} · {run.profile} · rev {run.revision}
              {isApproved(run) ? ' ✓' : ''} · {done}/{total}
            </Text>
            <Text color={run.status === 'awaiting_approval' ? ACCENT : run.status === 'done' ? 'success' : 'text'}>
              ▸ {statusText(run.status)}
            </Text>
            <Box flexDirection="column" marginTop={1}>
              {steps.map(s => (
                <Text key={s.id} wrap="truncate" dimColor={s.status === 'done' || s.status === 'skipped'}>
                  <Text color={s.status === 'running' || s.status === 'failed' ? ACCENT : s.status === 'done' ? 'success' : 'subtle'}>{STEP_MARK[s.status]}</Text> {s.wave}·{' '}
                  {trunc(s.agent ? s.agent.name : s.id, 12)}{' '}
                  {s.mode === 'inline' ? <Text color={ACCENT}>agenx</Text> : <Text color={TIER_COLOR[s.model]}>{s.model}</Text>}
                  <Text dimColor>/{s.mode === 'inline' ? 'inline' : s.effort}</Text>
                </Text>
              ))}
              {run.steps.length > steps.length && <Text dimColor>+{run.steps.length - steps.length} etapas</Text>}
            </Box>
          </Box>
        )}
        {sessionId && (
          <Box marginTop={1}>
            <Link href={dashboardUrl(sessionId)} label="Abrir dashboard ↗" />
          </Box>
        )}
      </Box>
    )
  })
}
