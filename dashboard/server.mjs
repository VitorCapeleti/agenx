// Dashboard local do agenX: http://127.0.0.1:<porta>. Sem dependências.
// Lê run.json e só escreve na inbox (comandos), nunca no run.json direto.
import { createServer } from 'node:http'
import { stripTypeScriptTypes } from 'node:module'
import { readFileSync, statSync } from 'node:fs'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { EFFORTS, FLOW_MODES, FLOW_MODE_PT, MODELS, PLAYBOOKS, PROFILES, ROLES, TIER_WEIGHT, defaultsFor, parseFlowMode } from '../core/run-core.ts'
import { HOME, ensureConfig, listRuns, modAlive, paths, readAgent, readConfig, readJson, readRun, submit, writeJsonAtomic } from '../bin/lib/store.mjs'
import { cleanTask, isBusy, listSessions, openInTerminal, queueTask, readSession, taskFile } from '../bin/lib/sessions.mjs'
import * as brain from '../bin/lib/brain.mjs'
import { createApprovedAgents } from '../bin/lib/agents.mjs'
import { resolveStepAgent, saveAgentDefault, teamFor } from '../bin/lib/team-flow.mjs'
import { CHAT_PERSON, CHAT_AGENX } from '../core/run-core.ts'
import { CANAL, agentsOf, answerAsk, chatFile, isWorking, mentions, participants, postChat, readChat, readMirror, mirrorFile } from '../bin/lib/chat.mjs'

const DIR = dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.env.AGENX_PORT) || Number(readConfig().port) || 4477
const IDLE_MS = 30 * 60_000
const STATIC = { '/': 'index.html', '/app.js': 'app.js', '/styles.css': 'styles.css', '/agenx.js': 'agenx.js', '/bots.js': 'bots.js', '/dom.js': 'dom.js', '/fonts/fonts.css': 'fonts/fonts.css', '/holo.js': 'holo.js', '/brain.js': 'brain.js', '/markdown.js': 'markdown.js', '/brain-holo.js': 'brain-holo.js', '/team.js': 'team.js', ...Object.fromEntries(['figtree', 'fredoka', 'jetbrains-mono'].flatMap(f => ['latin', 'latin-ext'].map(s => [`/fonts/${f}-${s}.woff2`, `fonts/${f}-${s}.woff2`]))) }
/** agenX's lines live in core/ for the mod too; the browser gets them with the types stripped. */
const QUOTES = (() => {
  try {
    return stripTypeScriptTypes(readFileSync(join(DIR, '..', 'core', 'quotes.ts'), 'utf8'))
  } catch (err) {
    return `export const LINES = {}; export const LINE_MS = 8000; export const momentOf = () => 'none'; export const lineFor = () => ''; console.warn(${JSON.stringify(String(err))})`
  }
})()
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2' }
/** What the dashboard may send; the rest (step, agent-*, plan, finish) is the session's. */
const ALLOWED = new Set(['approve', 'reject', 'pause', 'resume', 'cancel', 'set-profile', 'set-flow-mode', 'edit-step', 'add-step', 'remove-step', 'move-step', 'search-model'])
const SESSION = /^[\w-]{1,80}$/
const SESSIONS_EVERY_MS = 1500

let lastSeen = Date.now()
const streams = new Set()

// ---------------------------------------------------------------- the sessions list, shared by every open tab

let sessions = { at: 0, json: '[]', shape: '', list: [] }
const sessionStreams = new Set()

function refreshSessions() {
  const list = listSessions()
  const text = JSON.stringify(list)
  // An open session's heartbeat moves `lastSeen` every few seconds: alone, it is no news.
  const shape = JSON.stringify(list.map(s => (s.isAlive ? { ...s, lastSeen: null } : s)))
  const isChanged = shape !== sessions.shape
  sessions = { at: Date.now(), json: text, shape, list }
  if (isChanged) for (const res of sessionStreams) res.write(`event: sessions\ndata: ${text}\n\n`)
}

const currentSessions = () => {
  if (Date.now() - sessions.at > SESSIONS_EVERY_MS) refreshSessions()
  return sessions.list
}

setInterval(() => {
  if (sessionStreams.size) refreshSessions()
}, SESSIONS_EVERY_MS).unref()

function streamSessions(req, res) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
  currentSessions()
  res.write(`event: sessions\ndata: ${sessions.json}\n\n`)
  const ping = setInterval(() => res.write(': ping\n\n'), 15_000)
  sessionStreams.add(res)
  req.on('close', () => {
    clearInterval(ping)
    sessionStreams.delete(res)
    lastSeen = Date.now()
  })
}

