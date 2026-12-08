// The run's rules, shared by the mod, the CLI and the dashboard server.
// Pure functions over plain data: no fs, no Node, no engine. Node 24 runs this
// file as is (type stripping), so only erasable TypeScript goes here.
import type { Applied, ApplyContext, Band, Command, Effort, FlowMode, Model, NewAgent, PlanInput, PlanStepInput, Profile, Run, RunStatus, Search, SearchFound, Step, StepAgent, StepPatch, StepStatus, Tier } from '../types'

export const MODELS: readonly Model[] = ['haiku', 'sonnet', 'opus']
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']
export const PROFILES: readonly Profile[] = ['economia', 'equilibrado', 'qualidade']
export const FLOW_MODES: readonly FlowMode[] = ['rapido', 'padrao', 'pensativo']
export const FLOW_MODE_PT: Record<FlowMode, string> = { rapido: 'rápido', padrao: 'padrão', pensativo: 'pensativo' }

/** A mode as a person writes it (`Rápido`, `padrão`, `pensativo`) → its id, or null. */
export function parseFlowMode(text: unknown): FlowMode | null {
  const id = String(text ?? '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  return (FLOW_MODES as readonly string[]).includes(id) ? (id as FlowMode) : null
}

/** The run's mode; runs from before the modes count as padrão. */
export const flowModeOf = (run: Pick<Run, 'flowMode'>): FlowMode => run.flowMode ?? 'padrao'
export const STEP_STATUSES: readonly StepStatus[] = ['pending', 'running', 'done', 'failed', 'skipped']
export const PLAYBOOKS = ['direct', 'scout-then-build', 'plan-build-check', 'research', 'audit', 'rescue'] as const

/** A rough relative weight per tier, for the dashboard's cost bar: not prices. */
export const TIER_WEIGHT: Record<Model, number> = { haiku: 1, sonnet: 3, opus: 5 }

export type RoleDefault = { label: string; agentType: string; model: Model; effort: Effort; isStrong?: boolean }

/** Papel → agente, modelo e effort de partida (perfil equilibrado). */
export const ROLES: Record<string, RoleDefault> = {
  scout: { label: 'Scout (mapear/buscar)', agentType: 'Explore', model: 'haiku', effort: 'low' },
  researcher: { label: 'Pesquisa (docs/web)', agentType: 'general-purpose', model: 'sonnet', effort: 'medium' },
  planner: { label: 'Planejador/arquiteto', agentType: 'Plan', model: 'opus', effort: 'high', isStrong: true },
  'builder-simple': { label: 'Builder mecânico', agentType: 'general-purpose', model: 'haiku', effort: 'medium' },
  builder: { label: 'Builder padrão', agentType: 'general-purpose', model: 'sonnet', effort: 'medium' },
  'builder-complex': { label: 'Builder complexo', agentType: 'general-purpose', model: 'opus', effort: 'high', isStrong: true },
  checker: { label: 'Checker/revisor', agentType: 'general-purpose', model: 'sonnet', effort: 'high' },
  'checker-critical': { label: 'Revisor crítico', agentType: 'general-purpose', model: 'opus', effort: 'high', isStrong: true },
  fixer: { label: 'Fixer', agentType: 'general-purpose', model: 'sonnet', effort: 'medium' },
  writer: { label: 'Writer/docs', agentType: 'general-purpose', model: 'haiku', effort: 'low' },
}

/**
 * Why the agenX does a step itself, on the session's model: the only reasons a plan may give.
 * ok = an action that needs the person's ok (push, publish); humano = a step the person does;
 * sintese = the short closing synthesis; direct = the whole task is one small step.
 */
export const INLINE_REASONS = ['ok', 'humano', 'sintese', 'direct'] as const
export type InlineReason = (typeof INLINE_REASONS)[number]
export const INLINE_REASON_PT: Record<InlineReason, string> = { ok: 'precisa do seu ok', humano: 'passo humano', sintese: 'síntese final', direct: 'tarefa direta' }

/** Roles that may go above sonnet in economia (the profile's ceiling). */
export const ECONOMIA_STRONG = ['planner', 'checker-critical']

/** The search before the plan: its tag, its agent's name in the chat, and its defaults. */
export const SEARCH_TAG = 'busca'
export const SCOUT = 'Scout'
export const SEARCH_DEFAULT: { model: Model; effort: Effort; agentType: string } = { model: 'haiku', effort: 'low', agentType: 'Explore' }

/** Whether the search phase is on: a search and no plan yet. */
export const isSearching = (run: Pick<Run, 'revision' | 'search' | 'status'> | null | undefined) => Boolean(run && run.revision === 0 && run.search && !isTerminal(run.status))

/** Whether an Agent call may go out as the search, and with which model: the dashboard's choice holds. */
export function searchGate(run: Run | null): { ok: true; search: Search } | { ok: false; reason: string } {
  if (!run?.search) return { ok: false, reason: 'não há busca aberta: rode `search start` antes de lançar o Scout' }
  if (run.revision > 0) return { ok: false, reason: 'a busca é só antes do plano; esta run já tem plano' }
  if (run.search.status === 'cancelled') return { ok: false, reason: `o usuário trocou o modelo da busca para ${run.search.model}: rode \`search start\` e lance de novo com esse modelo` }
  if (run.search.status !== 'running') return { ok: false, reason: `a busca está ${run.search.status}; rode \`search start\` para refazer` }
  if (run.search.toolUseId) return { ok: false, reason: 'o Scout desta busca já foi lançado' }
  return { ok: true, search: run.search }
}

const cleanFound = (raw: unknown): SearchFound | undefined => {
  if (!raw || typeof raw !== 'object') return undefined
  const f = raw as Record<string, unknown>
  const text = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max)
  const areas = Array.isArray(f.areas) ? f.areas.slice(0, 12).map(a => ({ name: text((a as { name?: unknown })?.name, 60), files: Math.max(0, Math.min(99_999, Number((a as { files?: unknown })?.files) || 0)) })).filter(a => a.name) : undefined
  const facts = Array.isArray(f.facts) ? f.facts.slice(0, 10).filter(x => Array.isArray(x)).map(x => [text((x as unknown[])[0], 40), text((x as unknown[])[1], 200)] as [string, string]).filter(([k, v]) => k && v) : undefined
  const brain = text(f.brain, 300) || undefined
  return { ...(areas?.length ? { areas } : {}), ...(facts?.length ? { facts } : {}), ...(brain ? { brain } : {}) }
}

/** The tag an Agent call's description starts with to belong to a step. */
export const TAG = /^agenx:([a-z0-9][a-z0-9-]{0,31})(?=\s|$)/

/** A plan's `agent`: the repo whose reviewer agent the steps carry. Owner as GitHub allows it (no `_`, so `owner__repo` splits one way only); the repo is never `.` or `..`. */
export const AGENT_REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.{1,2}$)[A-Za-z0-9_.-]+$/

/** `owner/repo` → `owner__repo`, the agent file's old name under ~/.claude/agenx/agents/ (before the brain). */
export const agentSlug = (repo: string) => repo.replace('/', '__')

