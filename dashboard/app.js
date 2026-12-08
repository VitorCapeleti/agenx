import { hideBrain, hrefFor as brainHref, mountBrain, showBrain } from './brain.js'
import { drawAllHolos } from './holo.js'
import { face, mountTeam, renderTeam, unreadTotal } from './team.js'
import { lineFor, momentOf } from './quotes.js'
import { agenxOn } from './agenx.js'

const $ = id => document.getElementById(id)

// ------------------------------------------------------------ theme: follow the system, or light / dark

const THEME_KEY = 'agenx.theme'
const lightScheme = matchMedia('(prefers-color-scheme: light)')

function applyTheme(t) {
  const root = document.documentElement
  root.dataset.theme = t
  root.dataset.resolved = t === 'system' ? (lightScheme.matches ? 'light' : 'dark') : t
  for (const b of document.querySelectorAll('.theme button')) {
    b.classList.toggle('on', b.dataset.t === t)
    b.setAttribute('aria-pressed', String(b.dataset.t === t))
  }
  try {
    localStorage.setItem(THEME_KEY, t)
  } catch {}
}
for (const b of document.querySelectorAll('.theme button')) b.onclick = () => applyTheme(b.dataset.t)
lightScheme.addEventListener('change', () => applyTheme(document.documentElement.dataset.theme || 'system'))
applyTheme(document.documentElement.dataset.theme || 'system')

const S = {
  meta: null,
  /** Every session the mod saw (GET /api/sessions), kept live by its stream. */
  sessions: [],
  /** `sessions`, `finished` or `flow`; `sid` is the flow's session. */
  view: 'sessions',
  sid: '',
  /** Inside a session: `team` (Equipe, the default) or `flow` (Fluxo). */
  pane: 'team',
  run: null,
  isAlive: false,
  /** The repo agent's name, from its file, when the run carries one. */
  agent: null,
  isLive: false,
  isTableDirty: false,
  /** The run's chat and who is in it (from the run's stream). */
  chat: [],
  participants: [],
  walker: { left: null, movingUntil: 0 },
}

const STATUS_PT = {
  awaiting_approval: 'aguardando aprovação',
  approved: 'aprovado',
  running: 'executando',
  searching: 'buscando',
  planning: 'montando o plano',
  paused: 'pausado',
  done: 'concluído',
  failed: 'falhou',
  cancelled: 'cancelado',
}
const STEP_PT = { pending: '○ pendente', running: '◉ rodando', done: '● feita', failed: '✖ falhou', skipped: '⊘ pulada' }
const TIER_VAR = { haiku: 'var(--haiku)', sonnet: 'var(--sonnet)', opus: 'var(--opus)' }


/** Builds an element; strings become text, never HTML. */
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

const isTerminal = s => s === 'done' || s === 'failed' || s === 'cancelled'
const isApproved = r => r.approval && r.approval.revision === r.revision
const time = ms => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

let toastTimer
function toast(text, isError = false) {
  const t = $('toast')
  t.textContent = text
  t.className = `toast${isError ? ' error' : ''}`
  t.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (t.hidden = true), 3200)
}

/** Sends a command and gives back the server's answer (or null), applying the run it returns. */
async function postRaw(cmd) {
  try {
    const r = await fetch(`/api/runs/${encodeURIComponent(S.sid)}/commands`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cmd) })
    const body = await r.json()
    if (!body.ok) {
      toast(body.error ?? 'Não deu certo', true)
      return null
    }
    if (body.run) apply({ run: body.run, isAlive: body.isAlive })
    return body
  } catch (err) {
    toast(`Sem conexão com o dashboard: ${err.message}`, true)
    return null
  }
}

async function post(cmd) {
  try {
    const r = await fetch(`/api/runs/${encodeURIComponent(S.sid)}/commands`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(cmd),
    })
    const body = await r.json()
    if (!body.ok) {
      toast(body.error ?? 'Não deu certo', true)
      return false
    }
    if (body.run) apply({ run: body.run, isAlive: body.isAlive })
    return true
  } catch (err) {
    toast(`Sem conexão com o dashboard: ${err.message}`, true)
    return false
  }
}

// ------------------------------------------------------------ data

/** The sessions list, pushed by the server whenever a session opens, closes or moves. */
function connectSessions() {
  const sessions = new EventSource('/api/sessions/stream')
  sessions.addEventListener('sessions', e => {
    S.isLive = true
    S.sessions = JSON.parse(e.data)
    renderLists()
    if (S.view === 'flow') renderSessionHead()
  })
  sessions.onopen = () => {
    S.isLive = true
    renderPills()
  }
  sessions.onerror = () => {
    S.isLive = false
    renderPills()
  }
}

let source
/** One session's run, while its flow is on screen. */
function connect() {
  source?.close()
  source = null
  if (S.view !== 'flow' || !S.sid) return
  source = new EventSource(`/api/runs/${encodeURIComponent(S.sid)}/stream`)
  source.addEventListener('run', e => apply(JSON.parse(e.data)))
}

/** A repo's folder in the brain (the same rule as brainFolder in core/run-core.ts). */
const brainFolder = repo => {
  const name = repo.includes('/') ? repo.slice(repo.indexOf('/') + 1) : repo
  return name.replace(/^\.+/, '').replace(/[\\/:*?"<>|#^[\]]/g, '-').trim() || 'repo'
}

// ------------------------------------------------------------ routing: #/sessoes, #/finalizadas, #/sessao/<id>, #/cerebro/<caminho>

function route() {
  const legacy = new URLSearchParams(location.search).get('session')
  if (legacy && !location.hash) {
    history.replaceState(null, '', `${location.pathname}#/sessao/${encodeURIComponent(legacy)}`)
  }
  const m = /^#\/sessao\/([\w-]{1,80})(?:\/(equipe|fluxo))?$/.exec(location.hash)
  const mb = /^#\/cerebro(\?grafo)?(?:\/(.*))?$/.exec(location.hash)
  const view = m ? 'flow' : mb ? 'brain' : location.hash === '#/finalizadas' ? 'finished' : 'sessions'
  const sid = m ? m[1] : ''
  if (sid !== S.sid) {
    S.run = null
    S.agent = null
    S.chat = []
    S.participants = []
    S.isAlive = false
    S.walker = { left: null, movingUntil: 0 }
  }
  S.view = view
  S.sid = sid
  S.pane = m && m[2] === 'fluxo' ? 'flow' : 'team'
  document.querySelector('.layout').classList.toggle('is-team', view === 'flow' && S.pane === 'team')
  if (sid) {
    $('subtab-team').href = `#/sessao/${encodeURIComponent(sid)}`
    $('subtab-flow').href = `#/sessao/${encodeURIComponent(sid)}/fluxo`
  }
  $('view-sessions').hidden = view !== 'sessions'
  $('view-finished').hidden = view !== 'finished'
  $('view-flow').hidden = view !== 'flow'
  $('view-brain').hidden = view !== 'brain'
  $('tab-brain').classList.toggle('on', view === 'brain')
  $('tab-brain').setAttribute('aria-current', view === 'brain' ? 'page' : 'false')
  document.querySelector('.layout').classList.toggle('is-brain', view === 'brain')
  if (view === 'brain') {
    let target = ''
    try {
      target = mb[2] ? mb[2].split('/').map(decodeURIComponent).join('/') : ''
    } catch {}
    showBrain(target, Boolean(mb[1]))
  } else hideBrain()
  $('tab-sessions').classList.toggle('on', view === 'sessions')
  $('tab-finished').classList.toggle('on', view === 'finished')
  $('tab-sessions').setAttribute('aria-current', view === 'sessions' ? 'page' : 'false')
  $('tab-finished').setAttribute('aria-current', view === 'finished' ? 'page' : 'false')
  connect()
  renderLists()
  if (view === 'flow') {
    renderSessionHead()
    render()
  }
  window.scrollTo(0, 0)
}

const go = sid => (location.hash = `#/sessao/${encodeURIComponent(sid)}`)

// ------------------------------------------------------------ sessions: cards, tabs and the running rail

const sessionOf = sid => S.sessions.find(s => s.sessionId === sid) ?? null
const isRunning = s => s.isAlive && s.run && !isTerminal(s.run.status)
const nameOf = s => s.title || s.project || `sessão ${s.sessionId.slice(0, 8)}`

function ago(ms) {
  if (!ms) return ''
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000))
  if (s < 60) return 'agora'
  if (s < 3600) return `há ${Math.round(s / 60)} min`
  if (s < 86_400) return `há ${Math.round(s / 3600)} h`
  return `há ${Math.round(s / 86_400)} d`
}