async function readBody(req) {
  try {
    return JSON.parse(await body(req))
  } catch {
    return null
  }
}

/** A task from the dashboard: queued for the session's mod, which runs `/agenx <task>` there (the plan still waits for approval). */
async function postTask(req, res, sid) {
  const input = await readBody(req)
  if (!input) return json(res, 400, { error: 'JSON inválido' })
  const card = currentSessions().find(c => c.sessionId === sid) ?? listSessions().find(c => c.sessionId === sid)
  if (!card) return json(res, 404, { error: 'sessão não encontrada' })
  if (input.cancel === true) {
    const task = readJson(taskFile(sid), null)
    if (task && !task.takenAt) writeJsonAtomic(taskFile(sid), { ...task, takenAt: Date.now(), isCancelled: true })
    refreshSessions()
    return json(res, 200, { ok: true })
  }
  if (isBusy(card)) return json(res, 409, { error: 'esta sessão já tem um fluxo em andamento; termine ou cancele antes de iniciar outro' })
  const task = cleanTask(input.prompt)
  if (task.error) return json(res, 400, { error: task.error })
  // Mode and profile go as the first words of `/agenx`, the way a person types them.
  const mode = input.flowMode == null || input.flowMode === 'auto' ? null : parseFlowMode(input.flowMode)
  if (input.flowMode != null && input.flowMode !== 'auto' && !mode) return json(res, 400, { error: 'modo inválido' })
  const profile = input.profile == null || input.profile === 'auto' ? null : input.profile
  if (profile && !PROFILES.includes(profile)) return json(res, 400, { error: 'perfil inválido' })
  const words = [mode && FLOW_MODE_PT[mode], profile].filter(Boolean)
  queueTask(sid, [...words, task.text].join(' '))
  let opened = null
  if (!card.isAlive && input.open === true) {
    const info = readSession(sid)
    opened = openInTerminal(sid, info?.cwd)
  }
  refreshSessions()
  if (opened?.error) return json(res, 200, { ok: true, mode: 'queued', warning: `A tarefa ficou na fila, mas o terminal não abriu: ${opened.error}` })
  return json(res, 200, { ok: true, mode: card.isAlive ? 'sent' : opened ? 'opened' : 'queued' })
}

function postOpen(res, sid) {
  const info = readSession(sid)
  const card = currentSessions().find(c => c.sessionId === sid)
  if (card?.isAlive) return json(res, 409, { error: 'a sessão já está aberta num terminal' })
  const r = openInTerminal(sid, info?.cwd)
  return r.error ? json(res, 409, { error: r.error }) : json(res, 200, { ok: true })
}

const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

