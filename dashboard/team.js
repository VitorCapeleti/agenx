// The session's team, OpenBot style: a list of conversations (the run's channel, the agenX and a
// DM per agent) and the conversation itself, with the plan, the waves and the talk between agents
// in rows that open and close, questions with options, and what each agent is doing right now.

import { agenxCanvas } from './agenx.js'
import { botSvg, teamColors } from './bots.js'
import { el, patchChildren } from './dom.js'
import { blocks } from './markdown.js'

const $ = id => document.getElementById(id)

const AGENX = 'agenX'
const PERSON = 'Você'
const CANAL = 'canal'
const TIER_VAR = { haiku: 'var(--haiku)', sonnet: 'var(--sonnet)', opus: 'var(--opus)' }
const ROLE_TAG = {
  'builder-simple': 'Builder',
  builder: 'Builder',
  'builder-complex': 'Builder+',
  fixer: 'Fixer',
  checker: 'Checker',
  'checker-critical': 'Crítico',
  scout: 'Scout',
  researcher: 'Pesquisa',
  planner: 'Planner',
  docs: 'Docs',
}
const STEP_TEXT = { pending: 'na fila', running: 'trabalhando', done: 'concluída', failed: 'falhou', skipped: 'pulada' }
const time = ms => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
const threadOf = m => (typeof m.thread === 'string' && m.thread ? m.thread : CANAL)
const isDone = s => s.status === 'done' || s.status === 'skipped' || s.status === 'failed'

/** Items a conversation opens with, and how many more each scroll to its top brings. */
const PAGE = 60

const T = {
  sid: '',
  run: null,
  messages: [],
  participants: [],
  isAlive: false,
  isVisible: false,
  thread: CANAL,
  filter: 'all',
  seen: {},
  divider: {},
  open: {},
  drawn: '',
  listDrawn: '',
  pending: 0,
  lastCount: 0,
  /** How many of the conversation's items are on the page; older ones come as the person scrolls up. */
  shown: PAGE,
  hiddenCount: 0,
  isPaging: false,
  toast: () => {},
  onApprove: () => {},
  onShowFlow: () => {},
  query: null,
  pick: 0,
}

// ------------------------------------------------------------ the team: who is who

/** The run's brain agents, in plan order. */
/** The search before the plan, as a step of the Scout: its DM shows the actions like any agent's. */
export const SCOUT = 'Scout'
function searchStep(run) {
  const q = run?.search
  if (!q) return null
  return { id: 'busca', title: 'Mapear o repositório', role: 'scout', mode: 'agent', wave: 0, agentType: 'Explore', model: q.model, effort: q.effort, status: q.status === 'cancelled' ? 'failed' : q.status, agent: { name: SCOUT }, log: q.log ?? [], activity: q.activity, startedAt: q.startedAt, endedAt: q.endedAt, note: q.note, usage: q.usage, dependsOn: [] }
}
const allSteps = run => [searchStep(run), ...(run?.steps ?? [])].filter(Boolean)
const agentsOf = run => [...new Set(allSteps(run).map(s => s.agent?.name).filter(Boolean))]
const isAgent = name => name !== AGENX && name !== PERSON

/** The step an agent is on: running, else the last that started, else its first. */
function stepOf(run, name) {
  const steps = allSteps(run).filter(s => (s.agent?.name ?? s.id) === name)
  return steps.find(s => s.status === 'running') ?? [...steps].reverse().find(s => s.startedAt) ?? steps[0] ?? null
}

/** A step's face in the chat: its brain agent's name, else its id. */
const nameOfStep = s => s.agent?.name ?? s.id

let hues = {}
let huesKey = ''
function huesFor(run) {
  const names = allSteps(run).filter(s => s.mode !== 'inline').map(nameOfStep)
  const key = names.join('|')
  if (key !== huesKey) {
    huesKey = key
    hues = teamColors([...new Set(names)])
  }
  return hues
}

/** The coordinator's mood in its face: working while a step runs, looking at you while the plan waits. */
function coordState(run) {
  if (run?.status === 'awaiting_approval') return 'wait'
  if (allSteps(run).some(s => s.status === 'running')) return 'work'
  if (run?.status === 'done') return 'done'
  return 'idle'
}

/** Builds an element from an SVG string (the agents' mascots are inline, so they blink, float and wave). */
function svgEl(text) {
  const t = document.createElement('template')
  t.innerHTML = text.trim()
  return t.content.firstElementChild
}

/** An agent's own mascot (built from its name; no two agents of a run share a colour), or the coordinator's face. */
export function face(name, size = 34, run = T.run) {
  if (name === AGENX) return el('span', { class: 'coord-face', style: `--s:${size}px`, 'aria-hidden': 'true' }, agenxCanvas('uhead', { state: coordState(run) }))
  if (name === PERSON) return el('span', { class: 'person-face', style: `--s:${size}px`, 'aria-hidden': 'true' }, 'EU')
  const svg = svgEl(botSvg(name, huesFor(run)[name]))
  svg.__atom = `${name}:${huesFor(run)[name]}:${size}`
  svg.classList.add('mascot')
  svg.style.setProperty('--s', `${size}px`)
  return svg
}

/** Up to four faces in one square: the channel's avatar. */
function stack(names, size = 46) {
  return el('span', { class: 'face-stack', style: `--s:${size}px` }, names.slice(0, 4).map(n => face(n, Math.round(size * 0.6))))
}

function tierChip(step) {
  if (!step || step.mode === 'inline') return null
  return el('span', { class: 'tier-chip', style: `--tier:${TIER_VAR[step.model]}` }, `${step.model}/${step.effort}`)
}