/** The tail of a path, enough to recognise the folder. */
function shortPath(p) {
  if (!p) return ''
  const parts = p.replace(/\\/g, '/').split('/').filter(Boolean)
  return parts.length > 3 ? `…/${parts.slice(-3).join('/')}` : parts.join('/')
}

function progressBar(run) {
  const pct = run.total ? Math.round((run.done / run.total) * 100) : 0
  return el('div', { class: 'bar', title: `${run.done}/${run.total} etapas` }, el('span', { style: `width:${pct}%` }))
}

/** Where the flow stands, in one line: the wave and the step in progress. */
function stepLine(run) {
  if (run.status === 'searching' || run.status === 'planning') {
    const q = run.search
    return q.status === 'done' ? `Busca pronta · agenX montando o plano` : `Busca · Scout ${q.model}/${q.effort}${q.activity ? ` · ${q.activity}` : ''}`
  }
  if (run.status === 'done') return `Concluído · ${run.done}/${run.total} etapas`
  if (run.status === 'awaiting_approval') return `Aguardando aprovação · ${run.total} etapas em ${run.waves} onda(s)`
  if (!run.step) return `${run.done}/${run.total} etapas`
  const who = run.step.mode === 'inline' ? 'agenX' : `${run.step.model}/${run.step.effort}`
  const more = run.running > 1 ? ` (+${run.running - 1})` : ''
  return `Onda ${run.wave}/${run.waves} · ${run.step.title}${more} · ${who}`
}

function statusBadge(status) {
  return el('span', { class: `status-badge st-${status}` }, STATUS_PT[status] ?? status)
}

const NEUTRAL = '#a6a2b1'

/** The hologram of the session's AI; a closed or repo-less session gets a faint neutral one. */
function holo(s, size) {
  const color = s.ai ? s.ai.color : NEUTRAL
  return el('canvas', { class: `holo holo-${size}`, 'data-holo': color, 'data-dim': s.ai ? '0' : '1', 'aria-hidden': 'true' })
}

/** One labelled line of a card: what it is, then the value. */
const info = (label, value, extra = {}) => (value ? el('div', { class: 'info-row' }, el('dt', {}, label), el('dd', extra, value)) : null)

function flowBlock(s, isCompact) {
  const run = s.run
  if (run) {
    return el(
      'div',
      { class: 'scard-flow' },
      el('div', { class: 'scard-status' }, statusBadge(run.status), isCompact ? null : el('span', { class: 'muted small' }, run.playbook)),
      isCompact ? null : el('p', { class: 'scard-goal' }, run.goal),
      progressBar(run),
      el('div', { class: 'scard-step' }, stepLine(run)),
    )
  }
  if (s.pendingTask) return el('p', { class: 'scard-todo' }, '⏳ Tarefa na fila: ', el('span', { class: 'muted' }, s.pendingTask.prompt))
  return el('p', { class: 'scard-todo' }, 'Sem fluxo do agenX. ', el('strong', {}, 'Defina uma tarefa'), ' para montar o fluxo.')
}

function sessionCard(s, kind) {
  const run = s.run
  const isCompact = kind === 'rail'
  const title = nameOf(s)
  const headline = s.ai ? s.ai.label : title
  const footer = isCompact
    ? null
    : el(
        'footer',
        { class: 'scard-foot' },
        el('span', { class: 'mono muted small', title: s.sessionId }, s.sessionId.slice(0, 8)),
        el('span', { class: 'muted small' }, s.isAlive ? `aberta ${ago(s.startedAt)}` : `encerrada ${ago(s.lastSeen)}`),
        kind === 'finished' ? el('button', { class: 'btn btn-small', type: 'button', onclick: e => (e.stopPropagation(), go(s.sessionId), focusStart()) }, 'Continuar com nova tarefa') : null,
        kind === 'sessions' && (!run || isTerminal(run.status)) && !s.pendingTask
          ? el('button', { class: 'btn btn-small', type: 'button', onclick: e => (e.stopPropagation(), go(s.sessionId), focusStart()) }, run ? 'Nova tarefa' : 'Definir fluxo')
          : null,
      )
  return el(
    'article',
    {
      class: `scard ${isCompact ? 'compact' : kind} ${s.isAlive ? 'alive' : 'closed'} ${s.ai ? 'has-ai' : 'no-ai'} ${run ? `run-${run.status}` : 'no-run'} ${s.sessionId === S.sid && S.view === 'flow' ? 'selected' : ''}`,
      style: `--ai:${s.ai ? s.ai.color : NEUTRAL}`,
      tabindex: '0',
      role: 'link',
      'aria-label': `Abrir o fluxo de ${headline}`,
      onclick: () => go(s.sessionId),
      onkeydown: e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), go(s.sessionId)),
    },
    el(
      'header',
      { class: 'scard-head' },
      holo(s, isCompact ? 'xs' : 'sm'),
      el(
        'div',
        { class: 'scard-names' },
        el('h3', { class: 'scard-title', title: headline }, headline),
        s.ai ? el('div', { class: 'scard-sub', title }, title) : null,
      ),
      el('span', { class: 'dot', title: s.isAlive ? 'sessão aberta' : 'sessão encerrada' }),
    ),
    isCompact
      ? null
      : el(
          'dl',
          { class: 'scard-info' },
          info('Repositório', s.repo?.name, { class: 'mono' }),
          info('Branch', s.branch ? el('span', { class: 'chip branch' }, '⎇ ', s.branch) : null),
          info('Pasta', shortPath(s.cwd), { class: 'mono', title: s.cwd ?? '' }),
        ),
    flowBlock(s, isCompact),
    footer,
  )
}