/** Only this page may post: same origin, JSON body (a form from another site can do neither). */
function isTrusted(req) {
  const allowed = [`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]
  const host = `http://${req.headers.host ?? ''}`
  const origin = req.headers.origin
  return allowed.includes(host) && origin !== undefined && allowed.includes(origin) && /^application\/json\b/.test(req.headers['content-type'] ?? '')
}

function body(req, max = 256_000) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', c => {
      size += c.length
      if (size > max) reject(new Error('corpo grande demais'))
      else chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function meta() {
  const roles = Object.fromEntries(Object.entries(ROLES).map(([k, r]) => [k, { ...r, byProfile: Object.fromEntries(PROFILES.map(p => [p, defaultsFor(k, p)])) }]))
  return { models: MODELS, efforts: EFFORTS, profiles: PROFILES, flowModes: FLOW_MODES, flowModeLabels: FLOW_MODE_PT, playbooks: PLAYBOOKS, roles, tierWeight: TIER_WEIGHT }
}

/** The chat's last messages: the page shows these and asks for no more. */
const CHAT_SHOWN = 800

function snapshot(sid) {
  const run = readRun(sid)
  const agent = run?.agent ? readAgent(run.agent) : null
  const mirror = run ? readMirror(sid) : { messages: [], acts: [], isBusy: false }
  return {
    // The terminal mirrored into the DMs rides along: the agenX's thoughts on the run, the messages in the chat.
    run: run && { ...run, agenxLog: mirror.acts.slice(-300), agenxBusy: mirror.isBusy },
    isAlive: modAlive(sid),
    agent: agent && { name: agent.name, repo: agent.repo },
    chat: run && (run.revision > 0 || run.search) ? [...readChat(sid), ...mirror.messages].sort((a, b) => a.at - b.at).slice(-CHAT_SHOWN) : [],
    participants: run ? participants(run) : [],
  }
}

const mtimeOf = file => {
  try {
    return statSync(file).mtimeMs
  } catch {
    return 'none'
  }
}

/** Tells the session the person wrote to the agenX (or to an agent that is not working); a warning when it could not. */
async function tellAgenx(sid, text, thread) {
  const sent = await submit(sid, { type: 'chat-note', text, ...(thread ? { thread } : {}) }, { by: 'dashboard', waitMs: 4000 })
  if (!sent.ok) return `a mensagem ficou no chat, mas a sessão não foi avisada: ${sent.error}`
  if (!modAlive(sid)) return 'a mensagem ficou no chat; a sessão está fechada, então o agenX só a vê quando voltar'
  return undefined
}

/**
 * The person writes in the run's chat. In the channel: to the agents they mention (`@Dev`), else to
 * the agenX. In a DM (`thread`): to that agent, read at its next stop while it works; one that is
 * not working is answered by the agenX, which the session is told. `answer` picks an option of an
 * open question instead.
 */
async function postChatMessage(req, res, sid) {
  let input
  try {
    input = JSON.parse(await body(req, 32_000))
  } catch {
    return json(res, 400, { error: 'JSON inválido' })
  }
  const run = readRun(sid)
  if (!run || (run.revision === 0 && !run.search)) return json(res, 404, { error: 'run não encontrada' })
  if (input?.answer) {
    const r = answerAsk(sid, { ref: input.answer.id, key: input.answer.key, by: CHAT_PERSON })
    if (r.error) return json(res, 400, r)
    return json(res, 200, { ok: true, message: r.message })
  }
  const text = String(input?.text ?? '')
  const thread = typeof input?.thread === 'string' && input.thread !== CANAL ? input.thread : CANAL
  if (thread === CANAL) {
    const to = mentions(run, text)
    const r = postChat(sid, { from: CHAT_PERSON, to, text })
    if (r.error) return json(res, 400, r)
    const warning = to.includes(CHAT_AGENX) ? await tellAgenx(sid, r.message.text) : undefined
    return json(res, 200, { ok: true, message: r.message, warning })
  }
  if (thread !== CHAT_AGENX && !agentsOf(run).includes(thread)) return json(res, 400, { error: `${thread} não é um agente desta run` })
  const r = postChat(sid, { from: CHAT_PERSON, to: [thread], text, thread })
  if (r.error) return json(res, 400, r)
  // A working agent reads its DM at its next stop; else the agenX answers for it.
  const relayed = thread === CHAT_AGENX || !isWorking(run, thread)
  const warning = relayed ? await tellAgenx(sid, r.message.text, thread) : undefined
  return json(res, 200, { ok: true, message: r.message, relayed: relayed && thread !== CHAT_AGENX, warning })
}

function stream(req, res, sid) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
  let last = ''
  let sent = null
  // The chat goes whole once, then only its new messages; whole again when it is another run's chat.
  const news = ({ chat, ...rest }) => {
    const before = sent
    sent = { ids: new Set(chat.map(m => m.id)), last: chat.at(-1)?.id }
    if (!before || (before.last !== undefined && !sent.ids.has(before.last))) return { ...rest, chat }
    const chatNew = chat.filter(m => !before.ids.has(m.id))
    return chatNew.length ? { ...rest, chatNew } : rest
  }
  const send = () => {
    let stamp = ''
    try {
      stamp = `${statSync(paths(sid).run).mtimeMs}:${modAlive(sid)}:${mtimeOf(chatFile(sid))}:${mtimeOf(mirrorFile(sid))}`
    } catch {
      stamp = `none:${modAlive(sid)}`
    }
    if (stamp === last) return
    last = stamp
    res.write(`event: run\ndata: ${JSON.stringify(news(snapshot(sid)))}\n\n`)
  }
  send()
  const tick = setInterval(send, 400)
  const ping = setInterval(() => res.write(': ping\n\n'), 15_000)
  const client = { res }
  streams.add(client)
  req.on('close', () => {
    clearInterval(tick)
    clearInterval(ping)
    streams.delete(client)
    lastSeen = Date.now()
  })
}

// ---------------------------------------------------------------- the brain