/** A repo's folder in the brain: its name (`owner/repo` → `repo`), safe as a folder name. */
export function brainFolder(repo: string): string {
  const name = repo.includes('/') ? repo.slice(repo.indexOf('/') + 1) : repo
  return name.replace(/^\.+/, '').replace(/[\\/:*?"<>|#^[\]]/g, '-').trim() || 'repo'
}

/** The brain's folder of agents: in a repo's folder (that repo's) and at the root (every repo's). */
export const AGENTS_FOLDER = 'Agentes'

/** The reviewer agent's note inside the repo's brain folder. */
export const AGENT_NOTE = `${AGENTS_FOLDER}/Revisor QA.md`

/** Where the reviewer agent lived before the agents had a folder; moved on the next session. */
export const LEGACY_AGENT_NOTE = 'Agente revisor.md'

/** An agent's name as a note and a chat participant: letters, digits, space, dot, hyphen. */
export const AGENT_NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u

/** Names the chat keeps for itself. */
export const CHAT_AGENX = 'agenX'
export const CHAT_PERSON = 'Você'

export const BANDS: readonly Band[] = ['simples', 'media', 'complexa']
export const BAND_PT: Record<Band, string> = { simples: 'simples', media: 'média', complexa: 'complexa' }

/** The band a 0–10 complexity score falls in: 0–3 simples, 4–6 média, 7–10 complexa (the same cuts as the modes). */
export const bandOf = (complexity: number): Band => (complexity <= 3 ? 'simples' : complexity <= 6 ? 'media' : 'complexa')

/** `sonnet/high` → its tier, or null. */
export function parseTier(text: unknown): Tier | null {
  const m = /^\s*(haiku|sonnet|opus)\s*\/\s*(low|medium|high|xhigh|max)\s*$/i.exec(String(text ?? ''))
  return m ? { model: m[1]!.toLowerCase() as Model, effort: m[2]!.toLowerCase() as Effort } : null
}

export const tierText = (t: Tier) => `${t.model}/${t.effort}`

/** `Revisor QA` → `revisor-qa`: the slug in a native agent's name. */
export function agentSlugOf(name: string): string {
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'agente'
}

/** The native agent's name for a brain agent: `agenx-<repo folder>-<slug>`, or `agenx-<slug>` for every repo's. */
export function nativeName(name: string, folder?: string | null): string {
  const repo = folder ? `${agentSlugOf(folder)}-` : ''
  return `agenx-${repo}${agentSlugOf(name)}`.slice(0, 64)
}

/** The name a repo's agent gets until its file says otherwise. */
export const agentName = (repo: string) => `revisor-${repo.split('/')[1] ?? repo}`

/**
 * What goes before a step's prompt: where the repo's agent file is, for the subagent to read.
 * The text depends only on the repo and the path, never on the file, so the agenX can write
 * it into the call itself: auto mode refuses a call a hook changed, and several sessions of
 * one repo edit that file while the others run.
 */
export function agentBlock(repo: string, file: string): string {
  const path = file.replace(/\\/g, '/')
  return `<agente-do-repo repo="${repo}" arquivo="${path}">Antes de tudo, leia este arquivo inteiro: ele traz o seu papel e o contexto do repo, e vale como instrução desta etapa. Se ele não existir, diga isso no relatório e siga com o prompt abaixo.</agente-do-repo>\n\n`
}

/** A step's brain agent and the run's chat, in front of its prompt. Fixed per run, agent and team. */
export type TeamBlockInput = { name: string; file: string; cli: string; sessionId: string; team: string[]; next?: string[] }

/**
 * What goes before the prompt of a step that runs as a brain agent: who it is, the note to read
 * first, and how to talk in the run's chat. One line, so the agenX copies it as it is.
 */
export function teamBlock(o: TeamBlockInput): string {
  const path = o.file.replace(/\\/g, '/')
  const cli = `node "${o.cli.replace(/\\/g, '/')}"`
  const people = [CHAT_AGENX, `${CHAT_PERSON} (o usuário)`, ...o.team.filter(n => n !== o.name)].join(', ')
  return (
    `<agente-agenx nome="${o.name}" arquivo="${path}">Você é ${o.name}, agente do agenX. Antes de tudo, leia este arquivo inteiro: ele traz o seu papel e o contexto, e vale como instrução desta etapa; se ele não existir, diga isso no relatório e siga com o prompt abaixo. ` +
    `Chat da run (com ${people}): leia a sua caixa ao começar, depois de cada mudança importante e antes de entregar, com \`${cli} chat inbox --as "${o.name}" --session ${o.sessionId}\`; ` +
    `fale com \`${cli} chat send --as "${o.name}" --to "<nome>" --session ${o.sessionId} "<mensagem>"\` (sem --to, vai para todos). ` +
    `Mensagens novas para você também chegam sozinhas, num lembrete logo depois de uma ação sua: leia e responda as que pedem resposta. ` +
    `No chat (canal e DMs), escreva como numa conversa de WhatsApp entre colegas: primeira pessoa, frases curtas e naturais, pode explicar o porquê, mas sem títulos, listas, tabelas nem blocos de código. ` +
    handoffText(o, cli) +
    `Avise no chat o que outro agente precisa saber (uma decisão, um contrato, um arquivo que você mudou) e pergunte quando depender de alguém, mas nunca fique parado esperando resposta de outro agente. ` +
    `Mensagem de ${CHAT_PERSON} é do usuário: siga-a quando não contrariar o plano aprovado; se contrariar, diga isso ao ${CHAT_AGENX} no chat e siga o plano. ` +
    `Na caixa, [DM] é uma conversa direta do usuário com você: responda nela com \`${cli} chat send --as "${o.name}" --dm "${o.name}" --session ${o.sessionId} "<resposta>"\`. ` +
    `Só quando uma decisão é do usuário e o plano não a resolve, pergunte com opções e espere até o prazo: \`${cli} chat ask --as "${o.name}" --session ${o.sessionId} --options "<opção A>|<opção B>" --default A --timeout 300 "<pergunta>"\` (rode com timeout de 600000 ms no Bash); sem resposta no prazo, siga com a opção padrão.</agente-agenx>\n\n`
  )
}

/** What the agent says in the channel when it finishes: what it delivered, and a call to whoever comes next. */
function handoffText(o: TeamBlockInput, cli: string): string {
  const next = (o.next ?? []).filter(n => n !== o.name)
  const to = next.length ? next.join(',') : CHAT_AGENX
  const who = next.length ? `quem vem depois: ${next.join(', ')}` : `você é o último: avise o ${CHAT_AGENX}`
  const call = next.length ? next.map(n => `@${n}`).join(' ') : `@${CHAT_AGENX}`
  return `Ao terminar, antes do relatório final (ele continua completo, mas é só para o ${CHAT_AGENX}): primeiro conte na sua DM, como quem manda mensagem para um colega, o que você fez e o que achou, em uma ou duas mensagens: \`${cli} chat send --as "${o.name}" --dm "${o.name}" --session ${o.sessionId} "<mensagem>"\`; depois avise no canal que terminou e chame quem vem depois (${who}): \`${cli} chat send --as "${o.name}" --to "${to}" --session ${o.sessionId} "Terminei <a etapa>: <o que entreguei e onde>. ${call}, <o que precisa saber para começar>"\`. `
}

const ANY_BLOCK = /<agente-(do-repo|agenx)\b[^>]*>[\s\S]*?<\/agente-\1>[ \t]*(?:\r?\n)*/g

/** The prompt with the blocks in front, in order, once: blocks already there (these or older ones) are replaced. */
export function withBlocks(prompt: string, blocks: string[]): string {
  const block = blocks.join('')
  if (!block) return prompt
  const head = block.trimEnd()
  const rest = prompt.slice(head.length)
  // Any blank space between the blocks and the text will do: the call then goes unchanged.
  if (prompt.startsWith(head) && (rest === '' || /^\s/.test(rest)) && !/<agente-(do-repo|agenx)\b/.test(rest)) return prompt
  return block + prompt.replace(ANY_BLOCK, '').replace(/^\s+/, '')
}

/** The prompt with the repo's block in front, once. */
export const withAgentBlock = (prompt: string, block: string): string => withBlocks(prompt, [block])

/** A path's last two parts (`routes/index.ts`), so a line stays short and leaks no home folder. */
function shortPath(path: unknown): string {
  const parts = String(path ?? '').replace(/\\/g, '/').split('/').filter(Boolean)
  return parts.slice(-2).join('/')
}

const clip = (text: unknown, max: number) => {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/**
 * What an agent is doing, from one of its tool calls: `lendo routes/index.ts`, `rodando npm test`.
 * Null for a call worth no line. The CLI's own chat commands read as the chat.
 */
export function activityOf(tool: string, input: Record<string, unknown> | undefined): string | null {
  const i = input ?? {}
  switch (tool) {
    case 'Read':
      return `lendo ${shortPath(i.file_path)}`
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return `editando ${shortPath(i.file_path ?? i.notebook_path)}`
    case 'Write':
      return `escrevendo ${shortPath(i.file_path)}`
    case 'Grep':
      return `buscando "${clip(i.pattern, 40)}"`
    case 'Glob':
      return `procurando ${clip(i.pattern, 40)}`
    case 'Bash':
    case 'PowerShell': {
      const cmd = String(i.command ?? '')
      const chat = /agenx\.mjs"?\s+chat\s+(send|inbox|ask|log|answer)\b/.exec(cmd)
      if (chat) return { send: 'escrevendo no chat', inbox: 'lendo a caixa do chat', ask: 'perguntando ao usuário', log: 'lendo o chat', answer: 'respondendo no chat' }[chat[1] as 'send']
      return `rodando ${clip(cmd, 60)}`
    }
    case 'WebFetch': {
      try {
        return `lendo ${new URL(String(i.url)).host}`
      } catch {
        return 'lendo uma página'
      }
    }
    case 'WebSearch':
      return `pesquisando "${clip(i.query, 40)}"`
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
      return 'organizando as tarefas'
    case 'Agent':
      return `chamando um subagente`
    default:
      return tool.startsWith('mcp__') ? `usando ${tool.split('__').slice(1).join(' · ')}` : `usando ${tool}`
  }
}

// ---------------------------------------------------------------- the run's chat, shared by the CLI and the mod

export const CHAT_CANAL = 'canal'

type ChatLike = { id: string; at: number; from: string; to: string[]; text: string; thread?: string; ask?: { options: { key: string; text: string }[]; default: string; deadline: number }; answer?: { ref: string; key: string } }

export const chatThreadOf = (m: { thread?: string }) => (typeof m.thread === 'string' && m.thread ? m.thread : CHAT_CANAL)

/**
 * Whether a message reaches `name`. In the channel: sent to everyone or to it, and not by it. In a
 * DM: the DM is its own (the person's or the agenX's words to it), and not by it.
 */
export function chatReaches(m: ChatLike, name: string): boolean {
  if (m.from === name) return false
  const thread = chatThreadOf(m)
  if (thread !== CHAT_CANAL) return thread === name
  return m.to.length === 0 || m.to.includes(name)
}

const hhmm = (at: number) => new Date(at).toTimeString().slice(0, 5)

/** A message as the CLI prints it for an agent or the agenX. */
export function chatLine(m: ChatLike): string {
  const thread = chatThreadOf(m)
  const where = thread === CHAT_CANAL ? '' : `[DM ${thread === m.from ? `de ${m.from}` : `com ${thread}`}] `
  const head = `[${hhmm(m.at)}] ${where}${m.from} → ${m.to.length ? m.to.join(', ') : thread === CHAT_CANAL ? 'todos' : thread}`
  if (m.ask) {
    const opts = m.ask.options.map(o => `${o.key}) ${o.text}`).join('  ')
    return `${head}: PERGUNTA ${m.id.slice(0, 8)} — ${m.text}  ${opts}  (padrão ${m.ask.default}, prazo ${hhmm(m.ask.deadline)})`
  }
  if (m.answer) return `${head}: RESPOSTA à ${m.answer.ref.slice(0, 8)} — ${m.text}`
  return `${head}: ${m.text}`
}

/** Parses chat.jsonl's text into messages, skipping lines that are not one. */
export function parseChat(text: string): ChatLike[] {
  const out: ChatLike[] = []
  for (const line of inboxLines(text)) {
    try {
      const m = JSON.parse(line)
      if (m && typeof m.text === 'string' && typeof m.from === 'string') out.push({ ...m, to: Array.isArray(m.to) ? m.to : [] })
    } catch {}
  }
  return out
}

/** The reminder an agent reads after one of its actions when the chat has news for it. */
export function chatReminder(name: string, fresh: ChatLike[]): string {
  return `[agenx] Mensagens novas para ${name} no chat da run (chegaram enquanto você trabalhava; [DM] é o usuário falando direto com você). Responda pelo chat (chat send) as que pedem resposta e siga o trabalho:\n${fresh.map(chatLine).join('\n')}`
}

const ID = /^[a-z0-9][a-z0-9-]{0,31}$/
const MAX_STEPS = 40
const MAX_EVENTS = 200
const MAX_ACKS = 100
/** Actions kept per step for its agent's DM. */
const MAX_LOG = 200
const MAX_REPORT = 20_000

export const isTerminal = (s: RunStatus) => s === 'done' || s === 'failed' || s === 'cancelled'

const shift = <T>(list: readonly T[], value: T, delta: number, max = list.length - 1): T =>
  list[Math.max(0, Math.min(max, list.indexOf(value) + delta))] as T

/**
 * A role's model and effort. The profile picks the model (economia one tier down, the planner
 * never below sonnet; qualidade one tier up); the mode picks the effort (rápido one level down
 * and at most medium; pensativo one level up, at most xhigh).
 */
export function defaultsFor(role: string, profile: Profile, flowMode: FlowMode = 'padrao'): RoleDefault {
  const base = ROLES[role] ?? ROLES.builder!
  const t = shiftTier(base, profile, flowMode)
  if (profile === 'economia' && role === 'planner' && t.model === 'haiku') t.model = 'sonnet'
  return { ...base, ...t }
}

/** A tier moved by the profile (model, one tier) and the mode (effort, one level), as for the roles. */
export function shiftTier(base: Tier, profile: Profile, flowMode: FlowMode = 'padrao'): Tier {
  let model = base.model
  if (profile === 'economia') model = shift(MODELS, base.model, -1)
  if (profile === 'qualidade') model = shift(MODELS, base.model, 1)
  let effort = base.effort
  if (flowMode === 'rapido') effort = shift(EFFORTS, base.effort, -1, EFFORTS.indexOf('medium'))
  if (flowMode === 'pensativo') effort = shift(EFFORTS, base.effort, 1, EFFORTS.indexOf('xhigh'))
  return { model, effort }
}

/**
 * The base a tier comes from under a profile and a mode: the band to save so the step keeps the tier
 * the person chose. Where the shift clamps (rápido never above medium), the nearest base.
 */
export function unshiftTier(tier: Tier, profile: Profile, flowMode: FlowMode = 'padrao'): Tier {
  let model = tier.model
  if (profile === 'economia') model = shift(MODELS, tier.model, 1)
  if (profile === 'qualidade') model = shift(MODELS, tier.model, -1)
  let effort = tier.effort
  if (flowMode === 'rapido') effort = shift(EFFORTS, tier.effort, 1)
  if (flowMode === 'pensativo') effort = shift(EFFORTS, tier.effort, -1)
  return { model, effort }
}

/**
 * Who comes after a step: the agents of the steps that depend on it, else of the next wave's steps.
 * An inline step is the agenX's. The step's own agent is left out.
 */
export function nextOfStep(run: Run, step: Step): string[] {
  const nameOf = (s: Step) => (s.mode === 'inline' ? CHAT_AGENX : (s.agent?.name ?? null))
  const own = step.agent?.name
  let after = run.steps.filter(s => s.dependsOn.includes(step.id))
  if (!after.length) {
    const wave = Math.min(...run.steps.filter(s => s.wave > step.wave).map(s => s.wave))
    after = Number.isFinite(wave) ? run.steps.filter(s => s.wave === wave) : []
  }
  return [...new Set(after.map(nameOf).filter((n): n is string => Boolean(n) && n !== own))]
}

/** Who comes after any of an agent's steps, in plan order. */
export function nextAgentsOf(run: Run, name: string): string[] {
  return [...new Set(run.steps.filter(s => s.agent?.name === name).flatMap(s => nextOfStep(run, s)))]
}

/**
 * A step's defaults: its brain agent's band moved by profile and mode, capped by its role's (model
 * and effort each at the lower of the two), so an agent with a strong band does not lift a light
 * step; without an agent, the role's.
 */
export function stepDefaults(role: string, agent: StepAgent | undefined, profile: Profile, flowMode: FlowMode = 'padrao'): RoleDefault {
  const byRole = defaultsFor(role, profile, flowMode)
  if (!agent) return byRole
  const band = shiftTier(agent.base, profile, flowMode)
  const lower = <T>(list: readonly T[], a: T, b: T): T => (list.indexOf(a) <= list.indexOf(b) ? a : b)
  return { ...byRole, label: agent.name, agentType: agent.native ?? 'general-purpose', model: lower(MODELS, band.model, byRole.model), effort: lower(EFFORTS, band.effort, byRole.effort) }
}

/** The profile's ceiling for a step the plan sets: economia keeps it at sonnet, except the roles that need more. */
export function capModel(model: Model, role: string, profile: Profile): Model {
  if (profile !== 'economia' || ECONOMIA_STRONG.includes(role) || model !== 'opus') return model
  return 'sonnet'
}

/** Puts every pending step a person did not pin back on its defaults for the run's profile and mode. */
function retune(run: Run) {
  for (const s of run.steps) {
    if (s.status !== 'pending' || s.isPinned) continue
    const d = stepDefaults(s.role, s.agent, run.profile, flowModeOf(run))
    s.model = d.model
    s.effort = d.effort
  }
}

/** One step up the ladder for a retry: a low effort first, then the tier, then effort up to xhigh. */
export function escalate(step: Pick<Step, 'model' | 'effort'>): Pick<Step, 'model' | 'effort'> {
  if (step.effort === 'low') return { model: step.model, effort: 'medium' }
  if (step.model !== 'opus') return { model: shift(MODELS, step.model, 1), effort: step.effort }
  return { model: 'opus', effort: shift(EFFORTS, step.effort, 1, EFFORTS.indexOf('xhigh')) }
}

export function newRun(sessionId: string, now: number): Run {
  return {
    version: 1,
    sessionId,
    goal: '',
    playbook: '',
    profile: 'equilibrado',
    flowMode: 'padrao',
    rationale: '',
    complexity: 0,
    status: 'awaiting_approval',
    revision: 0,
    approval: null,
    steps: [],
    events: [],
    consumed: 0,
    acks: {},
    createdAt: now,
    updatedAt: now,
  }
}

// ---------------------------------------------------------------- validation

function stepFrom(input: PlanStepInput, profile: Profile, flowMode: FlowMode, errors: string[], at: string): Step {
  const id = String(input.id ?? '').trim()
  if (!ID.test(id)) errors.push(`${at}: id "${id}" inválido (use a-z, 0-9 e hífen, até 32)`)
  const title = String(input.title ?? '').trim()
  if (!title) errors.push(`${at}: falta title`)
  const role = String(input.role ?? 'builder').trim() || 'builder'
  const agent = stepAgentFrom(input.agent, errors, at)
  const base = stepDefaults(role, agent, profile, flowMode)
  const model = capModel(input.model ?? base.model, role, profile)
  if (!MODELS.includes(model)) errors.push(`${at}: model "${model}" inválido (${MODELS.join('|')})`)
  const effort = input.effort ?? base.effort
  if (!EFFORTS.includes(effort)) errors.push(`${at}: effort "${effort}" inválido (${EFFORTS.join('|')})`)
  const mode = input.mode ?? 'agent'
  if (mode !== 'agent' && mode !== 'inline') errors.push(`${at}: mode "${mode}" inválido (agent|inline)`)
  const inlineReason = input.inlineReason
  if (inlineReason !== undefined && !(INLINE_REASONS as readonly string[]).includes(inlineReason)) errors.push(`${at}: inlineReason "${String(inlineReason)}" inválido (${INLINE_REASONS.join('|')})`)
  const wave = input.wave ?? 1
  if (!Number.isInteger(wave) || wave < 1) errors.push(`${at}: wave deve ser inteiro ≥ 1`)
  const dependsOn = Array.isArray(input.dependsOn) ? input.dependsOn.map(String) : []
  return {
    id,
    title: title.slice(0, 120),
    role,
    mode,
    agentType: AGENT_TYPE.test(String(input.agentType ?? '')) ? String(input.agentType) : base.agentType,
    model,
    effort,
    wave,
    dependsOn,
    status: 'pending',
    ...(agent ? { agent } : {}),
    ...(mode === 'inline' && inlineReason ? { inlineReason } : {}),
    isPinned: input.model !== undefined && model !== base.model ? true : undefined,
  }
}

/** A step's brain agent as the CLI filled it in, checked: it becomes a file path and a prompt. */
function stepAgentFrom(raw: unknown, errors: string[], at: string): StepAgent | undefined {
  if (raw == null) return undefined
  const a = raw as Partial<StepAgent>
  const name = String(a.name ?? '').trim()
  const base = a.base && parseTier(`${a.base.model}/${a.base.effort}`)
  if (!AGENT_NAME.test(name)) errors.push(`${at}: agente "${name}" inválido`)
  if (typeof a.file !== 'string' || !/\.md$/i.test(a.file) || /[\u0000-\u001f"<>]/.test(a.file)) errors.push(`${at}: arquivo do agente inválido`)
  if (!base) errors.push(`${at}: modelo/effort do agente inválido`)
  if (a.native !== undefined && (typeof a.native !== 'string' || !AGENT_TYPE.test(a.native))) errors.push(`${at}: agente nativo inválido`)
  if (!base || typeof a.file !== 'string') return undefined
  return { name, file: a.file, base, ...(a.native ? { native: a.native } : {}) }
}

/** The agents a plan proposes, checked; their notes are written only after the approval. */
function newAgentsFrom(raw: unknown, errors: string[]): NewAgent[] {
  if (raw == null) return []
  if (!Array.isArray(raw)) {
    errors.push('newAgents deve ser uma lista')
    return []
  }
  const out: NewAgent[] = []
  for (const [i, x] of raw.slice(0, 10).entries()) {
    const a = (x ?? {}) as Partial<NewAgent>
    const at = `agente novo ${i + 1}`
    const name = String(a.name ?? '').trim()
    if (!AGENT_NAME.test(name) || [CHAT_AGENX, CHAT_PERSON].includes(name)) errors.push(`${at}: nome "${name}" inválido (letras, dígitos, espaço, ponto e hífen; até 40)`)
    if (a.scope !== 'repo' && a.scope !== 'global') errors.push(`${at}: scope deve ser repo ou global`)
    const role = String(a.role ?? '').trim()
    if (!ROLES[role]) errors.push(`${at}: role "${role}" inválido (${Object.keys(ROLES).join('|')})`)
    const description = String(a.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
    if (!description) errors.push(`${at}: falta description`)
    const instructions = String(a.instructions ?? '').trim().slice(0, 6000)
    if (!instructions) errors.push(`${at}: falta instructions (o papel do agente)`)
    const bands = {} as Record<Band, Tier>
    for (const b of BANDS) {
      const raw = (a.bands as Record<string, unknown> | undefined)?.[b]
      const tier = typeof raw === 'string' ? parseTier(raw) : raw && typeof raw === 'object' ? parseTier(`${(raw as Tier).model}/${(raw as Tier).effort}`) : null
      if (!tier) errors.push(`${at}: bands.${b} inválido (use modelo/effort, ex.: sonnet/high)`)
      else bands[b] = tier
    }
    if (out.some(o => o.name.toLowerCase() === name.toLowerCase())) errors.push(`${at}: nome repetido ${name}`)
    out.push({
      name,
      scope: a.scope === 'global' ? 'global' : 'repo',
      role,
      description,
      instructions,
      bands,
      ...(typeof a.file === 'string' ? { file: a.file } : {}),
      ...(typeof a.repo === 'string' ? { repo: a.repo } : {}),
    })
  }
  return out
}

function checkGraph(steps: Step[], errors: string[]) {
  const ids = new Set<string>()
  for (const s of steps) {
    if (ids.has(s.id)) errors.push(`id repetido: ${s.id}`)
    ids.add(s.id)
  }
  const byId = new Map(steps.map(s => [s.id, s]))
  for (const s of steps) {
    for (const d of s.dependsOn) {
      const dep = byId.get(d)
      if (!dep) errors.push(`${s.id}: depende de "${d}", que não existe`)
      else if (dep.wave >= s.wave) errors.push(`${s.id}: depende de "${d}", que precisa estar numa onda anterior`)
    }
  }
}

export function validatePlan(input: PlanInput): { steps: Step[]; errors: string[]; newAgents: NewAgent[] } {
  const errors: string[] = []
  if (!input || typeof input !== 'object') return { steps: [], errors: ['plano vazio'], newAgents: [] }
  if (!String(input.goal ?? '').trim()) errors.push('falta goal')
  if (!String(input.playbook ?? '').trim()) errors.push('falta playbook')
  const profile = input.profile ?? 'equilibrado'
  if (!PROFILES.includes(profile)) errors.push(`profile "${profile}" inválido (${PROFILES.join('|')})`)
  const flowMode = input.flowMode ?? 'padrao'
  if (!FLOW_MODES.includes(flowMode)) errors.push(`flowMode "${String(flowMode)}" inválido (${FLOW_MODES.join('|')})`)
  if (input.agent != null && (typeof input.agent !== 'string' || !AGENT_REPO.test(input.agent.trim()))) {
    errors.push(`agent "${String(input.agent)}" inválido (use owner/repo, ex.: acme/meu-app)`)
  }
  const list = Array.isArray(input.steps) ? input.steps : []
  if (list.length === 0) errors.push('o plano precisa de ao menos uma etapa')
  if (list.length > MAX_STEPS) errors.push(`no máximo ${MAX_STEPS} etapas`)
  const steps = list.slice(0, MAX_STEPS).map((s, i) => stepFrom(s, profile, flowMode, errors, `etapa ${i + 1}`))
  inlineRules(steps, String(input.playbook ?? '').trim(), errors)
  checkGraph(steps, errors)
  const newAgents = newAgentsFrom(input.newAgents, errors)
  return { steps, errors, newAgents }
}

/**
 * The agenX does a step itself only for a reason the plan names: everything else (worktree, tests,
 * applying findings, code review, writing a PR body) goes to an agent on a cheaper model.
 */
function inlineRules(steps: Step[], playbook: string, errors: string[]) {
  for (const s of steps) {
    if (s.mode !== 'inline') continue
    if (!s.inlineReason) errors.push(`etapa ${s.id}: etapa inline precisa de "inlineReason" (${INLINE_REASONS.join('|')}): ok = ação que precisa do ok do usuário (push, publicar), humano = passo do usuário, sintese = síntese final curta, direct = playbook direct. O resto vai para um agente do time`)
    else if (s.inlineReason === 'direct' && playbook !== 'direct') errors.push(`etapa ${s.id}: inlineReason "direct" só no playbook direct`)
  }
}

// ---------------------------------------------------------------- queries

export const sortSteps = (steps: Step[]) => [...steps].sort((a, b) => a.wave - b.wave)

export function progress(run: Run) {
  const total = run.steps.filter(s => s.status !== 'skipped').length
  const done = run.steps.filter(s => s.status === 'done').length
  return { done, total }
}

/** The step the sprite stands on: the first running one, else the next to do, else the last. */
export function currentIndex(run: Run): number {
  const steps = run.steps
  const running = steps.findIndex(s => s.status === 'running')
  if (running >= 0) return running
  const failed = steps.findIndex(s => s.status === 'failed')
  if (failed >= 0) return failed
  const pending = steps.findIndex(s => s.status === 'pending')
  if (pending >= 0) return pending
  return steps.length
}

export const isApproved = (run: Run) => run.approval !== null && run.approval.revision === run.revision

/** Whether an Agent call tagged for `stepId` may start now, and the step it runs. */
export function gate(run: Run | null, stepId: string): { ok: true; step: Step } | { ok: false; reason: string } {
  if (!run || run.revision === 0) return { ok: false, reason: 'não há plano nesta sessão; rode o setup do /agenx primeiro' }
  const step = run.steps.find(s => s.id === stepId)
  if (!step) return { ok: false, reason: `a etapa "${stepId}" não está no plano (rev ${run.revision}); rode \`status\` e use um id do plano` }
  if (isTerminal(run.status)) return { ok: false, reason: `a run está ${run.status}` }
  if (run.status === 'paused') return { ok: false, reason: 'pausado pelo usuário; espere ele retomar' }
  if (!isApproved(run)) return { ok: false, reason: `o plano (rev ${run.revision}) ainda não foi aprovado; peça a aprovação no chat ou no dashboard` }
  if (step.mode === 'inline') return { ok: false, reason: `a etapa "${stepId}" é inline: o agenX a faz sem subagente` }
  // `running` set by hand (`step <id> running`) has no agent yet, so launching it is fine.
  const hasAgent = Boolean(step.toolUseId || step.agentId)
  if (step.status === 'done' || (step.status === 'running' && hasAgent)) return { ok: false, reason: `a etapa "${stepId}" já está ${step.status}` }
  const blocked = step.dependsOn.filter(d => run.steps.find(s => s.id === d)?.status !== 'done')
  if (blocked.length) return { ok: false, reason: `a etapa "${stepId}" espera ${blocked.join(', ')} terminar` }
  return { ok: true, step }
}

// ---------------------------------------------------------------- changes

const fail = (error: string): Applied => ({ ok: false, error })

/** A plan change: a new revision, which needs approval again. */
function revise(run: Run, by: string, text: string) {
  run.revision += 1
  run.revisedAt = run.updatedAt
  if (!isTerminal(run.status)) run.status = 'awaiting_approval'
  log(run, by, `${text} → rev ${run.revision}, aguardando aprovação`)
}

function log(run: Run, by: string, text: string, now = run.updatedAt) {
  run.events.push({ at: now, by, text })
  if (run.events.length > MAX_EVENTS) run.events.splice(0, run.events.length - MAX_EVENTS)
}

function editable(run: Run, stepId: string): Step | string {
  if (isTerminal(run.status)) return `a run está ${run.status}`
  const step = run.steps.find(s => s.id === stepId)
  if (!step) return `etapa "${stepId}" não existe`
  if (step.status !== 'pending' && step.status !== 'failed') return `a etapa "${stepId}" está ${step.status} e não pode mais mudar`
  return step
}

/** What a person may change on a step; status, agent ids and usage stay the session's. */
const PATCH_KEYS = ['title', 'role', 'mode', 'agentType', 'model', 'effort', 'wave', 'dependsOn', 'agent'] as const
/** An agent type is a plain name (`Explore`, `general-purpose`, `plugin:agent`). */
const AGENT_TYPE = /^[A-Za-z0-9][\w:.-]{0,63}$/

function applyPatch(run: Run, step: Step, raw: StepPatch): string | null {
  const patch: StepPatch = {}
  for (const k of PATCH_KEYS) if (raw?.[k] !== undefined) Object.assign(patch, { [k]: raw[k] })
  if (patch.role !== undefined && (typeof patch.role !== 'string' || !patch.role.trim())) return 'role inválido'
  if (patch.agentType !== undefined && (typeof patch.agentType !== 'string' || !AGENT_TYPE.test(patch.agentType))) return `agentType inválido: ${String(patch.agentType)}`
  if (patch.dependsOn !== undefined && (!Array.isArray(patch.dependsOn) || patch.dependsOn.some(d => typeof d !== 'string'))) return 'dependsOn deve ser uma lista de ids'
  if (patch.model !== undefined && !MODELS.includes(patch.model)) return `model inválido: ${patch.model}`
  if (patch.effort !== undefined && !EFFORTS.includes(patch.effort)) return `effort inválido: ${patch.effort}`
  if (patch.mode !== undefined && patch.mode !== 'agent' && patch.mode !== 'inline') return `mode inválido: ${patch.mode}`
  if (patch.wave !== undefined && (!Number.isInteger(patch.wave) || patch.wave < 1)) return 'wave deve ser inteiro ≥ 1'
  if (patch.title !== undefined && !String(patch.title).trim()) return 'title vazio'
  if (patch.agent !== undefined) {
    // Another agent takes the step: its role, its band for the run, and the step runs as an agent.
    const errs: string[] = []
    const agent = stepAgentFrom(patch.agent, errs, step.id)
    if (!agent) return errs.join('; ') || 'agente inválido'
    const role = patch.role ?? step.role
    const d = stepDefaults(role, agent, run.profile, flowModeOf(run))
    Object.assign(patch, { agent, role, mode: 'agent', agentType: d.agentType, model: patch.model ?? d.model, effort: patch.effort ?? d.effort })
  }
  const next: Step = { ...step, ...patch, title: patch.title !== undefined ? String(patch.title).trim().slice(0, 120) : step.title }
  if (patch.agent !== undefined) next.isPinned = undefined
  if (patch.role !== undefined && patch.role !== step.role && patch.model === undefined && patch.effort === undefined && !step.isPinned) {
    const d = stepDefaults(patch.role, step.agent, run.profile, flowModeOf(run))
    Object.assign(next, { model: d.model, effort: d.effort, agentType: patch.agentType ?? d.agentType })
  }
  if ((patch.model !== undefined || patch.effort !== undefined) && patch.agent === undefined) next.isPinned = true
  const errors: string[] = []
  checkGraph(run.steps.map(s => (s.id === step.id ? next : s)), errors)
  if (errors.length) return errors.join('; ')
  Object.assign(step, next)
  return null
}

const describe = (p: StepPatch) =>
  Object.entries(p ?? {})
    .filter(([k]) => (PATCH_KEYS as readonly string[]).includes(k))
    .map(([k, v]) => `${k}=${Array.isArray(v) ? v.join(',') : v}`)
    .join(' ')

/**
 * Applies one command to the run, in place. Returns whether it held and, for
 * a person's decision made outside the chat, the line the session is told.
 */
export function apply(run: Run, cmd: Command, now: number, ctx: ApplyContext = {}): Applied {
  const by = cmd.by ?? 'agenx'
  run.updatedAt = now
  const outside = by === 'dashboard'
  switch (cmd.type) {
    case 'plan': {
      const { steps, errors, newAgents } = validatePlan(cmd.plan)
      if (errors.length) return fail(errors.join('; '))
      // A replan keeps what already ran under the same id; a plan over a finished run starts a new journey.
      const isNewJourney = isTerminal(run.status)
      const old = new Map(isNewJourney ? [] : run.steps.map(s => [s.id, s]))
      run.steps = steps.map(s => {
        const was = old.get(s.id)
        return was && (was.status === 'done' || was.status === 'running') ? { ...s, ...pick(was) } : s
      })
      if (isNewJourney) {
        run.approval = null
        run.summary = undefined
        if (run.revision > 0) log(run, by, `nova jornada (a anterior terminou ${STATUS_PT[run.status]})`)
      }
      run.agent = cmd.plan.agent?.trim() || undefined
      run.newAgents = newAgents.length ? newAgents : undefined
      run.goal = cmd.plan.goal.trim()
      run.playbook = cmd.plan.playbook.trim()
      run.profile = cmd.plan.profile ?? run.profile
      run.flowMode = cmd.plan.flowMode ?? 'padrao'
      run.rationale = String(cmd.plan.rationale ?? '').trim()
      run.complexity = Math.max(0, Math.min(10, Number(cmd.plan.complexity ?? 0) || 0))
      run.feedback = undefined
      if (isTerminal(run.status)) run.status = 'awaiting_approval'
      revise(run, by, `plano ${run.revision === 0 ? 'criado' : 'refeito'} (${run.playbook}, ${steps.length} etapas)`)
      return { ok: true }
    }
    case 'approve': {
      if (isTerminal(run.status)) return fail(`a run está ${run.status}`)
      if (run.revision === 0) return fail('não há plano para aprovar')
      if (cmd.revision !== undefined && cmd.revision !== run.revision) return fail(`o plano mudou (rev ${run.revision}); revise antes de aprovar`)
      // Only the person approves, and only this revision: an approval given before it
      // (leaving plan mode, an earlier "pode seguir") is not one.
      if (by === 'chat' && 'heardAt' in ctx && (ctx.heardAt ?? -Infinity) < (run.revisedAt ?? 0)) {
        return fail(
          `ninguém aprovou a rev ${run.revision} ainda: o usuário não escreveu no chat depois que ela foi feita. Apresente o fluxo, encerre o turno e espere ele aprovar no chat ou no dashboard (aprovar o plan mode ou um plano anterior não vale).`,
        )
      }
      run.approval = { by, at: now, revision: run.revision }
      run.feedback = undefined
      run.status = run.steps.some(s => s.status !== 'pending') ? 'running' : 'approved'
      log(run, by, `aprovou a rev ${run.revision}`)
      return { ok: true, notify: outside ? `[agenx] O usuário APROVOU o plano no dashboard (rev ${run.revision}). Rode \`status\` para ver o fluxo atual e siga com a execução.` : undefined }
    }
    case 'reject': {
      if (isTerminal(run.status)) return fail(`a run está ${run.status}`)
      run.approval = null
      run.status = 'awaiting_approval'
      run.feedback = String(cmd.reason ?? '').trim() || 'mudanças pedidas'
      log(run, by, `pediu mudanças: ${run.feedback}`)
      return { ok: true, notify: outside ? `[agenx] O usuário pediu mudanças no plano pelo dashboard: "${run.feedback}". Refaça o plano (\`plan\`) e peça aprovação de novo.` : undefined }
    }
    case 'pause': {
      if (isTerminal(run.status) || run.status === 'paused') return fail(`a run está ${run.status}`)
      run.status = 'paused'
      log(run, by, 'pausou')
      return { ok: true, notify: outside ? '[agenx] O usuário PAUSOU a run no dashboard. Não lance novas etapas até ele retomar; deixe as que já rodam terminarem.' : undefined }
    }
    case 'resume': {
      if (run.status !== 'paused') return fail('a run não está pausada')
      run.status = isApproved(run) ? (run.steps.some(s => s.status !== 'pending') ? 'running' : 'approved') : 'awaiting_approval'
      log(run, by, 'retomou')
      return { ok: true, notify: outside ? `[agenx] O usuário RETOMOU a run no dashboard. Rode \`status\` e siga${isApproved(run) ? '' : ' (o plano ainda precisa de aprovação)'}.` : undefined }
    }
    case 'cancel': {
      if (isTerminal(run.status)) return fail(`a run já está ${run.status}`)
      run.status = 'cancelled'
      log(run, by, 'cancelou a run')
      return { ok: true, notify: outside ? '[agenx] O usuário CANCELOU a run no dashboard. Pare: não lance mais etapas e resuma o que já foi feito.' : undefined }
    }
    case 'set-profile': {
      if (!PROFILES.includes(cmd.profile)) return fail(`perfil inválido: ${cmd.profile}`)
      if (isTerminal(run.status)) return fail(`a run está ${run.status}`)
      if (cmd.profile === run.profile) return { ok: true }
      run.profile = cmd.profile
      retune(run)
      revise(run, by, `perfil → ${cmd.profile}`)
      return { ok: true }
    }
    case 'set-flow-mode': {
      if (!FLOW_MODES.includes(cmd.flowMode)) return fail(`modo inválido: ${String(cmd.flowMode)}`)
      if (isTerminal(run.status)) return fail(`a run está ${run.status}`)
      if (cmd.flowMode === flowModeOf(run)) return { ok: true }
      run.flowMode = cmd.flowMode
      retune(run)
      revise(run, by, `modo → ${FLOW_MODE_PT[cmd.flowMode]}`)
      return {
        ok: true,
        notify: outside
          ? `[agenx] O usuário trocou o modo para ${FLOW_MODE_PT[cmd.flowMode]} no dashboard (rev ${run.revision}): os efforts das etapas pendentes já foram ajustados. Rode \`status\` e veja se o formato do fluxo também deve mudar para esse modo (references/routing.md); se mudar, refaça o plano com \`plan\`. Depois peça a aprovação de novo.`
          : undefined,
      }
    }
    case 'edit-step': {
      const step = editable(run, cmd.stepId)
      if (typeof step === 'string') return fail(step)
      const error = applyPatch(run, step, cmd.patch ?? {})
      if (error) return fail(error)
      revise(run, by, `${step.id}: ${describe(cmd.patch)}`)
      return { ok: true }
    }
    case 'add-step': {
      if (isTerminal(run.status)) return fail(`a run está ${run.status}`)
      const errors: string[] = []
      const step = stepFrom(cmd.step, run.profile, flowModeOf(run), errors, 'nova etapa')
      if (errors.length) return fail(errors.join('; '))
      const at = cmd.after ? run.steps.findIndex(s => s.id === cmd.after) + 1 : run.steps.length
      const steps = [...run.steps]
      steps.splice(at <= 0 ? steps.length : at, 0, step)
      checkGraph(steps, errors)
      if (errors.length) return fail(errors.join('; '))
      run.steps = steps
      revise(run, by, `adicionou ${step.id} (${step.model}/${step.effort})`)
      return { ok: true }
    }
    case 'remove-step': {
      const step = editable(run, cmd.stepId)
      if (typeof step === 'string') return fail(step)
      const users = run.steps.filter(s => s.dependsOn.includes(step.id)).map(s => s.id)
      if (users.length) return fail(`${users.join(', ')} depende(m) de ${step.id}`)
      run.steps = run.steps.filter(s => s.id !== step.id)
      revise(run, by, `removeu ${step.id}`)
      return { ok: true }
    }
    case 'move-step': {
      const step = editable(run, cmd.stepId)
      if (typeof step === 'string') return fail(step)
      const from = run.steps.indexOf(step)
      const to = Math.max(0, Math.min(run.steps.length - 1, from + Math.sign(cmd.delta)))
      if (to === from) return { ok: true }
      run.steps.splice(from, 1)
      run.steps.splice(to, 0, step)
      revise(run, by, `moveu ${step.id}`)
      return { ok: true }
    }
    case 'step': {
      const step = run.steps.find(s => s.id === cmd.stepId)
      if (!step) return fail(`etapa "${cmd.stepId}" não existe`)
      if (!STEP_STATUSES.includes(cmd.status)) return fail(`status inválido: ${cmd.status}`)
      if (cmd.status === 'running' && !isApproved(run)) return fail('o plano ainda não foi aprovado')
      if (cmd.status === 'running' && run.status === 'paused') return fail('a run está pausada')
      setStatus(run, step, cmd.status, now)
      // Back to pending or failed: no agent holds the step any more, so it can be launched again.
      if (cmd.status === 'pending' || cmd.status === 'failed') {
        step.toolUseId = undefined
        step.agentId = undefined
      }
      if (cmd.note) step.note = String(cmd.note).slice(0, 300)
      log(run, by, `${step.id} → ${cmd.status}${cmd.note ? `: ${String(cmd.note).slice(0, 120)}` : ''}`)
      return { ok: true }
    }
    case 'agent-start': {
      const step = run.steps.find(s => s.id === cmd.stepId)
      if (!step) return fail(`etapa "${cmd.stepId}" não existe`)
      step.toolUseId = cmd.toolUseId
      step.agentId = undefined
      step.usage = undefined
      step.activity = undefined
      setStatus(run, step, 'running', now)
      log(run, by, `${step.id} → agente ${step.agentType} em ${step.model}/${step.effort}`)
      return { ok: true }
    }
    case 'repo-agent': {
      const step = run.steps.find(s => s.id === cmd.stepId)
      if (!step) return fail(`etapa "${cmd.stepId}" não existe`)
      log(run, by, `${step.id} → agente do repo ${cmd.repo}${cmd.isNew ? ' (ainda sem arquivo)' : ''}`)
      return { ok: true }
    }
    case 'brain': {
      if (!['buscou', 'leu', 'escreveu'].includes(cmd.action)) return fail(`ação inválida: ${String(cmd.action)}`)
      const note = String(cmd.note ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 200)
      if (!note) return fail('falta a nota')
      if (run.revision > 0) log(run, by, `cérebro: ${cmd.action} ${note}`)
      return { ok: true }
    }
    case 'chat-note': {
      const text = String(cmd.text ?? '').replace(/[\u0000-\u0008\u000b-\u001f]+/g, ' ').trim().slice(0, 2000)
      if (!text) return fail('mensagem vazia')
      const thread = typeof cmd.thread === 'string' ? cmd.thread.trim().slice(0, 40) : ''
      const gateNote = 'Se ela pede mudança no plano aprovado (etapas, modelo, escopo), ajuste o plano e volte ao gate.'
      if (thread === CHAT_AGENX) {
        log(run, by, `chat: DM do usuário para o ${CHAT_AGENX}`)
        return { ok: true, notify: `[agenx] DM do usuário para você no dashboard: "${text}". Responda normalmente: o que você escreve aqui aparece sozinho na DM (não use chat send para ela). ${gateNote}` }
      }
      if (thread && thread !== 'canal') {
        log(run, by, `chat: DM do usuário para ${thread}, que não está trabalhando agora`)
        return {
          ok: true,
          notify: `[agenx] DM do usuário para ${thread}, que não está trabalhando agora: "${text}". Responda por ${thread} na DM com \`chat send --as ${CHAT_AGENX} --dm "${thread}" "<resposta>"\`, ou relance a etapa de ${thread} se o pedido for trabalho dela dentro do plano aprovado. ${gateNote}`,
        }
      }
      log(run, by, `chat: mensagem do usuário para o ${CHAT_AGENX}`)
      return {
        ok: true,
        notify: `[agenx] Mensagem do usuário no chat da run: "${text}". Leia o chat (\`chat log\`), responda lá com \`chat send --as ${CHAT_AGENX}\` e repasse aos agentes o que for deles. ${gateNote}`,
      }
    }
    case 'search-start': {
      if (run.revision > 0 && !isTerminal(run.status)) return fail('esta run já tem plano: a busca é só no começo de uma tarefa nova')
      if (!MODELS.includes(cmd.model) || !EFFORTS.includes(cmd.effort)) return fail('modelo ou effort inválido')
      const before = run.search
      if (isTerminal(run.status)) {
        // A new task after a finished journey: the run starts over, before any plan.
        log(run, by, `nova jornada (a anterior terminou ${STATUS_PT[run.status]})`)
        Object.assign(run, { steps: [], approval: null, summary: undefined, feedback: undefined, newAgents: undefined, agent: undefined, playbook: '', rationale: '', complexity: 0, revision: 0, status: 'awaiting_approval', createdAt: now })
      }
      const isRedo = Boolean(before && run.revision === 0 && !isTerminal(run.status) && before.startedAt >= run.createdAt)
      // A model change already recorded the try it stopped; any other redo records the one it replaces.
      const attempts = !isRedo || !before ? [] : before.status === 'cancelled' ? (before.attempts ?? []) : [...(before.attempts ?? []), { model: before.model, status: before.status, startedAt: before.startedAt, endedAt: before.endedAt ?? now, usage: before.usage }].slice(-5)
      const task = String(cmd.task ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 300) || (isRedo ? before?.task : undefined)
      if (task) run.goal = task
      run.search = { status: 'running', model: cmd.model, effort: cmd.effort, ...(task ? { task } : {}), startedAt: now, log: [], ...(attempts.length ? { attempts } : {}) }
      log(run, by, `busca ${isRedo ? 'refeita' : 'começou'} com o ${SCOUT} em ${cmd.model}/${cmd.effort}`)
      return { ok: true }
    }
    case 'search-agent': {
      if (!run.search || run.search.status !== 'running') return fail('não há busca rodando')
      run.search.toolUseId = cmd.toolUseId
      run.search.agentId = undefined
      return { ok: true }
    }
    case 'search-end': {
      const q = run.search
      if (!q) return fail('não há busca nesta run')
      if (q.status === 'cancelled') return fail(`a busca foi trocada para ${q.model}: rode \`search start\` e refaça`)
      q.status = cmd.status === 'failed' ? 'failed' : 'done'
      q.endedAt ??= now
      q.activity = undefined
      const note = String(cmd.note ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 400)
      if (note) q.note = note
      const found = cleanFound(cmd.found)
      if (found) q.found = found
      log(run, by, `busca ${q.status === 'done' ? 'pronta' : 'falhou'}${note ? `: ${note.slice(0, 120)}` : ''}`)
      return { ok: true }
    }
    case 'search-model': {
      const q = run.search
      if (!q || run.revision > 0 || isTerminal(run.status)) return fail('não há busca antes do plano nesta sessão')
      if (!MODELS.includes(cmd.model)) return fail(`modelo inválido: ${String(cmd.model)}`)
      if (cmd.model === q.model && q.status === 'running') return { ok: true }
      const wasRunning = q.status === 'running'
      q.attempts = [...(q.attempts ?? []), { model: q.model, status: wasRunning ? 'cancelled' : q.status, startedAt: q.startedAt, endedAt: now, usage: q.usage }].slice(-5)
      q.model = cmd.model
      q.status = 'cancelled'
      q.endedAt = now
      q.activity = undefined
      log(run, by, `busca trocada para ${cmd.model}`)
      const relaunch = `rode \`search start --model ${cmd.model}\` e lance o ${SCOUT} de novo (description "agenx:${SEARCH_TAG} …", subagent_type ${SEARCH_DEFAULT.agentType}, model ${cmd.model}, effort ${q.effort}), com o mesmo pedido`
      return {
        ok: true,
        notify: wasRunning
          ? `[agenx] O usuário trocou o modelo da busca para ${cmd.model} no dashboard. O ${SCOUT} atual vai parar na próxima ação; quando ele voltar, ${relaunch}.`
          : `[agenx] O usuário pediu no dashboard para refazer a busca com ${cmd.model} antes do plano. Se o plano ainda não foi gravado, ${relaunch}; depois monte o plano com o mapa novo.`,
      }
    }
    case 'agent-activity': {
      if (run.search && run.search.agentId === cmd.agentId) {
        const q = run.search
        if (q.status !== 'running') return { ok: true }
        const text = String(cmd.text ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 120)
        if (!text) return { ok: true }
        q.activity = { text, at: now }
        const qlog = (q.log ??= [])
        if (qlog.at(-1)?.text !== text) qlog.push({ text, at: now })
        if (qlog.length > MAX_LOG) qlog.splice(0, qlog.length - MAX_LOG)
        return { ok: true }
      }
      const step = run.steps.find(s => s.agentId === cmd.agentId)
      if (!step || step.status !== 'running') return { ok: true }
      const text = String(cmd.text ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 120)
      if (!text) return { ok: true }
      step.activity = { text, at: now }
      const log = (step.log ??= [])
      if (log.at(-1)?.text !== text) log.push({ text, at: now })
      if (log.length > MAX_LOG) log.splice(0, log.length - MAX_LOG)
      return { ok: true }
    }
    case 'agent-bind': {
      if (run.search && run.search.toolUseId === cmd.toolUseId) {
        run.search.agentId = cmd.agentId
        return { ok: true }
      }
      const step = run.steps.find(s => s.toolUseId === cmd.toolUseId)
      if (!step) return { ok: true }
      step.agentId = cmd.agentId
      return { ok: true }
    }
    case 'agent-end': {
      if (run.search && run.search.agentId === cmd.agentId) {
        const q = run.search
        q.usage = cmd.usage
        q.activity = undefined
        const report = typeof cmd.report === 'string' ? cmd.report.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]+/g, '').trim() : ''
        if (report) q.report = report.slice(0, MAX_REPORT)
        q.endedAt = now
        // The agenX still sums it up (`search done`); a failed scout shows at once.
        if (q.status === 'running' && !cmd.isOk) q.status = 'failed'
        log(run, by, `${SCOUT} terminou a busca${cmd.isOk ? '' : ' com erro'}`)
        return { ok: true }
      }
      const step = run.steps.find(s => s.agentId === cmd.agentId)
      if (!step) return { ok: true }
      step.usage = cmd.usage
      step.activity = undefined
      const report = typeof cmd.report === 'string' ? cmd.report.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]+/g, '').trim() : ''
      if (report) step.report = { text: report.length > MAX_REPORT ? `${report.slice(0, MAX_REPORT)}\n\n…(relatório cortado)` : report, at: now, isOk: cmd.isOk === true }
      if (step.status === 'running') setStatus(run, step, cmd.isOk ? 'done' : 'failed', now)
      log(run, by, `${step.id} terminou${cmd.isOk ? '' : ' com erro'}`)
      return { ok: true }
    }
    case 'finish': {
      if (isTerminal(run.status)) return fail(`a run já está ${run.status}`)
      run.status = cmd.status === 'failed' ? 'failed' : 'done'
      run.summary = String(cmd.summary ?? '').trim().slice(0, 2000) || undefined
      for (const s of run.steps) if (s.status === 'pending') s.status = 'skipped'
      log(run, by, run.status === 'done' ? 'jornada concluída 🏁' : 'jornada encerrada com falha')
      return { ok: true }
    }
    case 'agent-base': {
      const base = parseTier(`${cmd.base?.model}/${cmd.base?.effort}`)
      if (!base || !BANDS.includes(cmd.band)) return fail('faixa inválida')
      const isRunBand = bandOf(run.complexity) === cmd.band
      for (const s of run.steps) {
        if (s.agent?.name !== cmd.name) continue
        if (isRunBand) s.agent.base = base
        const d = stepDefaults(s.role, s.agent, run.profile, flowModeOf(run))
        if (s.status === 'pending' && !s.isPinned) Object.assign(s, { model: d.model, effort: d.effort })
        if (s.isPinned && s.model === d.model && s.effort === d.effort) s.isPinned = undefined
      }
      for (const a of run.newAgents ?? []) if (a.name === cmd.name) a.bands[cmd.band] = base
      log(run, by, `padrão de ${cmd.name} (${BAND_PT[cmd.band]}) agora ${tierText(base)}`, now)
      return { ok: true }
    }
    default:
      return fail(`comando desconhecido: ${(cmd as { type?: string }).type}`)
  }
}

function pick(s: Step): Partial<Step> {
  return { status: s.status, agentId: s.agentId, toolUseId: s.toolUseId, startedAt: s.startedAt, endedAt: s.endedAt, usage: s.usage, note: s.note }
}

function setStatus(run: Run, step: Step, status: StepStatus, now: number) {
  step.status = status
  if (status !== 'running') step.activity = undefined
  if (status === 'running') {
    step.startedAt = now
    step.endedAt = undefined
    if (run.status === 'approved') run.status = 'running'
  } else if (status !== 'pending') step.endedAt = now
}

/** Applies inbox lines past `run.consumed`; a bad line is acked as an error, never retried. */
export function applyInbox(run: Run, lines: string[], now: number, ctx: ApplyContext = {}): string[] {
  const notes: string[] = []
  for (let i = run.consumed; i < lines.length; i++) {
    const line = lines[i]!.trim()
    run.consumed = i + 1
    if (!line) continue
    let cmd: Command
    try {
      cmd = JSON.parse(line) as Command
    } catch {
      continue
    }
    let result: Applied
    try {
      result = apply(run, cmd, now, ctx)
    } catch (err) {
      result = fail(String(err instanceof Error ? err.message : err))
    }
    if (cmd.id) ack(run, cmd.id, result, now)
    if (result.notify) notes.push(result.notify)
  }
  return notes
}

export function ack(run: Run, id: string, result: Applied, now: number) {
  run.acks[id] = { ok: result.ok, error: result.error, at: now }
  const keys = Object.keys(run.acks)
  if (keys.length > MAX_ACKS) for (const k of keys.slice(0, keys.length - MAX_ACKS)) delete run.acks[k]
}

/** Splits a file's text into lines, dropping a trailing partial line still being written. */
export function inboxLines(text: string): string[] {
  const lines = text.split('\n')
  if (lines.length && !text.endsWith('\n')) lines.pop()
  else if (lines.length && lines[lines.length - 1] === '') lines.pop()
  return lines
}

// ---------------------------------------------------------------- text

const STATUS_PT: Record<RunStatus, string> = {
  awaiting_approval: 'aguardando aprovação',
  approved: 'aprovado',
  running: 'executando',
  paused: 'pausado',
  done: 'concluído',
  failed: 'falhou',
  cancelled: 'cancelado',
}

export const statusText = (s: RunStatus) => STATUS_PT[s]

const tokens = (u?: { input: number; output: number; cacheRead: number; cacheWrite: number }) =>
  u ? `${Math.round((u.input + u.output + u.cacheRead + u.cacheWrite) / 1000)}k tok` : ''

/** The run as the CLI prints it for the model; `agent` is what the repo's agent file says, if it exists. */
/** The search phase in the CLI's words. */
export function searchSummary(q: Search): string {
  const STATUS: Record<string, string> = { running: 'buscando', done: 'pronta', failed: 'falhou', cancelled: 'trocada pelo usuário (refazer)' }
  const secs = q.endedAt ? Math.max(1, Math.round((q.endedAt - q.startedAt) / 1000)) : null
  return [
    `Busca: ${STATUS[q.status] ?? q.status} · ${SCOUT} ${SEARCH_DEFAULT.agentType} ${q.model}/${q.effort} · ${(q.log ?? []).length} ações${secs ? ` · ${secs} s` : ''}${q.usage ? ` · ${tokens(q.usage)}` : ''}`,
    q.status === 'cancelled' ? `O usuário trocou o modelo para ${q.model}: rode \`search start --model ${q.model}\` e lance o ${SCOUT} de novo.` : '',
    q.note ? `Nota: ${q.note}` : '',
  ].filter(Boolean).join('\n')
}

export function summarize(run: Run, agent?: { name?: string } | null): string {
  if (run.revision === 0 && run.search && !isTerminal(run.status)) return `Antes do plano: ${run.goal || 'tarefa nova'}\n${searchSummary(run.search)}`
  if (run.revision === 0) return 'Nenhum plano ainda nesta sessão.'
  const { done, total } = progress(run)
  const head = [
    `Objetivo: ${run.goal}`,
    `Playbook: ${run.playbook} · modo ${FLOW_MODE_PT[flowModeOf(run)]} · perfil ${run.profile} · complexidade ${run.complexity}/10`,
    `Status: ${STATUS_PT[run.status]} · rev ${run.revision} · ${isApproved(run) ? `aprovada por ${run.approval!.by}` : 'NÃO aprovada'} · ${done}/${total} etapas`,
  ]
  if (run.agent) head.push(`Agente: ${agent?.name || agentName(run.agent)} (${run.agent}${agent ? '' : ', ainda sem arquivo'})`)
  if (run.newAgents?.length) head.push(`Agentes novos (gravados no cérebro depois da aprovação): ${run.newAgents.map(a => `${a.name} (${a.scope === 'global' ? 'todos os repos' : 'repo'}, ${a.role}, ${BANDS.map(b => tierText(a.bands[b])).join(' · ')})`).join('; ')}`)
  if (run.feedback) head.push(`Mudanças pedidas: ${run.feedback}`)
  const rows = sortSteps(run.steps).map(
    s =>
      `  [${s.status}] onda ${s.wave} · ${s.id} · ${s.title} · ${s.agent ? `agente ${s.agent.name} (${s.role})` : s.role} · ${s.mode === 'inline' ? `inline (agenX${s.inlineReason ? `: ${INLINE_REASON_PT[s.inlineReason as InlineReason] ?? s.inlineReason}` : ''})` : `${s.agentType} ${s.model}/${s.effort}`}${s.dependsOn.length ? ` · após ${s.dependsOn.join(',')}` : ''}${s.usage ? ` · ${tokens(s.usage)}` : ''}${s.note ? ` · ${s.note}` : ''}`,
  )
  const last = run.events.slice(-5).map(e => `  · ${e.by}: ${e.text}`)
  return [...head, 'Etapas:', ...rows, 'Últimos eventos:', ...last].join('\n')
}