/** Open sessions grouped by repository, each group under its AI's name and colour; repo-less ones last. */
function repoGroups(active) {
  const groups = new Map()
  for (const s of active) {
    const key = s.repo?.key ?? ''
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(s)
  }
  const keyed = [...groups.entries()].sort(([a, x], [b, y]) => (a === '') - (b === '') || Number(y.some(isRunning)) - Number(x.some(isRunning)) || (x[0].ai?.name ?? '').localeCompare(y[0].ai?.name ?? ''))
  return keyed.map(([key, list]) => {
    const lead = list[0]
    const ai = key ? lead.ai : null
    const running = list.filter(isRunning).length
    return el(
      'section',
      { class: `repo-group ${ai ? 'has-ai' : 'no-ai'}`, style: `--ai:${ai ? ai.color : NEUTRAL}` },
      el(
        'header',
        { class: 'repo-head' },
        holo(key ? lead : { ai: null }, 'md'),
        el(
          'div',
          { class: 'repo-names' },
          el('h2', { class: 'repo-ai' }, ai ? ai.name : 'Sem repositório'),
          el('div', { class: 'repo-name mono' }, key ? lead.repo.name : 'sessões fora de um repositório git'),
        ),
        el('div', { class: 'repo-count' }, el('strong', {}, String(list.length)), list.length === 1 ? ' sessão' : ' sessões', running ? el('span', { class: 'muted' }, ` · ${running} com fluxo`) : null),
      ),
      el('div', { class: 'session-grid' }, list.map(s => sessionCard(s, 'sessions'))),
    )
  })
}

function renderLists() {
  const active = S.sessions.filter(s => s.isAlive).sort((a, b) => Number(isRunning(b)) - Number(isRunning(a)) || (a.startedAt ?? 0) - (b.startedAt ?? 0))
  const finished = S.sessions.filter(s => !s.isAlive && s.run).sort((a, b) => (b.lastSeen ?? 0) - (a.lastSeen ?? 0))
  const running = S.sessions.filter(isRunning).sort((a, b) => (b.run.updatedAt ?? 0) - (a.run.updatedAt ?? 0))
  $('count-alive').textContent = String(active.length)
  $('count-done').textContent = String(finished.length)
  $('count-running').textContent = String(running.length)
  if (S.view === 'sessions') {
    $('sessions-grid').replaceChildren(...repoGroups(active))
    $('sessions-empty').hidden = active.length > 0
    const repos = new Set(active.map(s => s.repo?.key).filter(Boolean)).size
    $('sessions-caption').textContent = active.length ? `${active.length} aberta(s) em ${repos} repositório(s) · ${running.length} com fluxo em andamento` : ''
  }
  if (S.view === 'finished') {
    $('finished-grid').replaceChildren(...finished.map(s => sessionCard(s, 'finished')))
    $('finished-empty').hidden = finished.length > 0
    $('finished-caption').textContent = finished.length ? `${finished.length} sessão(ões) encerrada(s) em que o agenX trabalhou` : ''
  }
  $('rail-list').replaceChildren(...running.map(s => sessionCard(s, 'rail')))
  renderNavPops(active, finished, running)
  $('rail-empty').hidden = running.length > 0
}

/** The card each tab shows on hover in the icon bar: its name and its sessions, each a link. */
function navRows(list, max = 7) {
  const rows = list.slice(0, max).map(s =>
    el(
      'a',
      { class: 'navpop-row', href: `#/sessao/${encodeURIComponent(s.sessionId)}`, style: `--ai:${s.ai?.color ?? NEUTRAL}` },
      el('span', { class: 'dot' }),
      el('span', { class: 'name' }, nameOf(s)),
      isRunning(s) ? el('span', { class: 'tag is-run' }, 'fluxo') : s.branch ? el('span', { class: 'tag' }, s.branch) : null,
    ),
  )
  if (list.length > max) rows.push(el('div', { class: 'navpop-more' }, `e mais ${list.length - max}`))
  return rows
}

function renderNavPops(active, finished, running) {
  for (const [id, n] of [['count-alive', active.length], ['count-done', finished.length]]) $(id).toggleAttribute('data-zero', n === 0)
  $('pop-sessions-meta').textContent = active.length ? `${active.length} aberta(s) · ${running.length} com fluxo` : ''
  $('pop-sessions').replaceChildren(...(active.length ? navRows(active) : [el('div', { class: 'navpop-note' }, 'Nenhuma sessão aberta')]))
  $('pop-finished-meta').textContent = finished.length ? `${finished.length}` : ''
  $('pop-finished').replaceChildren(...(finished.length ? navRows(finished) : [el('div', { class: 'navpop-note' }, 'Nada encerrado ainda')]))
  $('pop-brain').replaceChildren(el('div', { class: 'navpop-note' }, 'As notas, os agentes e o grafo do cérebro'))
}

// ------------------------------------------------------------ settings, behind the gear

const CONFIG = { profile: null, mode: null, searchModel: 'haiku' }

async function loadConfig() {
  try {
    Object.assign(CONFIG, await (await fetch('/api/config')).json())
  } catch {}
  renderSettings()
}

function renderSettings() {
  const seg = (box, items, current, key) =>
    $(box).replaceChildren(
      ...items.map(([value, label]) =>
        el('button', { type: 'button', role: 'radio', 'aria-checked': String(current === value), class: current === value ? 'on' : '', onclick: () => saveConfig({ [key]: value }) }, label),
      ),
    )
  seg('set-profile', (S.meta?.profiles ?? ['economia', 'equilibrado', 'qualidade']).map(p => [p, p]), CONFIG.profile, 'profile')
  seg('set-mode', [['auto', 'auto'], ...(S.meta?.flowModes ?? []).map(m => [m, S.meta.flowModeLabels?.[m] ?? m])], CONFIG.mode, 'mode')
  seg('set-search', ['haiku', 'sonnet', 'opus'].map(m => [m, m]), CONFIG.searchModel ?? 'haiku', 'searchModel')
}

async function saveConfig(patch) {
  try {
    const r = await (await fetch('/api/config', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) })).json()
    if (r.error) return toast(r.error, true)
    Object.assign(CONFIG, r.config)
    renderSettings()
    toast('Configuração salva')
  } catch (err) {
    toast(String(err), true)
  }
}

function openSettings(isOpen) {
  $('settings').hidden = !isOpen
  $('settings-btn').setAttribute('aria-expanded', String(isOpen))
  if (isOpen) loadConfig()
}
$('settings-btn').onclick = e => {
  e.stopPropagation()
  openSettings($('settings').hidden)
}
$('settings-close').onclick = () => openSettings(false)
document.addEventListener('click', e => {
  if (!$('settings').hidden && !e.target.closest('#settings')) openSettings(false)
})
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('settings').hidden) openSettings(false)
})

// ------------------------------------------------------------ the running column folds away