/** The vault's notes for the Cérebro tab: read anything in it, write only notes, delete only to its trash. */
async function brainApi(req, res, url, path) {
  brain.ensureBrain()
  const answer = r => json(res, r.error ? (r.conflict ? 409 : /não encontrad/.test(r.error) ? 404 : 400) : 200, r)
  if (req.method === 'GET') {
    if (path === '/api/brain/tree') {
      const tree = brain.tree()
      const hubs = Object.fromEntries(tree.filter(n => n.kind === 'folder').map(n => [n.name, brain.repoHub(n.name)]).filter(([, hub]) => hub))
      return json(res, 200, { tree, templates: brain.templates(), hubs, root: brain.BRAIN_DIR })
    }
    if (path === '/api/brain/note') return answer(brain.readNote(url.searchParams.get('path') ?? ''))
    if (path === '/api/brain/search') return json(res, 200, { hits: brain.search(url.searchParams.get('q') ?? '', { scope: url.searchParams.get('scope') || 'all', limit: 30 }) })
    if (path === '/api/brain/graph') return json(res, 200, brain.graph(url.searchParams.get('scope') || 'all'))
    return json(res, 404, { error: 'não encontrado' })
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'método não permitido' })
  if (!isTrusted(req)) return json(res, 403, { error: 'origem não permitida' })
  let input
  try {
    input = JSON.parse(await body(req, 1_100_000))
  } catch {
    return json(res, 400, { error: 'JSON inválido' })
  }
  if (!input || typeof input !== 'object') return json(res, 400, { error: 'JSON inválido' })
  if (path === '/api/brain/note') return answer(brain.writeNote(input.path, input.text, input.mtime))
  if (path === '/api/brain/create') return answer(input.kind === 'folder' ? brain.createFolder(input.path) : brain.createNote(input.path, input.template || null))
  if (path === '/api/brain/rename') return answer(brain.renamePath(input.from, input.to))
  if (path === '/api/brain/trash') return answer(brain.trashPath(input.path))
  return json(res, 404, { error: 'não encontrado' })
}

/** The defaults the gear in the icon bar shows and changes: the profile and the mode of the next tasks. */
async function configApi(req, res) {
  const view = c => ({ profile: c.profile, mode: c.mode === 'auto' || FLOW_MODES.includes(c.mode) ? c.mode : 'auto', searchModel: ['haiku', 'sonnet', 'opus'].includes(c.searchModel) ? c.searchModel : 'haiku' })
  if (req.method === 'GET') return json(res, 200, view(readConfig()))
  if (req.method !== 'POST') return json(res, 405, { error: 'método não permitido' })
  if (!isTrusted(req)) return json(res, 403, { error: 'origem não permitida' })
  const input = await readBody(req)
  if (!input || typeof input !== 'object') return json(res, 400, { error: 'JSON inválido' })
  if (input.profile != null && !PROFILES.includes(input.profile)) return json(res, 400, { error: 'perfil inválido' })
  if (input.mode != null && input.mode !== 'auto' && !FLOW_MODES.includes(input.mode)) return json(res, 400, { error: 'modo inválido' })
  if (input.searchModel != null && !['haiku', 'sonnet', 'opus'].includes(input.searchModel)) return json(res, 400, { error: 'modelo da busca inválido' })
  const { config } = ensureConfig(input.profile ?? undefined, input.mode ?? undefined, input.searchModel ? { searchModel: input.searchModel } : {})
  return json(res, 200, { ok: true, config: view(config) })
}