/** Where an agent is: working (and on what), waiting on the person, in the queue, done. */
function stateOf(name) {
  const step = stepOf(T.run, name)
  if (!step) return { kind: 'idle', text: 'sem etapa nesta run' }
  const asking = openAsks().some(m => m.from === name)
  if (step.status === 'running') return asking ? { kind: 'wait', text: 'esperando você' } : { kind: 'work', text: step.activity?.text ?? 'trabalhando' }
  if (step.status === 'pending') return { kind: 'queue', text: `na fila · onda ${step.wave}` }
  if (step.status === 'failed') return { kind: 'fail', text: 'falhou' }
  return { kind: 'done', text: 'concluído' }
}

// ------------------------------------------------------------ read and unread

const seenKey = () => `agenx.seen.${T.sid}`

function loadSeen() {
  try {
    T.seen = JSON.parse(localStorage.getItem(seenKey()) ?? 'null') ?? null
  } catch {
    T.seen = null
  }
  // First time this session is opened here: what is already there counts as read, once the
  // run's first snapshot brings it (seedSeen).
  T.needsSeed = !T.seen
  if (!T.seen) T.seen = {}
}

function seedSeen() {
  if (!T.needsSeed) return
  T.needsSeed = false
  for (const m of T.messages) T.seen[threadOf(m)] = Math.max(T.seen[threadOf(m)] ?? 0, m.at)
  T.divider[CANAL] = T.seen[CANAL] ?? 0
  saveSeen()
}

function saveSeen() {
  try {
    localStorage.setItem(seenKey(), JSON.stringify(T.seen))
  } catch {}
}

const inThread = thread => T.messages.filter(m => threadOf(m) === thread)
const unreadIn = thread => inThread(thread).filter(m => m.from !== PERSON && m.at > (T.seen[thread] ?? 0) && !m.answer).length

/** Unread messages in every conversation: the Equipe tab's badge. */
export function unreadTotal() {
  return threads().reduce((n, t) => n + unreadIn(t), 0)
}

function markSeen() {
  if (!T.isVisible || document.hidden) return
  const last = inThread(T.thread).at(-1)
  if (last && last.at > (T.seen[T.thread] ?? 0)) {
    T.seen[T.thread] = last.at
    saveSeen()
  }
}

const threads = () => [CANAL, AGENX, ...agentsOf(T.run)]

// ------------------------------------------------------------ questions

const answerOf = id => T.messages.find(m => m.answer?.ref === id) ?? null
const openAsks = () => T.messages.filter(m => m.ask && !answerOf(m.id) && Date.now() <= m.ask.deadline)