const RAIL_KEY = 'agenx.rail'
function foldRail(isOff) {
  document.querySelector('.layout').classList.toggle('rail-off', isOff)
  $('rail-toggle').title = isOff ? 'Mostrar os fluxos em execução' : 'Recolher'
  $('rail-toggle').setAttribute('aria-label', $('rail-toggle').title)
  try {
    localStorage.setItem(RAIL_KEY, isOff ? 'off' : 'on')
  } catch {}
}
$('rail-toggle').onclick = () => foldRail(!document.querySelector('.layout').classList.contains('rail-off'))
try {
  foldRail(localStorage.getItem(RAIL_KEY) === 'off')
} catch {}

/** The flow screen's header: which AI, which session, where, and whether it is open. */
function renderSessionHead() {
  const s = sessionOf(S.sid)
  const title = s ? nameOf(s) : `sessão ${S.sid.slice(0, 8)}`
  const head = $('view-flow').querySelector('.flow-head')
  head.style.setProperty('--ai', s?.ai ? s.ai.color : NEUTRAL)
  const h = $('flow-holo')
  h.dataset.holo = s?.ai ? s.ai.color : NEUTRAL
  h.dataset.dim = s?.ai ? '0' : '1'
  $('session-ai').textContent = s?.ai ? s.ai.label : ''
  $('session-ai').hidden = !s?.ai
  $('session-title').textContent = title
  const meta = []
  if (s?.repo) meta.push(el('span', { class: 'chip mono' }, s.repo.name))
  if (s?.repo?.key) meta.push(el('a', { class: 'chip brain-chip', href: brainHref(brainFolder(s.repo.key)), title: 'O que o agenX sabe deste repositório' }, '◎ Cérebro do repo'))
  if (s?.branch) meta.push(el('span', { class: 'chip branch' }, '⎇ ', s.branch))
  if (s?.cwd) meta.push(el('span', { class: 'mono muted small', title: s.cwd }, shortPath(s.cwd)))
  meta.push(
    el(
      'button',
      {
        class: 'chip copy',
        type: 'button',
        title: 'Copiar o comando para retomar esta sessão',
        onclick: () => copy(`claude --resume ${S.sid}`),
      },
      el('span', { class: 'mono' }, S.sid.slice(0, 8)),
      ' ⧉',
    ),
  )
  if (s) meta.push(el('span', { class: 'muted small' }, s.isAlive ? `aberta ${ago(s.startedAt)}` : `encerrada ${ago(s.lastSeen)}`))
  $('session-meta').replaceChildren(...meta)
  S.isAlive = Boolean(s?.isAlive)
  renderPills()
  renderStart()
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text)
    toast(`Copiado: ${text}`)
  } catch {
    toast(text)
  }
}

// ------------------------------------------------------------ starting a task from here

/** Shown while the session has no flow under way: a new task, sent to the session's terminal. */
function renderStart() {
  const s = sessionOf(S.sid)
  const run = S.run
  // A flow under way, or its search before the plan: no new task until it ends.
  const isUnderWay = run && (run.revision > 0 || run.search) && !isTerminal(run.status)
  const panel = $('start')
  panel.hidden = S.view !== 'flow' || isUnderWay || (!s && !run)
  if (panel.hidden) return
  const isOpen = Boolean(s?.isAlive)
  $('start-title').textContent = isOpen ? (run ? 'Nova tarefa nesta sessão' : 'Iniciar uma tarefa nesta sessão') : 'Continuar esta sessão com uma nova tarefa'
  $('start-hint').textContent = isOpen
    ? 'A tarefa roda como /agenx <tarefa> no terminal desta sessão. O agenX monta o fluxo e espera a sua aprovação aqui.'
    : 'Abre um terminal na pasta da sessão com claude --resume. A tarefa começa assim que a sessão voltar, e o plano espera a sua aprovação.'
  $('start-submit').textContent = isOpen ? 'Iniciar com o agenX' : 'Abrir sessão e iniciar'
  const pending = s?.pendingTask
  $('start-pending').hidden = !pending
  $('start-form').hidden = Boolean(pending)
  if (pending) $('start-pending-text').textContent = `⏳ Na fila: “${pending.prompt}” (${ago(pending.at)})`
}

function focusStart() {
  setTimeout(() => $('start-prompt').focus(), 60)
}