const server = createServer(async (req, res) => {
  lastSeen = Date.now()
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`)
  const path = url.pathname
  // A page on another name that resolves here (DNS rebinding) reads nothing.
  if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(req.headers.host ?? '')) return json(res, 403, { error: 'host não permitido' })
  try {
    if (req.method === 'GET' && STATIC[path]) {
      const file = join(DIR, STATIC[path])
      res.writeHead(200, { 'content-type': TYPES[extname(file)], 'cache-control': 'no-store' })
      return res.end(readFileSync(file))
    }
    if (req.method === 'GET' && path === '/quotes.js') {
      res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'no-store' })
      return res.end(QUOTES)
    }
    if (req.method === 'GET' && path === '/api/health') return json(res, 200, { app: 'agenx', pid: process.pid, port: PORT })
    if (req.method === 'GET' && path === '/api/meta') return json(res, 200, meta())
    if (path === '/api/config') return configApi(req, res)
    if (req.method === 'GET' && path === '/api/runs') return json(res, 200, { runs: listRuns() })
    if (req.method === 'GET' && path === '/api/sessions') return json(res, 200, { sessions: currentSessions() })
    if (req.method === 'GET' && path === '/api/sessions/stream') return streamSessions(req, res)
    if (path.startsWith('/api/brain/')) return brainApi(req, res, url, path)
    const ms = path.match(/^\/api\/sessions\/([^/]+)\/(task|open)$/)
    if (ms && req.method === 'POST') {
      const sid = decodeURIComponent(ms[1])
      if (!SESSION.test(sid)) return json(res, 400, { error: 'sessão inválida' })
      if (!isTrusted(req)) return json(res, 403, { error: 'origem não permitida' })
      return ms[2] === 'task' ? postTask(req, res, sid) : postOpen(res, sid)
    }
    const m = path.match(/^\/api\/runs\/([^/]+)(\/stream|\/commands|\/chat|\/team)?$/)
    if (m) {
      const sid = decodeURIComponent(m[1])
      if (!SESSION.test(sid)) return json(res, 400, { error: 'sessão inválida' })
      if (req.method === 'GET' && !m[2]) return json(res, 200, snapshot(sid))
      if (req.method === 'GET' && m[2] === '/stream') return stream(req, res, sid)
      if (req.method === 'GET' && m[2] === '/team') return json(res, 200, teamFor(sid, readRun(sid)))
      if (req.method === 'POST' && m[2] === '/chat') {
        if (!isTrusted(req)) return json(res, 403, { error: 'origem não permitida' })
        return postChatMessage(req, res, sid)
      }
      if (req.method === 'POST' && m[2] === '/commands') {
        if (!isTrusted(req)) return json(res, 403, { error: 'origem não permitida' })
        let cmd
        try {
          cmd = JSON.parse(await body(req))
        } catch {
          return json(res, 400, { error: 'JSON inválido' })
        }
        if (!cmd || !(ALLOWED.has(cmd.type) || cmd.type === 'save-agent-default')) return json(res, 400, { error: `comando não permitido: ${cmd?.type}` })
        const current = readRun(sid)
        if (!current) return json(res, 404, { error: 'run não encontrada' })
        const { id: _id, by: _by, at: _at, ...clean } = cmd
        // A model/effort saved as the agent's default: its note changes here, then the run follows.
        if (clean.type === 'save-agent-default') {
          const saved = saveAgentDefault(current, String(clean.stepId ?? ''))
          if (saved.error) return json(res, 409, { error: saved.error })
          const r = await submit(sid, saved.command, { by: 'dashboard', waitMs: 4000 })
          return json(res, r.ok ? 200 : 409, { ok: r.ok, error: r.error, run: r.run, text: saved.text, isAlive: modAlive(sid) })
        }
        // The agent a step is given by name: the brain's note (or the plan's proposal) becomes the step's agent.
        const named = clean.type === 'edit-step' ? clean.patch?.agentName : clean.type === 'add-step' ? clean.step?.agentName : undefined
        if (named !== undefined) {
          const found = resolveStepAgent(sid, current, named)
          if (found.error) return json(res, 409, { error: found.error })
          if (clean.type === 'edit-step') {
            const { agentName: _n, ...patch } = clean.patch
            clean.patch = { ...patch, agent: found.agent, role: found.role }
          } else {
            const { agentName: _n, ...step } = clean.step
            clean.step = { ...step, agent: found.agent, role: found.role, mode: 'agent' }
          }
        }
        const r = await submit(sid, clean, { by: 'dashboard', waitMs: 4000 })
        // An approval writes the agents the plan proposed, as the CLI does on `approve`.
        if (r.ok && clean.type === 'approve') {
          try {
            createApprovedAgents(r.run)
          } catch {}
        }
        return json(res, r.ok ? 200 : 409, { ok: r.ok, error: r.error, run: r.run, isAlive: modAlive(sid) })
      }
    }
    json(res, 404, { error: 'não encontrado' })
  } catch (err) {
    json(res, 500, { error: String(err?.message ?? err) })
  }
})

server.on('error', err => {
  console.error(`agenx dashboard: ${err.message}`)
  process.exit(1)
})

server.listen(PORT, '127.0.0.1', () => {
  try {
    writeJsonAtomic(join(HOME, 'server.json'), { pid: process.pid, port: PORT, startedAt: Date.now() })
  } catch {}
  console.log(`agenx dashboard em http://127.0.0.1:${PORT}`)
})

// A browser may try `localhost` on IPv6 first: answer on ::1 too, where the machine has it.
const server6 = createServer((req, res) => server.emit('request', req, res))
server6.on('error', () => {})
// A client that was busy for a few seconds finds its connection still open.
for (const s of [server, server6]) s.keepAliveTimeout = 65_000
server6.listen(PORT, '::1')

// Goes away by itself once nobody has looked for a while and no Claude Code session is open.
setInterval(() => {
  const isQuiet = streams.size === 0 && sessionStreams.size === 0 && Date.now() - lastSeen > IDLE_MS
  if (isQuiet && !listRuns().some(r => r.isAlive) && !listSessions().some(s => s.isAlive)) process.exit(0)
}, 60_000).unref()