function countdown(deadline) {
  const s = Math.max(0, Math.round((deadline - Date.now()) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function ring(m) {
  const total = Math.max(1, m.ask.deadline - m.at)
  const left = Math.max(0, m.ask.deadline - Date.now()) / total
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 36 36')
  svg.setAttribute('class', 'ask-ring')
  svg.innerHTML = `<circle cx="18" cy="18" r="15" fill="none" stroke="var(--border)" stroke-width="4"/><circle class="ask-ring-v" cx="18" cy="18" r="15" fill="none" stroke="var(--warn)" stroke-width="4" stroke-linecap="round" stroke-dasharray="94.25" stroke-dashoffset="${(94.25 * (1 - left)).toFixed(2)}" transform="rotate(-90 18 18)"/>`
  return svg
}

async function answer(m, key) {
  try {
    const r = await fetch(`/api/runs/${encodeURIComponent(T.sid)}/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ answer: { id: m.id, key } }) })
    const b = await r.json()
    if (!b.ok) return T.toast(b.error ?? 'Não deu para responder', true)
    T.messages = [...T.messages, b.message]
    draw(true)
    T.toast(`Resposta enviada: ${b.message.text}`)
  } catch (err) {
    T.toast(`Sem conexão com o dashboard: ${err.message}`, true)
  }
}

function askCard(m) {
  const reply = answerOf(m.id)
  const isOpen = !reply && Date.now() <= m.ask.deadline
  const chosen = reply ? reply.answer.key : isOpen ? null : m.ask.default
  const foot = isOpen
    ? el('div', { class: 'ask-foot' }, ring(m), el('span', {}, `${m.from} está esperando · segue com `, el('b', {}, m.ask.default), ' em ', el('b', { class: 'ask-cd', 'data-deadline': m.ask.deadline }, countdown(m.ask.deadline))))
    : reply
      ? el('div', { class: 'ask-foot' }, `✓ Respondida por ${reply.from === PERSON ? 'você' : reply.from} às ${time(reply.at)}`)
      : el('div', { class: 'ask-foot' }, `Sem resposta no prazo: ${m.from} seguiu com a opção ${m.ask.default}`)
  return el(
    'div',
    { class: 'tm-row' },
    face(m.from),
    el(
      'div',
      { class: `ask-card${isOpen ? ' is-open' : ''}` },
      el('div', { class: 'tm-by' }, el('strong', {}, `${m.from} pergunta para você`), el('time', {}, time(m.at))),
      el('h4', {}, m.text),
      m.ask.options.map(o =>
        el(
          'button',
          {
            type: 'button',
            class: `ask-opt${o.key === m.ask.default ? ' is-default' : ''}${o.key === chosen ? ' is-chosen' : ''}`,
            disabled: !isOpen,
            onclick: () => answer(m, o.key),
          },
          el('span', { class: 'ask-key' }, o.key),
          el('span', { class: 'ask-text' }, o.text),
          o.key === m.ask.default ? el('span', { class: 'ask-def' }, 'padrão') : null,
        ),
      ),
      foot,
    ),
  )
}

// ------------------------------------------------------------ the conversation's items

/** The text with each `@participant` marked, longest names first. */
function body(text) {
  const names = T.participants.filter(n => n !== PERSON).sort((a, b) => b.length - a.length)
  if (!names.length) return [text]
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`@(${names.map(esc).join('|')})(?=$|[\\s.,;:!?)])`, 'giu')
  const out = []
  let last = 0
  for (const m of text.matchAll(re)) {
    out.push(text.slice(last, m.index))
    out.push(el('span', { class: 'tm-mention' }, m[0]))
    last = m.index + m[0].length
  }
  out.push(text.slice(last))
  return out
}

function bubble(m, small = false) {
  if (m.from === PERSON) return el('div', { class: 'tm-mine' }, el('div', { class: 'tm-text' }, body(m.text)), el('time', {}, time(m.at)))
  const step = isAgent(m.from) ? stepOf(T.run, m.from) : null
  const to = m.to.filter(n => n !== PERSON)
  return el(
    'div',
    { class: `tm-row${small ? ' is-small' : ''}` },
    face(m.from, small ? 26 : 34),
    el(
      'div',
      { class: `tm-bubble${m.from === AGENX ? ' is-agenx' : ''}` },
      el('div', { class: 'tm-by' }, el('strong', {}, m.from), small ? null : tierChip(step), to.length && threadOf(m) === CANAL ? el('span', { class: 'tm-to' }, `→ ${to.join(', ')}`) : null, el('time', {}, time(m.at))),
      // What came from the terminal keeps its formatting.
      m.mirror ? el('div', { class: 'tm-text md' }, blocks(m.text)) : el('div', { class: 'tm-text' }, body(m.text)),
    ),
  )
}

/** A row that opens and closes, remembering it across redraws. */
function fold(key, isOpenByDefault, summary, content) {
  const isOpen = T.open[key] ?? isOpenByDefault
  // Only a click counts as the person's choice; a row that opened by itself also closes by itself.
  const remember = e => (T.open[key] = !e.currentTarget.parentNode.open)
  return el('details', { class: 'tm-fold', open: isOpen }, el('summary', { onclick: remember }, el('span', { class: 'chev', 'aria-hidden': 'true' }, '›'), summary), content)
}

function stepRow(s) {
  const name = s.mode === 'inline' ? AGENX : nameOfStep(s)
  const span = s.startedAt && s.endedAt ? ` · ${Math.max(1, Math.round((s.endedAt - s.startedAt) / 1000))} s` : ''
  return el(
    'div',
    { class: 'tm-step' },
    face(name, 22),
    el('span', { class: 'tm-step-title' }, s.title, s.agent ? el('span', { class: 'muted' }, ` · ${s.agent.name}`) : null),
    tierChip(s),
    el('span', { class: `tst tst-${s.status}` }, `${STEP_TEXT[s.status] ?? s.status}${s.status === 'done' || s.status === 'failed' ? span : ''}`),
  )
}

/** The search phase in the channel: who searched, on which model, and what it found. */
function searchItem(run) {
  const s = searchStep(run)
  const q = run.search
  const label = q.status === 'running' ? 'buscando' : q.status === 'done' ? 'pronta' : q.status === 'cancelled' ? 'refazendo' : 'falhou'
  return fold(
    `search:${q.startedAt}`,
    q.status === 'running' || run.revision === 0,
    [el('b', {}, 'Busca'), ` · antes do plano · ${label}`, q.status === 'running' ? el('span', { class: 'typing', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')) : null],
    el(
      'div',
      { class: 'tm-plan tm-search' },
      el('div', { class: 'tm-steps' }, stepRow(s)),
      q.note ? el('div', { class: 'tm-step-note muted' }, q.note) : null,
      q.status === 'running' && q.activity ? el('div', { class: 'tm-step-note muted' }, `agora: ${q.activity.text}`) : null,
    ),
  )
}

function planItem(run) {
  const steps = run.steps
  const waves = [...new Set(steps.map(s => s.wave))].sort((a, b) => a - b)
  const done = steps.filter(isDone).length
  const status = run.status === 'awaiting_approval' ? 'aguardando aprovação' : run.status === 'done' ? 'concluído' : run.status === 'failed' ? 'falhou' : run.status === 'cancelled' ? 'cancelado' : `${done}/${steps.length}`
  return fold(
    `plan:${run.revision}`,
    true,
    [el('b', {}, 'Plano'), ` · ${waves.length} ${waves.length === 1 ? 'onda' : 'ondas'} · ${steps.length} ${steps.length === 1 ? 'etapa' : 'etapas'} · ${status}`],
    el(
      'div',
      { class: 'tm-plan' },
      el('div', { class: 'tm-plan-head' }, el('b', {}, run.goal), el('div', { class: 'tm-bar' }, el('i', { style: `width:${steps.length ? Math.round((done / steps.length) * 100) : 0}%` })), el('span', { class: 'muted' }, `${done}/${steps.length}`)),
      el('div', { class: 'tm-steps' }, steps.map(stepRow)),
    ),
  )
}

/** One finished wave: its agent steps, how many ended well, how long it took. */
function waveItem(wave, steps) {
  const ok = steps.filter(s => s.status === 'done').length
  const bad = steps.filter(s => s.status === 'failed').length
  const start = Math.min(...steps.map(s => s.startedAt ?? Infinity))
  const end = Math.max(...steps.map(s => s.endedAt ?? 0))
  const secs = Number.isFinite(start) && end > start ? Math.round((end - start) / 1000) : null
  return fold(
    `wave:${wave}`,
    false,
    [
      el('b', {}, `Onda ${wave} · ${steps.length} ${steps.length === 1 ? 'subagente executado' : 'subagentes executados'}`),
      ok ? el('span', { class: 'chip-ok' }, `${ok} ${ok === 1 ? 'concluído' : 'concluídos'}`) : null,
      bad ? el('span', { class: 'chip-bad' }, `${bad} ${bad === 1 ? 'falhou' : 'falharam'}`) : null,
      secs !== null ? el('span', { class: 'muted' }, secs >= 60 ? `${Math.round(secs / 60)} min` : `${secs} s`) : null,
    ],
    el('div', { class: 'tm-plan tm-wave' }, el('div', { class: 'tm-steps' }, steps.map(s => [stepRow(s), s.note ? el('div', { class: 'tm-step-note muted' }, s.note) : null]))),
  )
}

/** Agents talking among themselves (to agents only): two or more in a row fold into one row. */
const isBetweenAgents = m => isAgent(m.from) && !m.ask && !m.answer && m.to.length > 0 && m.to.every(isAgent)

function talkItem(group, hasNew) {
  const who = [...new Set(group.flatMap(m => [m.from, ...m.to]))].filter(isAgent)
  return fold(
    `talk:${group[0].id}`,
    hasNew,
    [el('b', {}, `${group.length} mensagens`), ' entre ', stack(who, 22), ` ${who.length} agentes · ${time(group[0].at)}`],
    el('div', { class: 'tm-inner' }, group.map(m => bubble(m, true))),
  )
}

/** Every action an agent took in this run (its tool calls), oldest first, with the step it was on. */
/** The agenX's actions in the session (the terminal, mirrored): its thoughts in its DM. */
function agenxActs() {
  return (T.run?.agenxLog ?? []).map(l => ({ ...l, step: null }))
}

function actionsOf(name) {
  return allSteps(T.run)
    .filter(s => s.agent?.name === name)
    .flatMap(s => (s.log ?? []).map(l => ({ ...l, step: s })))
    .sort((a, b) => a.at - b.at)
}

/** A run of actions with no message between them: the agent thinking out loud. Open while it goes on. */
function thoughtItem(name, key, group, isLive) {
  const first = group[0]
  const last = group.at(-1)
  const span = first.at === last.at ? time(first.at) : `${time(first.at)}–${time(last.at)}`
  return el(
    'div',
    { class: `tm-row tm-think${isLive ? ' is-live' : ''}` },
    face(name, 34),
    fold(
      `think:${name}:${key}`,
      isLive,
      [el('b', {}, isLive ? 'pensando…' : 'pensou'), ` · ${group.length} ${group.length === 1 ? 'ação' : 'ações'} · ${span}`, isLive ? el('span', { class: 'typing', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')) : null],
      el(
        'div',
        { class: 'tm-thoughts' },
        group.map((l, i) => el('div', { class: `tm-thought${isLive && i === group.length - 1 ? ' is-now' : ''}` }, el('time', {}, time(l.at)), el('span', {}, l.text))),
        first.step && last.step && first.step.id === last.step.id ? el('div', { class: 'tm-thought-step muted' }, `na etapa ${first.step.title}`) : null,
      ),
    ),
  )
}

/** What a message looks like besides its own text: redrawn only when this changes. */
function messageSig(m) {
  const step = isAgent(m.from) && m.from !== PERSON ? stepOf(T.run, m.from) : null
  const who = m.from === AGENX ? coordState(T.run) : `${step?.model}/${step?.effort}/${step?.mode}:${huesFor(T.run)[m.from]}`
  const ask = m.ask ? `${answerOf(m.id)?.id ?? ''}:${Date.now() <= m.ask.deadline}` : ''
  return `${who}|${ask}|${T.participants.join(',')}`
}
/** What a step's row shows (not its log, which grows with every action). */
const stepsSig = steps => JSON.stringify(steps.map(s => [s.id, s.title, s.status, s.mode, s.model, s.effort, s.startedAt, s.endedAt, s.note, nameOfStep(s), huesFor(T.run)[nameOfStep(s)]])) + coordState(T.run)
const messageItem = m => ({ key: `m:${m.id}`, sig: messageSig(m), at: m.at, msg: m, node: () => (m.ask ? askCard(m) : bubble(m)) })

/** An agent's DM: the person's and its messages, with its actions between them as its thoughts. */
function dmItems(name) {
  const msgs = inThread(name).filter(m => !m.answer).map(messageItem)
  const acts = isAgent(name) ? actionsOf(name) : name === AGENX ? agenxActs() : []
  const out = []
  let i = 0
  let j = 0
  while (i < msgs.length || j < acts.length) {
    if (j >= acts.length || (i < msgs.length && msgs[i].at <= acts[j].at)) {
      out.push(msgs[i++])
      continue
    }
    const group = []
    while (j < acts.length && (i >= msgs.length || acts[j].at < msgs[i].at)) group.push(acts[j++])
    const isLast = i >= msgs.length && j >= acts.length
    const tail = group.at(-1)
    const isLive = isLast && (tail.step ? tail.step.status === 'running' : Boolean(T.run?.agenxBusy))
    // Between which messages it stands, not its first action: old actions leave the log as new ones come.
    const key = `think:${i ? msgs[i - 1].key : 'start'}`
    out.push({ key, sig: `${group[0].at}:${tail.at}:${group.length}:${isLive}`, at: group[0].at, node: () => thoughtItem(name, key, group, isLive) })
  }
  return out
}

function dayLine(at, prev) {
  const d = new Date(at)
  const isToday = d.toDateString() === new Date().toDateString()
  if (prev && new Date(prev).toDateString() === d.toDateString() && at - prev < 60 * 60_000) return null
  return el('div', { class: 'tm-day' }, `${isToday ? 'Hoje' : d.toLocaleDateString('pt-BR')} ${time(at)}`)
}

/** The channel: messages, the plan, finished waves and the agents' talk, in time order. */
function canalItems() {
  const run = T.run
  const since = T.divider[CANAL] ?? Infinity
  const out = []
  if (run?.search) out.push({ key: 'search', at: run.search.startedAt ?? 0, node: () => searchItem(run) })
  if (run && run.revision > 0) out.push({ key: `plan:${run.revision}`, sig: `${run.status}:${run.goal}:${stepsSig(run.steps)}`, at: run.createdAt ?? 0, node: () => planItem(run) })
  const waves = [...new Set((run?.steps ?? []).map(s => s.wave))].sort((a, b) => a - b)
  for (const w of waves) {
    const steps = run.steps.filter(s => s.wave === w && s.mode !== 'inline')
    if (steps.length && run.steps.filter(s => s.wave === w).every(isDone) && steps.some(s => s.startedAt)) {
      out.push({ key: `wave:${w}`, sig: stepsSig(steps), at: Math.max(...steps.map(s => s.endedAt ?? 0)), node: () => waveItem(w, steps) })
    }
  }
  const msgs = inThread(CANAL).filter(m => !m.answer)
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i]
    if (isBetweenAgents(m)) {
      let j = i
      while (j + 1 < msgs.length && isBetweenAgents(msgs[j + 1])) j++
      if (j > i) {
        const group = msgs.slice(i, j + 1)
        const hasNew = group.some(g => g.at > since)
        out.push({ key: `talk:${m.id}`, sig: `${group.length}:${hasNew}:${messageSig(m)}`, at: m.at, msg: m, node: () => talkItem(group, hasNew) })
        i = j
        continue
      }
    }
    out.push(messageItem(m))
  }
  return out.sort((a, b) => a.at - b.at)
}

/** What is going on now: each working agent's line, and the current wave's answers. */
function liveArea(only) {
  const run = T.run
  if (run && run.revision === 0 && run.search?.status === 'running' && (!only || only === SCOUT)) {
    return [el('div', { class: 'tm-live' }, face(SCOUT, 30), el('span', {}, el('b', {}, SCOUT), ` ${run.search.activity?.text ?? 'mapeando o repositório'}`), el('span', { class: 'typing', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')))]
  }
  if (!run || !['approved', 'running', 'paused'].includes(run.status)) return []
  const waves = [...new Set(run.steps.map(s => s.wave))].sort((a, b) => a - b)
  const wave = waves.find(w => run.steps.some(s => s.wave === w && !isDone(s)))
  if (wave === undefined) return []
  const steps = run.steps.filter(s => s.wave === wave && (!only || nameOfStep(s) === only))
  const out = []
  for (const s of steps.filter(x => x.status === 'running')) {
    const name = s.mode === 'inline' ? AGENX : nameOfStep(s)
    const state = isAgent(name) ? stateOf(name) : { kind: 'work', text: s.title }
    out.push(
      el(
        'div',
        { class: 'tm-live' },
        face(name, 30),
        el('span', {}, el('b', {}, name), ` ${state.text}`),
        state.kind === 'work' ? el('span', { class: 'typing', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')) : null,
      ),
    )
  }
  if (only) return out
  const done = steps.filter(isDone).length
  out.push(
    el(
      'div',
      { class: 'tm-waiting' },
      el('div', { class: 'tm-waiting-head' }, done < steps.length ? el('span', { class: 'spin' }) : '✓', ` Onda ${wave} · aguardando respostas`, el('span', {}, `${done}/${steps.length}`)),
      steps.map(s => {
        const name = s.mode === 'inline' ? AGENX : nameOfStep(s)
        const st = isAgent(name) ? stateOf(name) : { kind: s.status === 'running' ? 'work' : 'queue', text: STEP_TEXT[s.status] }
        const label = st.kind === 'work' ? 'Trabalhando' : st.kind === 'wait' ? 'esperando você' : st.kind === 'done' ? 'Concluído' : st.kind === 'fail' ? 'Falhou' : 'Na fila'
        return el('div', { class: 'tm-waiting-row' }, face(name, 22), el('span', {}, name), el('em', { class: `is-${st.kind}` }, label, st.kind === 'work' || st.kind === 'wait' ? el('span', { class: 'spin' }) : null))
      }),
    ),
  )
  return out
}

// ------------------------------------------------------------ the list of conversations

function preview(thread) {
  const last = inThread(thread).at(-1)
  if (thread === CANAL) return last ? { text: `${last.from === PERSON ? 'Você' : last.from}: ${last.text}`, at: last.at } : { text: 'O canal da run: o time e o agenX', at: 0 }
  if (thread === AGENX) return last ? { text: last.text, at: last.at } : { text: 'Coordena o time: abre e fecha as ondas', at: 0 }
  const state = stateOf(thread)
  const step = stepOf(T.run, thread)
  if (last && (state.kind !== 'work' || last.at > (step?.activity?.at ?? 0))) return { text: last.text, at: last.at }
  return { text: state.text.charAt(0).toUpperCase() + state.text.slice(1), at: step?.activity?.at ?? step?.endedAt ?? step?.startedAt ?? 0 }
}

function conv(thread) {
  const unread = thread === T.thread && T.isVisible ? 0 : unreadIn(thread)
  const p = preview(thread)
  const isAgentThread = thread !== CANAL && thread !== AGENX
  const step = isAgentThread ? stepOf(T.run, thread) : null
  const avatar = thread === CANAL ? stack(agentsOf(T.run).length ? agentsOf(T.run) : [AGENX]) : face(thread, 46)
  const tag = thread === CANAL ? `${agentsOf(T.run).length + 2} participantes` : thread === AGENX ? 'Coordenador' : ROLE_TAG[step?.role] ?? step?.role ?? 'Agente'
  return el(
    'button',
    { key: `conv:${thread}`, type: 'button', class: `tconv${thread === T.thread ? ' on' : ''}`, onclick: () => select(thread), 'aria-current': thread === T.thread ? 'true' : 'false' },
    el('span', { class: 'tconv-av' }, avatar, isAgentThread ? el('span', { class: `tdot is-${stateOf(thread).kind}`, title: stateOf(thread).text }) : null),
    el(
      'span',
      { class: 'tconv-main' },
      el('span', { class: 'tconv-name' }, el('b', {}, thread === CANAL ? 'Canal da run' : thread), el('span', { class: 'tag' }, tag)),
      el('span', { class: 'tconv-prev' }, p.text),
    ),
    el('span', { class: 'tconv-side' }, el('span', {}, p.at ? time(p.at) : ''), tierChip(step), unread ? el('span', { class: 'badge' }, String(unread)) : null),
  )
}

function drawList() {
  const list = $('team-convs')
  const keep = t => T.filter === 'all' || unreadIn(t) > 0 || t === T.thread
  const agents = agentsOf(T.run)
  const total = unreadTotal()
  $('team-unread-count').textContent = total ? String(total) : ''
  $('team-unread-count').hidden = !total
  $('team-filter-all').classList.toggle('on', T.filter === 'all')
  $('team-filter-unread').classList.toggle('on', T.filter === 'unread')
  patchChildren(
    list,
    [
      el('div', { class: 'tgroup' }, el('span', {}, 'Esta sessão')),
      ...[CANAL, AGENX].filter(keep).map(conv),
      agents.length ? el('div', { class: 'tgroup' }, el('span', {}, 'Agentes da run'), el('span', {}, 'DM')) : null,
      ...agents.filter(keep).map(conv),
      agents.length ? null : el('p', { class: 'muted small tlist-note' }, 'Nenhuma etapa desta run roda como agente do cérebro: as DMs aparecem quando o plano tiver agentes.'),
    ].filter(Boolean),
  )
}

// ------------------------------------------------------------ the conversation

function head() {
  const t = T.thread
  const run = T.run
  if (t === CANAL) {
    const waves = [...new Set((run?.steps ?? []).map(s => s.wave))].sort((a, b) => a - b)
    const at = waves.findIndex(w => run.steps.some(s => s.wave === w && !isDone(s)))
    const agents = agentsOf(run)
    return [
      stack(agents.length ? agents : [AGENX], 40),
      el('div', {}, el('div', { class: 'thead-who' }, 'Canal da run'), el('div', { class: 'thead-sub' }, [PERSON, AGENX, ...agents].join(', '), ' · @nome fala com um agente; sem menção, com o agenX')),
      el('span', { class: 'pill pill-muted thead-pill' }, run?.revision === 0 && run?.search ? (run.search.status === 'done' ? 'busca pronta' : 'buscando') : at >= 0 ? `onda ${at + 1} de ${waves.length}` : run?.status === 'done' ? 'concluída' : `${waves.length} ondas`),
    ]
  }
  if (t === AGENX) return [face(AGENX, 40), el('div', {}, el('div', { class: 'thead-who' }, 'agenX'), el('div', { class: 'thead-sub' }, 'Coordenador · a mensagem chega na sessão do terminal'))]
  const step = stepOf(run, t)
  const st = stateOf(t)
  return [
    face(t, 40),
    el('div', {}, el('div', { class: 'thead-who' }, t, el('span', { class: 'tag' }, ROLE_TAG[step?.role] ?? step?.role ?? 'Agente'), tierChip(step)), el('div', { class: 'thead-sub' }, st.kind === 'work' || st.kind === 'wait' ? `Trabalhando · ${st.text}` : `Não está trabalhando agora (${st.text}): o agenX responde por ele`)),
    el('span', { class: `pill thead-pill is-${st.kind}` }, st.kind === 'work' ? '● trabalhando' : st.kind === 'wait' ? '● esperando você' : st.kind === 'queue' ? 'na fila' : st.kind === 'fail' ? 'falhou' : 'concluído'),
  ]
}

function emptyText() {
  if (T.thread === CANAL) return 'Ninguém falou ainda. Os agentes escrevem aqui enquanto trabalham, e o agenX abre e fecha cada onda.'
  if (T.thread === AGENX) return 'Fale direto com o agenX: a mensagem chega na sessão do terminal.'
  return `Converse direto com ${T.thread}. Enquanto ele trabalha, as ações dele aparecem aqui como pensamentos, e a sua mensagem chega logo depois da ação em que ele está; parado, o agenX responde por ele.`
}

/** Which items go on the page: the newest, and all the person already scrolled up to while they read there. */
function windowOf(items, isFollowing, box) {
  let start = Math.max(0, items.length - T.shown)
  if (!isFollowing && box.dataset.thread === T.thread) {
    const first = items.findIndex(it => it.key === box.dataset.first)
    if (first >= 0) start = Math.min(start, first)
  }
  T.hiddenCount = start
  return items.slice(start)
}

function drawConversation(force) {
  const box = $('team-msgs')
  const all = T.thread === CANAL ? canalItems() : dmItems(T.thread)
  const live = T.thread === CANAL ? liveArea(null) : T.thread === AGENX || actionsOf(T.thread).length ? [] : liveArea(T.thread)
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 60
  const mineLast = inThread(T.thread).at(-1)?.from === PERSON
  const count = inThread(T.thread).length
  const fresh = Math.max(0, count - T.lastCount)
  const isFollowing = !T.isPaging && (force || atBottom || (mineLast && fresh > 0))
  if (box.dataset.thread !== T.thread || box.dataset.sid !== T.sid) box.replaceChildren()
  if (isFollowing) T.shown = PAGE
  const items = windowOf(all, isFollowing, box)
  box.dataset.sid = T.sid
  box.dataset.thread = T.thread
  box.dataset.first = items[0]?.key ?? ''
  const drawn = new Map([...box.children].map(n => [n.__key, n]))
  const since = T.divider[T.thread] ?? Infinity
  const isNew = it => it.msg && it.msg.from !== PERSON && it.at > since
  const nodes = []
  const add = (key, node) => {
    node.__key = key
    nodes.push(node)
  }
  if (T.hiddenCount) add('older', el('button', { type: 'button', class: 'btn btn-small tm-older', onclick: showOlder }, `Mostrar anteriores (${T.hiddenCount})`))
  let prev = 0
  // With its first new message further up, the divider is up there too.
  let isDividerDrawn = all.slice(0, T.hiddenCount).some(isNew)
  for (const it of items) {
    const day = dayLine(it.at, prev)
    if (day) add(`day:${it.key}`, day)
    if (!isDividerDrawn && isNew(it)) {
      add('new', el('div', { class: 'tm-new' }, 'NOVAS'))
      isDividerDrawn = true
    }
    const old = drawn.get(it.key)
    if (old && it.sig !== undefined && old.__sig === it.sig) nodes.push(old)
    else {
      const node = it.node()
      node.__sig = it.sig
      add(it.key, node)
    }
    prev = it.at
  }
  if (!items.length) add('empty', el('p', { class: 'tm-empty muted' }, emptyText()))
  live.forEach((node, i) => add(`live:${i}`, node))
  patchChildren(box, nodes)
  if (isFollowing) {
    box.scrollTop = box.scrollHeight
    T.pending = 0
  } else {
    T.pending += fresh
  }
  T.lastCount = count
  drawJump()
}

/** Brings the previous page of the conversation, keeping what the person reads where it is. */
function showOlder() {
  if (!T.hiddenCount) return
  const box = $('team-msgs')
  const fromEnd = box.scrollHeight - box.scrollTop
  T.shown = box.dataset.first ? (T.thread === CANAL ? canalItems() : dmItems(T.thread)).length - T.hiddenCount + PAGE : PAGE
  box.dataset.first = ''
  T.isPaging = true
  drawConversation(false)
  T.isPaging = false
  box.scrollTop = box.scrollHeight - fromEnd
}

function drawJump() {
  const jump = $('team-jump')
  jump.hidden = T.pending <= 0
  jump.querySelector('span').textContent = `${T.pending} ${T.pending === 1 ? 'nova mensagem' : 'novas mensagens'}`
}

function drawComposer() {
  const t = T.thread
  const input = $('team-input')
  input.placeholder = t === CANAL ? 'Mensagem para o canal — @ para mencionar um agente (Enter envia, Shift+Enter quebra a linha)' : `Mensagem para ${t}`
  const st = t !== CANAL && t !== AGENX ? stateOf(t) : null
  $('team-hint').textContent = st && st.kind !== 'work' && st.kind !== 'wait' ? `${t} não está trabalhando agora: o agenX responde por ele` : ''
}

function drawApproval() {
  const run = T.run
  const bar = $('team-approval')
  bar.hidden = !(run && run.status === 'awaiting_approval' && run.revision > 0)
  if (!bar.hidden) $('team-approval-text').textContent = `O agenX aguarda sua aprovação do plano (rev ${run.revision}).`
}

function draw(force = false) {
  // Off screen there is nothing to draw: coming back to the tab draws it whole.
  if (!T.run || !T.isVisible) return
  const acts = T.thread === AGENX ? `${T.run.agenxLog?.at(-1)?.at}:${T.run.agenxBusy}` : ''
  const key = `${acts}:${T.sid}:${T.thread}:${T.filter}:${T.messages.length}:${T.messages.at(-1)?.id ?? ''}:${T.run.updatedAt}:${T.isVisible}`
  if (!force && key === T.drawn) return
  T.drawn = key
  drawApproval()
  patchChildren($('team-head'), head())
  drawConversation(force)
  drawComposer()
  markSeen()
  drawList()
}

function select(thread) {
  if (thread === T.thread) return
  T.thread = thread
  T.divider[thread] = T.seen[thread] ?? 0
  T.lastCount = 0
  T.pending = 0
  T.shown = PAGE
  draw(true)
  $('team-input').focus()
}

/** Draws the team for the session: the list, the open conversation, the badge. */
export function renderTeam({ sid, run, chat, participants, isAlive, isVisible }) {
  if (sid !== T.sid) {
    T.sid = sid
    T.thread = CANAL
    T.open = {}
    T.divider = {}
    T.drawn = ''
    T.lastCount = 0
    T.pending = 0
    T.shown = PAGE
    T.messages = Array.isArray(chat) ? chat : []
    loadSeen()
    T.divider[CANAL] = T.seen[CANAL] ?? 0
  }
  T.run = run
  if (Array.isArray(chat)) T.messages = chat
  if (Array.isArray(participants)) T.participants = participants
  T.isAlive = isAlive
  const wasVisible = T.isVisible
  T.isVisible = Boolean(isVisible)
  const hasRun = Boolean(run && (run.revision > 0 || run.search))
  $('team-body').hidden = !hasRun
  $('team-empty').hidden = hasRun
  if (!hasRun) return
  seedSeen()
  if (!agentsOf(run).includes(T.thread) && T.thread !== CANAL && T.thread !== AGENX) T.thread = CANAL
  draw(T.isVisible && !wasVisible)
}

// ------------------------------------------------------------ the composer, with @ suggestions

function mentionAt(input) {
  const upto = input.value.slice(0, input.selectionStart)
  const m = /(^|\s)@([\p{L}\p{N} ._-]{0,40})$/u.exec(upto)
  return m ? { start: upto.length - m[2].length - 1, text: m[2] } : null
}

function suggestions() {
  if (!T.query || T.thread !== CANAL) return []
  const q = T.query.text.toLowerCase()
  return T.participants.filter(p => p !== PERSON && p.toLowerCase().startsWith(q))
}

function drawSuggest() {
  const list = $('team-suggest')
  const items = suggestions()
  list.hidden = !items.length
  if (!items.length) return
  T.pick = Math.min(T.pick, items.length - 1)
  list.replaceChildren(
    ...items.map((name, i) =>
      el('li', { role: 'option', 'aria-selected': String(i === T.pick), class: i === T.pick ? 'on' : '', onmousedown: e => (e.preventDefault(), choose(name)) }, face(name, 22), name),
    ),
  )
}

function choose(name) {
  const input = $('team-input')
  if (!T.query) return
  const before = input.value.slice(0, T.query.start)
  const after = input.value.slice(input.selectionStart)
  input.value = `${before}@${name} ${after.replace(/^\s+/, '')}`
  const caret = before.length + name.length + 2
  input.setSelectionRange(caret, caret)
  T.query = null
  drawSuggest()
  input.focus()
}

async function send() {
  const input = $('team-input')
  const text = input.value.trim()
  if (!text || !T.sid) return
  const button = $('team-form').querySelector('button[type=submit]')
  const t = T.thread
  const restore = () => {
    if (!input.value.trim()) input.value = text
    autosize()
  }
  // The box clears at once: telling the session can take a few seconds. It comes back on a failure.
  input.value = ''
  autosize()
  button.disabled = true
  try {
    const r = await fetch(`/api/runs/${encodeURIComponent(T.sid)}/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, thread: t }) })
    const b = await r.json()
    if (!b.ok) {
      restore()
      return T.toast(b.error ?? 'Não deu para enviar', true)
    }
    if (!T.messages.some(m => m.id === b.message.id)) T.messages = [...T.messages, b.message]
    draw(true)
    const note =
      t === CANAL
        ? b.message.to.includes(AGENX)
          ? 'Enviado ao agenX'
          : `Enviado para ${b.message.to.join(', ')}`
        : t === AGENX
          ? 'Enviado ao agenX'
          : b.relayed
            ? `${t} não está trabalhando agora: o agenX responde por ele`
            : `${t} lê no próximo ponto de parada`
    T.toast(b.warning ?? note, Boolean(b.warning))
  } catch (err) {
    restore()
    T.toast(`Sem conexão com o dashboard: ${err.message}`, true)
  } finally {
    button.disabled = false
  }
}