async function sendTask(body) {
  try {
    const r = await fetch(`/api/sessions/${encodeURIComponent(S.sid)}/task`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const answer = await r.json()
    if (!answer.ok) {
      toast(answer.error ?? 'Não deu certo', true)
      return false
    }
    if (answer.warning) toast(answer.warning, true)
    else if (answer.mode === 'opened') toast('Abrindo a sessão num terminal; a tarefa começa quando ela voltar.')
    else if (answer.mode === 'sent') toast('Tarefa enviada: o agenX vai montar o fluxo nesta sessão.')
    return true
  } catch (err) {
    toast(`Sem conexão com o dashboard: ${err.message}`, true)
    return false
  }
}

function apply({ run, isAlive, agent, chat, participants }) {
  S.run = run
  if (chat !== undefined) S.chat = chat
  if (participants !== undefined) S.participants = participants
  // The session's own heartbeat says whether it is open; the run's says whether the flow answers.
  S.isAlive = Boolean(sessionOf(S.sid)?.isAlive || isAlive)
  if (agent !== undefined) S.agent = agent
  render()
}

// ------------------------------------------------------------ render

// The Equipe tab fills the window below the session header: its height is the window minus where it starts.
function fitTeam() {
  const body = $('team-body')
  if (S.view !== 'flow' || S.pane !== 'team' || body.hidden) return
  const top = Math.round(body.getBoundingClientRect().top + window.scrollY)
  document.documentElement.style.setProperty('--team-top', `${top}px`)
}

function render() {
  renderPills()
  if (S.view !== 'flow') return
  const isTeam = S.pane === 'team'
  $('subtab-team').classList.toggle('on', isTeam)
  $('subtab-flow').classList.toggle('on', !isTeam)
  $('subtab-team').setAttribute('aria-current', isTeam ? 'page' : 'false')
  $('subtab-flow').setAttribute('aria-current', isTeam ? 'false' : 'page')
  $('team').hidden = !isTeam
  $('flow-pane').hidden = isTeam
  renderTeam({ sid: S.sid, run: S.run, chat: S.chat, participants: S.participants, isAlive: S.isAlive, isVisible: isTeam })
  fitTeam()
  const unread = unreadTotal()
  $('team-badge').hidden = isTeam || !unread
  $('team-badge').textContent = String(unread)
  if (isTeam) return
  const run = S.run
  const hasRun = Boolean(run && run.revision > 0)
  const isSearching = Boolean(!hasRun && run?.search && !isTerminal(run.status))
  renderStart()
  $('search').hidden = !isSearching
  if (isSearching) renderSearch(run)
  $('empty').hidden = hasRun || isSearching
  $('content').hidden = !hasRun
  if (!hasRun) return
  renderBanner(run)
  renderHero(run)
  renderJourney(run)
  if (document.activeElement?.closest('#flow-body')) S.isTableDirty = true
  else renderTable(run)
  renderProfiles(run)
  renderModes(run)
  renderMix(run)
  renderLog(run)
}

function renderPills() {
  const live = $('live')
  live.textContent = S.isLive ? '● ao vivo' : '● offline'
  live.className = `pill ${S.isLive ? 'pill-ok' : 'pill-muted'}`
  $('live-dot').classList.toggle('is-on', S.isLive)
  $('settings-btn').title = S.isLive ? 'Configurações · ao vivo' : 'Configurações · offline'
  const alive = $('alive')
  alive.textContent = S.isAlive ? 'sessão aberta' : 'sessão encerrada'
  alive.className = `pill ${S.isAlive ? 'pill-ok' : 'pill-warn'}`
  alive.title = S.isAlive ? 'O Claude Code está rodando esta sessão' : 'A sessão do Claude Code não está aberta; mudanças ficam gravadas para quando ela voltar'
}

function renderBanner(run) {
  const waiting = run.status === 'awaiting_approval'
  $('approval').hidden = !waiting
  if (!waiting) return
  const changed = run.events.filter(e => e.text.includes(`rev ${run.revision}`)).at(-1)
  $('approval-detail').textContent = `Revisão ${run.revision}${changed ? ` — última mudança: ${changed.text.split(' → ')[0]} (${changed.by})` : ''}. Aprove aqui ou responda "aprovar" no chat.`
  const fresh = run.newAgents ?? []
  $('approval-agents').hidden = !fresh.length
  $('approval-agents').replaceChildren(
    ...(fresh.length
      ? [
          el('div', { class: 'eyebrow' }, 'Agentes novos: vão para o cérebro quando você aprovar'),
          ...fresh.map(a =>
            el(
              'div',
              { class: 'new-agent' },
              el('strong', {}, a.name),
              el('span', { class: 'chip' }, a.scope === 'global' ? 'todos os repos' : 'este repo'),
              el('span', { class: 'chip' }, a.role),
              ...['simples', 'media', 'complexa'].map(b => el('span', { class: 'chip tier-chip', style: `--tier:${TIER_VAR[a.bands[b].model]}` }, `${b === 'media' ? 'média' : b} ${a.bands[b].model}/${a.bands[b].effort}`)),
              el('p', { class: 'muted small' }, a.description),
            ),
          ),
        ]
      : []),
  )
}

function renderHero(run) {
  $('goal').textContent = run.goal
  $('rationale').textContent = run.rationale || ''
  const done = run.steps.filter(s => s.status === 'done').length
  const total = run.steps.filter(s => s.status !== 'skipped').length
  const meter = el('span', { class: 'meter', title: `complexidade ${run.complexity}/10` }, ...Array.from({ length: 10 }, (_, i) => el('i', { class: i < run.complexity ? 'on' : '' })))
  $('chips').replaceChildren(
    ...[
      el('span', { class: 'chip' }, '▶ ', run.playbook),
      el('span', { class: 'chip' }, 'modo ', S.meta.flowModeLabels?.[run.flowMode ?? 'padrao'] ?? run.flowMode ?? 'padrão'),
      el('span', { class: 'chip' }, 'perfil ', run.profile),
      el('span', { class: 'chip' }, 'complexidade', meter),
      run.agent && el('span', { class: 'chip', title: `agente do repo ${run.agent}` }, 'agente: ', S.agent?.name ?? `revisor-${run.agent.split('/')[1]}`),
      run.search && el('span', { class: 'chip chip-search', style: `--tier:${TIER_VAR[run.search.model]}`, title: 'A busca antes do plano' }, '⌕ busca ', run.search.model, run.search.endedAt ? ` · ${clock(run.search.endedAt - run.search.startedAt)}` : ''),
      run.feedback && el('span', { class: 'chip', style: 'color:var(--accent)' }, 'mudanças pedidas: ', run.feedback),
    ].filter(Boolean),
  )
  const st = $('status')
  st.textContent = STATUS_PT[run.status] ?? run.status
  st.className = `status-badge st-${run.status}`
  $('progress').textContent = `${done}/${total}`
  $('revision').textContent = `rev ${run.revision}${isApproved(run) ? ` ✓ ${run.approval.by}` : ''}`
  const pause = $('pause')
  pause.textContent = run.status === 'paused' ? 'Retomar' : 'Pausar'
  pause.disabled = isTerminal(run.status)
  $('cancel').disabled = isTerminal(run.status)
}

// ------------------------------------------------------------ the search phase (before the plan)

const SEARCH_TEXT = { running: 'Buscando', done: 'Busca pronta', failed: 'Busca falhou', cancelled: 'Refazendo' }
const clock = ms => {
  const s = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
const kTokens = n => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

/** Counts what the scout did from its actions: files read, searches, commands. */
function searchStats(log) {
  const n = re => log.filter(l => re.test(l.text)).length
  return { read: n(/^lendo /), searched: n(/^(buscando|procurando|listando)/), ran: n(/^rodando /) }
}

function renderSearch(run) {
  const q = run.search
  const isRunning = q.status === 'running'
  const isDone = q.status === 'done'
  const end = q.endedAt ?? Date.now()
  $('search-goal').textContent = run.goal || q.task || 'Nova tarefa'
  $('search-hint').textContent = isDone
    ? 'O Scout terminou de mapear. O agenX está montando o plano com o que ele achou; o fluxo aparece aqui para você aprovar.'
    : 'O Scout mapeia o repositório num modelo barato para o agenX montar o plano. Nada é mudado nesta fase.'
  const st = $('search-status')
  st.textContent = SEARCH_TEXT[q.status] ?? q.status
  st.className = `status-badge st-search-${q.status}`
  $('search-clock').textContent = clock(end - q.startedAt)

  const track = [
    { key: 'busca', label: 'Busca', sub: isDone ? `pronta em ${clock(end - q.startedAt)}` : 'Scout mapeando', state: isDone ? 'done' : 'now' },
    { key: 'plano', label: 'Plano', sub: isDone ? 'agenX montando' : 'agenX monta com o mapa', state: isDone ? 'now' : 'next' },
    { key: 'gate', label: 'Sua aprovação', sub: 'o fluxo aparece aqui', state: 'next' },
  ]
  $('search-track').replaceChildren(
    ...track.map((t, i) =>
      el('li', { class: `strack ${t.state}` }, el('span', { class: 'strack-dot' }, t.state === 'done' ? '✓' : String(i + 1)), el('span', { class: 'strack-text' }, el('b', {}, t.label), el('small', {}, t.sub))),
    ),
  )

  const faceBox = $('search-face')
  if (!faceBox.firstChild) faceBox.append(face('Scout', 46, run))
  $('search-tier').textContent = ` · Explore · ${q.model}/${q.effort}`
  $('search-tier').style.setProperty('--tier', TIER_VAR[q.model])
  $('search-radar').classList.toggle('is-on', isRunning)
  const now = q.activity?.text
  $('search-now').replaceChildren(
    isRunning
      ? el('span', { class: 'search-now-line' }, el('span', { class: 'pulse' }), now ?? 'começando…')
      : el('span', { class: 'search-now-line is-done' }, '✓ ', q.note ?? 'mapa entregue ao agenX'),
  )
  const log = q.log ?? []
  const stats = searchStats(log)
  const tokens = q.usage ? q.usage.input + q.usage.output + q.usage.cacheRead : 0
  $('search-stats').replaceChildren(
    ...[
      ['arquivos lidos', stats.read],
      ['buscas', stats.searched],
      ['comandos', stats.ran],
      ['tokens', tokens ? kTokens(tokens) : '—'],
    ].map(([label, value]) => el('div', { class: 'sstat' }, el('b', {}, String(value)), el('span', {}, label))),
  )

  $('search-models').replaceChildren(
    ...['haiku', 'sonnet', 'opus'].map(m =>
      el(
        'button',
        {
          type: 'button',
          role: 'radio',
          'aria-checked': String(m === q.model),
          class: `seg-btn${m === q.model ? ' on' : ''}`,
          style: `--tier:${TIER_VAR[m]}`,
          onclick: () => m !== q.model && setSearchModel(m),
        },
        m,
      ),
    ),
  )
  $('search-model-hint').textContent = isRunning
    ? 'Trocar agora para a busca atual e refaz no modelo escolhido. O padrão fica na engrenagem.'
    : 'Escolher outro modelo refaz a busca com ele antes do plano. O padrão fica na engrenagem.'

  const found = q.found
  $('search-feed-title').textContent = isDone ? 'Mapa do repositório' : 'O que o Scout está vendo'
  $('search-feed-count').textContent = isDone ? '' : `${log.length} ${log.length === 1 ? 'ação' : 'ações'}`
  $('search-feed').replaceChildren(
    ...(isDone && found
      ? [
          el('div', { class: 'smap-areas' }, ...(found.areas ?? []).map(a => el('span', { class: 'chip smap-area' }, el('b', {}, a.name), el('span', { class: 'muted' }, ` ${a.files} arq.`)))),
          el('dl', { class: 'smap-facts' }, ...(found.facts ?? []).flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])),
          found.brain ? el('p', { class: 'smap-brain muted small' }, '🧠 ', found.brain) : null,
        ]
      : log
          .slice(-9)
          .reverse()
          .map((l, i) => el('div', { class: `sfeed-row${i === 0 && isRunning ? ' is-now' : ''}` }, el('time', {}, new Date(l.at).toTimeString().slice(0, 5)), el('span', {}, l.text)))),
  )
}

async function setSearchModel(model) {
  if (await post({ type: 'search-model', model })) toast(`Busca no ${model}: o agenX refaz com ele.`)
}

/** The waves, in order, each with its steps. */
function stationsOf(run) {
  const waves = [...new Set(run.steps.map(s => s.wave))].sort((a, b) => a - b)
  return waves.map(w => ({ wave: w, steps: run.steps.filter(s => s.wave === w) }))
}

function currentStation(run, stations) {
  if (run.status === 'done') return stations.length
  const live = stations.findIndex(st => st.steps.some(s => s.status === 'running'))
  if (live >= 0) return live
  const open = stations.findIndex(st => st.steps.some(s => s.status === 'pending' || s.status === 'failed'))
  return open >= 0 ? open : stations.length
}

function renderJourney(run) {
  const stations = stationsOf(run)
  const at = currentStation(run, stations)
  const nodes = stations.map((st, i) => {
    const isDone = st.steps.every(s => s.status === 'done' || s.status === 'skipped')
    const hasFailed = st.steps.some(s => s.status === 'failed')
    const cls = ['station', isDone ? 'done' : '', i === at ? 'current' : '', hasFailed ? 'failed' : ''].join(' ')
    return el(
      'div',
      { class: cls, 'data-i': i },
      el('div', { class: 'node' }),
      el('div', { class: 'station-label' }, `Onda ${st.wave}`),
      el(
        'div',
        { class: 'cards' },
        st.steps.map(s =>
          el(
            'div',
            { class: `card ${s.status}`, style: `--tier:${TIER_VAR[s.model]}`, title: `${s.title}\n${s.role} · ${s.mode === 'inline' ? 'inline' : s.agentType}` },
            el('div', { class: 'card-top' }, face(s.mode === 'inline' ? 'agenX' : (s.agent?.name ?? s.id), 28, run), el('div', { class: 'card-title' }, s.title)),
            el('div', { class: 'card-meta' }, el('span', { class: 'mono' }, s.id), el('span', {}, s.mode === 'inline' ? 'agenX' : `${s.model}/${s.effort}`)),
          ),
        ),
      ),
    )
  })
  nodes.push(
    el(
      'div',
      { class: `station finish ${run.status === 'done' ? 'current done' : ''}`, 'data-i': stations.length },
      el('div', { class: 'node' }),
      el('div', { class: 'station-label' }, 'Fim'),
      el('div', { class: 'flag' }, run.status === 'done' ? '🏁' : '⚑'),
    ),
  )
  $('stations').replaceChildren(...nodes)
  const { done, total } = { done: run.steps.filter(s => s.status === 'done').length, total: run.steps.length }
  $('journey-caption').textContent = `${done} de ${total} etapas · ${stations.length} onda(s)`

  placeWalker(at)
}

/** Half the walker's width (see .walker in styles.css). */
const WALKER_HALF = 70

/** Puts agenX over the station in progress; the CSS transition makes him walk there. */
function placeWalker(at) {
  const target = $('stations').querySelector(`[data-i="${at}"] .node`)
  const journey = $('journey')
  if (!target || journey.offsetParent === null) return
  const center = target.getBoundingClientRect().left - journey.getBoundingClientRect().left + target.offsetWidth / 2
  const left = Math.round(center - WALKER_HALF)
  if (S.walker.left !== null && S.walker.left !== left) {
    S.walker.movingUntil = performance.now() + 900
    target.closest('.station')?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' })
  }
  S.walker.left = left
  $('walker').style.left = `${left}px`
  $('road-lit').style.width = `${Math.max(0, center - 24)}px`
  fitSay()
}

/** Where the bubble starts, past agenX (see .say in styles.css). */
const SAY_OFFSET = 122

/** Turns the speech bubble to agenX's left when it would run past the journey's right edge. */
function fitSay() {
  const walker = $('walker')
  const say = $('walker-say')
  const journey = $('journey')
  if (!say.textContent || journey.offsetParent === null) return
  const left = S.walker.left ?? 0
  const room = journey.clientWidth - left - SAY_OFFSET - 8
  walker.classList.toggle('say-left', say.offsetWidth > room && left + SAY_OFFSET > say.offsetWidth)
}

function pose(run, now) {
  if (S.walker.movingUntil > now) return 'walk'
  if (run.status === 'awaiting_approval') return 'wait'
  if (run.status === 'done') return 'win'
  if (run.status === 'failed' || run.status === 'cancelled') return 'fail'
  if (run.steps.some(s => s.status === 'failed')) return 'fail'
  if (run.steps.some(s => s.status === 'running')) return 'work'
  return 'idle'
}

/** agenX's line for the moment: the same one the terminal pane shows at the same time. */
function sayFor(run, p) {
  return lineFor(run, momentOf(run, p === 'walk'), Date.now())
}

const opt = (value, label, current) => el('option', { value, selected: value === current }, label)

/** The value the agent select uses for a step the agenX does itself, with no subagent. */
const INLINE = '__inline'