function autosize() {
  const input = $('team-input')
  input.style.height = 'auto'
  input.style.height = `${Math.min(160, input.scrollHeight)}px`
}

/** Wires the Equipe tab once: the composer, the filters, the jump button and the countdowns. */
export function mountTeam({ toast, onApprove, onShowFlow }) {
  T.toast = toast
  T.onApprove = onApprove
  T.onShowFlow = onShowFlow
  const input = $('team-input')
  input.addEventListener('input', () => {
    autosize()
    T.query = mentionAt(input)
    T.pick = 0
    drawSuggest()
  })
  input.addEventListener('keydown', e => {
    const items = suggestions()
    if (items.length && !$('team-suggest').hidden) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        T.pick = (T.pick + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length
        return drawSuggest()
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        return choose(items[T.pick])
      }
      if (e.key === 'Escape') {
        T.query = null
        return drawSuggest()
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void send()
    }
  })
  input.addEventListener('blur', () => setTimeout(() => ((T.query = null), drawSuggest()), 120))
  $('team-form').addEventListener('submit', e => {
    e.preventDefault()
    void send()
  })
  $('team-filter-all').onclick = () => ((T.filter = 'all'), draw(true))
  $('team-filter-unread').onclick = () => ((T.filter = 'unread'), draw(true))
  $('team-jump').onclick = () => {
    const box = $('team-msgs')
    box.scrollTop = box.scrollHeight
    T.pending = 0
    drawJump()
  }
  $('team-msgs').addEventListener('scroll', () => {
    const box = $('team-msgs')
    if (T.hiddenCount && box.scrollTop < 120) showOlder()
    if (T.pending && box.scrollHeight - box.scrollTop - box.clientHeight < 60) {
      T.pending = 0
      drawJump()
    }
  })
  $('team-approve').onclick = () => T.onApprove()
  $('team-see-plan').onclick = () => T.onShowFlow()
  $('team-start').onclick = () => T.onShowFlow()
  document.addEventListener('visibilitychange', () => T.isVisible && draw(true))
  // Questions count down every second; one that runs out redraws its card.
  setInterval(() => {
    if (!T.isVisible) return
    let isOver = false
    for (const cd of document.querySelectorAll('#team .ask-cd')) {
      const deadline = Number(cd.dataset.deadline)
      cd.textContent = countdown(deadline)
      if (Date.now() > deadline) isOver = true
      const card = cd.closest('.ask-card')
      const v = card?.querySelector('.ask-ring-v')
      const m = T.messages.find(x => x.ask && x.ask.deadline === deadline)
      if (v && m) v.setAttribute('stroke-dashoffset', (94.25 * (1 - Math.max(0, deadline - Date.now()) / Math.max(1, deadline - m.at))).toFixed(2))
    }
    if (isOver) draw(true)
  }, 1000)
}