/** The agents a step can be given in this session (the brain's and the plan's proposals), loaded once per revision. */
function teamAgents(run) {
  const key = `${S.sid}:${run.revision}:${(run.newAgents ?? []).map(a => a.name).join(',')}`
  if (S.team?.key === key) return S.team.agents
  if (S.team?.loading !== key) {
    S.team = { key: S.team?.key, agents: S.team?.agents ?? [], loading: key }
    fetch(`/api/runs/${encodeURIComponent(S.sid)}/team`)
      .then(r => r.json())
      .then(b => {
        S.team = { key, agents: b.agents ?? [] }
        if (S.run) renderTable(S.run)
      })
      .catch(() => (S.team = { key, agents: [] }))
  }
  return S.team.agents
}

/** The options of an agent select: the team, the step's own agent if it is not listed, and the agenX itself. */
function agentOptions(agents, current, extra) {
  const names = agents.map(a => a.name)
  const list = extra && !names.includes(extra) ? [...agents, { name: extra, role: '', isNew: false }] : agents
  return [
    current === '' ? el('option', { value: '', selected: true, disabled: true }, '— escolha um agente —') : null,
    ...list.map(a => opt(a.name, `${a.name}${a.isNew ? ' (novo)' : ''}`, current)),
    opt(INLINE, 'agenX (sem subagente)', current),
  ].filter(Boolean)
}

function renderTable(run) {
  S.isTableDirty = false
  const meta = S.meta
  const locked = s => isTerminal(run.status) || (s.status !== 'pending' && s.status !== 'failed')
  const send = (s, patch) => post({ type: 'edit-step', stepId: s.id, patch })
  const rows = run.steps.map((s, i) => {
    const isLocked = locked(s)
    const agents = teamAgents(run)
    const current = s.mode === 'inline' ? INLINE : (s.agent?.name ?? '')
    const role = meta.roles[s.role]?.label ?? s.role
    return el(
      'tr',
      { class: isLocked ? 'locked' : '' },
      el(
        'td',
        {},
        el(
          'div',
          { class: 'order' },
          el('button', { class: 'icon-btn', title: 'Subir', 'aria-label': `Subir ${s.id}`, disabled: isLocked || i === 0, onclick: () => post({ type: 'move-step', stepId: s.id, delta: -1 }) }, '▲'),
          el('button', { class: 'icon-btn', title: 'Descer', 'aria-label': `Descer ${s.id}`, disabled: isLocked || i === run.steps.length - 1, onclick: () => post({ type: 'move-step', stepId: s.id, delta: 1 }) }, '▼'),
        ),
      ),
      el(
        'td',
        {},
        el(
          'div',
          { class: 'step-id' },
          s.id,
        ),
        el('input', { class: 'title', value: s.title, disabled: isLocked, 'aria-label': `Título de ${s.id}`, onchange: e => send(s, { title: e.target.value }) }),
      ),
      el(
        'td',
        { class: 'agent-cell' },
        el(
          'div',
          { class: 'agent-pick' },
          s.mode === 'inline' ? face('agenX', 26, run) : s.agent ? face(s.agent.name, 26, run) : el('span', { class: 'agent-missing', title: 'Esta etapa ainda não tem agente' }, '?'),
          el(
            'select',
            {
              disabled: isLocked,
              'aria-label': `Agente de ${s.id}`,
              title: s.agent ? `${s.agent.file}\nBase pela complexidade: ${s.agent.base.model}/${s.agent.base.effort} (o perfil e o modo deslocam)\n${s.agent.native ? `Agente nativo ${s.agent.native}` : 'Roda como general-purpose lendo a nota (o nativo vale a partir da próxima sessão)'}` : '',
              onchange: e => (e.target.value === INLINE ? send(s, { mode: 'inline' }) : send(s, { agentName: e.target.value })),
            },
            agentOptions(agents, current, s.agent?.name),
          ),
        ),
        el('div', { class: 'agent-role muted small' }, s.mode === 'inline' ? 'o agenX faz, sem subagente' : role),
      ),
      el(
        'td',
        {},
        el('select', { class: 'model-select', style: `--tier:${TIER_VAR[s.model]}`, disabled: isLocked, 'aria-label': `Modelo de ${s.id}`, onchange: e => send(s, { model: e.target.value }) }, meta.models.map(m => opt(m, m, s.model))),
      ),
      el(
        'td',
        {},
        el('select', { disabled: isLocked, 'aria-label': `Effort de ${s.id}`, onchange: e => send(s, { effort: e.target.value }) }, meta.efforts.map(m => opt(m, m, s.effort))),
        s.agent && s.isPinned && s.mode !== 'inline'
          ? el(
              'button',
              {
                type: 'button',
                class: 'save-default',
                title: `Vale para esta run. Clique para gravar ${s.model}/${s.effort} como padrão de ${s.agent.name} no cérebro, na faixa desta complexidade.`,
                onclick: async () => {
                  const r = await postRaw({ type: 'save-agent-default', stepId: s.id })
                  if (r) toast(r.text ?? 'Padrão salvo')
                },
              },
              '★ padrão',
            )
          : null,
      ),
      el('td', {}, el('input', { class: 'wave', type: 'number', min: '1', value: String(s.wave), disabled: isLocked, 'aria-label': `Onda de ${s.id}`, onchange: e => send(s, { wave: Number(e.target.value) }) })),
      el(
        'td',
        {},
        el('input', {
          class: 'deps',
          value: s.dependsOn.join(', '),
          placeholder: '—',
          disabled: isLocked,
          'aria-label': `Dependências de ${s.id}`,
          onchange: e => send(s, { dependsOn: e.target.value.split(',').map(x => x.trim()).filter(Boolean) }),
        }),
      ),
      el('td', {}, el('span', { class: `dot-status ds-${s.status}`, title: s.note ?? '' }, STEP_PT[s.status] ?? s.status)),
      el('td', {}, el('button', { class: 'icon-btn', title: 'Remover etapa', 'aria-label': `Remover ${s.id}`, disabled: isLocked, onclick: () => post({ type: 'remove-step', stepId: s.id }) }, '✕')),
    )
  })
  $('flow-body').replaceChildren(...rows)
  const lockAdd = isTerminal(run.status)
  const pick = $('add-agent')
  const chosen = pick.value
  pick.replaceChildren(...agentOptions(teamAgents(run), chosen || '', null))
  if (chosen) pick.value = chosen
  for (const id of ['add-id', 'add-title', 'add-agent', 'add-wave']) $(id).disabled = lockAdd
  $('add-form').querySelector('button').disabled = lockAdd
}

function renderProfiles(run) {
  $('profiles').replaceChildren(
    ...S.meta.profiles.map(p =>
      el(
        'button',
        {
          role: 'radio',
          'aria-checked': String(p === run.profile),
          class: p === run.profile ? 'on' : '',
          disabled: isTerminal(run.status),
          onclick: () => p !== run.profile && post({ type: 'set-profile', profile: p }),
        },
        p,
      ),
    ),
  )
}

function renderModes(run) {
  const current = run.flowMode ?? 'padrao'
  $('modes').replaceChildren(
    ...(S.meta.flowModes ?? []).map(m =>
      el(
        'button',
        {
          role: 'radio',
          'aria-checked': String(m === current),
          class: m === current ? 'on' : '',
          disabled: isTerminal(run.status),
          onclick: () => m !== current && post({ type: 'set-flow-mode', flowMode: m }),
        },
        S.meta.flowModeLabels?.[m] ?? m,
      ),
    ),
  )
}

function renderMix(run) {
  const steps = run.steps.filter(s => s.status !== 'skipped' && s.mode === 'agent')
  const weight = S.meta.tierWeight
  const by = Object.fromEntries(S.meta.models.map(m => [m, steps.filter(s => s.model === m)]))
  const total = steps.reduce((n, s) => n + weight[s.model], 0) || 1
  $('mix').replaceChildren(...S.meta.models.filter(m => by[m].length).map(m => el('span', { style: `width:${(by[m].reduce((n, s) => n + weight[s.model], 0) / total) * 100}%;background:${TIER_VAR[m]}`, title: m })))
  $('mix-legend').replaceChildren(...S.meta.models.map(m => el('span', {}, el('i', { style: `background:${TIER_VAR[m]}` }), `${m} × ${by[m].length}`)))
  const used = run.steps.reduce((n, s) => n + (s.usage ? s.usage.input + s.usage.output + s.usage.cacheRead + s.usage.cacheWrite : 0), 0)
  const inline = run.steps.filter(s => s.mode === 'inline').length
  $('tokens').textContent = `Peso relativo por tier (haiku 1 · sonnet 3 · opus 5), não preço.${inline ? ` ${inline} etapa(s) inline no modelo da sessão.` : ''}${used ? ` Tokens dos subagentes até agora: ${Math.round(used / 1000)}k.` : ''}`
}

/** A log line; the brain's lines link to the note the agenX read or wrote. */
function logText(text) {
  const m = /^cérebro: (leu|escreveu) (.+?\.md)(#.*)?$/.exec(text)
  if (!m) return text
  return el('span', { class: 'log-brain' }, `◎ ${m[1]} `, el('a', { href: brainHref(m[2]) }, m[2].replace(/\.md$/, '')), m[3] ?? '')
}

function renderLog(run) {
  $('log').replaceChildren(
    ...[...run.events]
      .reverse()
      .slice(0, 80)
      .map(e => el('li', {}, el('time', {}, time(e.at)), el('span', {}, el('span', { class: `by by-${e.by}` }, e.by), ' ', logText(e.text)))),
  )
}

// ------------------------------------------------------------ actions

$('approve').onclick = () => post({ type: 'approve', revision: S.run?.revision })
$('ask-changes').onclick = () => {
  $('reject-form').hidden = false
  $('reject-reason').focus()
}
$('reject-cancel').onclick = () => ($('reject-form').hidden = true)
$('reject-form').onsubmit = async e => {
  e.preventDefault()
  const reason = $('reject-reason').value.trim()
  if (!reason) return $('reject-reason').focus()
  if (await post({ type: 'reject', reason })) {
    $('reject-reason').value = ''
    $('reject-form').hidden = true
    toast('Pedido enviado ao agenX')
  }
}
$('pause').onclick = () => post({ type: S.run?.status === 'paused' ? 'resume' : 'pause' })

let armTimer
$('cancel').onclick = e => {
  const b = e.currentTarget
  if (!b.classList.contains('armed')) {
    b.classList.add('armed')
    b.textContent = 'Confirmar?'
    armTimer = setTimeout(() => {
      b.classList.remove('armed')
      b.textContent = 'Cancelar'
    }, 3000)
    return
  }
  clearTimeout(armTimer)
  b.classList.remove('armed')
  b.textContent = 'Cancelar'
  post({ type: 'cancel' })
}

$('add-form').onsubmit = async e => {
  e.preventDefault()
  const who = $('add-agent').value
  if (!who) return toast('Escolha o agente da nova etapa', true)
  const step = { id: $('add-id').value.trim(), title: $('add-title').value.trim(), wave: Number($('add-wave').value) || 1, ...(who === INLINE ? { mode: 'inline', role: 'builder' } : { agentName: who }) }
  if (await post({ type: 'add-step', step })) {
    $('add-id').value = ''
    $('add-title').value = ''
  }
}

$('start-form').onsubmit = async e => {
  e.preventDefault()
  const prompt = $('start-prompt').value.trim()
  if (!prompt) return $('start-prompt').focus()
  const isOpen = Boolean(sessionOf(S.sid)?.isAlive)
  $('start-submit').disabled = true
  const ok = await sendTask({ prompt, open: !isOpen, flowMode: $('start-mode').value, profile: $('start-profile').value })
  $('start-submit').disabled = false
  if (ok) $('start-prompt').value = ''
}
$('start-prompt').onkeydown = e => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) $('start-form').requestSubmit()
}
$('start-pending-cancel').onclick = () => sendTask({ cancel: true })

window.addEventListener('hashchange', route)

window.addEventListener('resize', () => {
  fitTeam()
  if (S.run) renderJourney(S.run)
})

document.addEventListener('focusout', () => {
  setTimeout(() => {
    if (S.isTableDirty && S.run && !document.activeElement?.closest('#flow-body')) renderTable(S.run)
  }, 50)
})

// ------------------------------------------------------------ animation

/** The mascot's state for each pose of the journey. */
const MOOD = { walk: 'work', work: 'work', wait: 'wait', win: 'done', fail: 'fail', idle: 'idle' }

function frame(now) {
  const run = S.run
  const isBusy = S.sessions.some(s => isRunning(s) && s.run.running > 0)
  agenxOn($('logo'), { state: 'idle' })
  agenxOn($('rail-sprite'), { state: isBusy ? 'work' : 'idle' })
  drawAllHolos()
  if (S.view === 'sessions' && !$('sessions-empty').hidden) agenxOn($('empty-sessions-sprite'), { state: 'idle' })
  if (S.view === 'flow' && !$('start').hidden) agenxOn($('start-sprite'), { state: 'wait' })
  if (S.view === 'flow' && !$('empty').hidden) agenxOn($('empty-sprite'), { state: 'wait' })
  if (S.view === 'flow' && run && !$('content').hidden) {
    const p = pose(run, now)
    agenxOn($('walker-mascot'), { state: MOOD[p] ?? 'idle' })
    const say = sayFor(run, p)
    if ($('walker-say').textContent !== say) {
      $('walker-say').textContent = say
      fitSay()
    }
    $('walker').classList.toggle('triumph', p === 'win')
  }
  requestAnimationFrame(frame)
}

// ------------------------------------------------------------ start

async function start() {
  S.meta = await (await fetch('/api/meta')).json()
  connectSessions()
  mountBrain({ toast })
  mountTeam({
    toast,
    onApprove: () => post({ type: 'approve', revision: S.run?.revision }),
    onShowFlow: () => (location.hash = `#/sessao/${encodeURIComponent(S.sid)}/fluxo`),
  })
  route()
  // Relative times ("há 5 min") age even when nothing changes.
  setInterval(() => {
    renderLists()
    if (S.view === 'flow') renderSessionHead()
  }, 30_000)
  requestAnimationFrame(frame)
}

start()
