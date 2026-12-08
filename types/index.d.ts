export type Model = 'haiku' | 'sonnet' | 'opus'

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export type Profile = 'economia' | 'equilibrado' | 'qualidade'

/** How hard each agent thinks, and how big the flow gets: rápido · padrão · pensativo. */
export type FlowMode = 'rapido' | 'padrao' | 'pensativo'

export type RunStatus = 'awaiting_approval' | 'approved' | 'running' | 'paused' | 'done' | 'failed' | 'cancelled'

export type StepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped'

export type StepMode = 'agent' | 'inline'

export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number }

/** A model and effort pair, as an agent's note writes it: `sonnet/high`. */
export type Tier = { model: Model; effort: Effort }

/**
 * The brain agent a step runs as. `base` is the agent's band for the run's complexity, before the
 * profile and the mode shift it; `native` is the agent type to call when the session already knew
 * the native file at its start (else the step runs as general-purpose and reads the note).
 */
export type StepAgent = { name: string; file: string; base: Tier; native?: string }

export type Step = {
  id: string
  title: string
  role: string
  mode: StepMode
  agentType: string
  model: Model
  effort: Effort
  wave: number
  dependsOn: string[]
  status: StepStatus
  /** The brain agent this step runs as; without it, the role decides model and effort. */
  agent?: StepAgent
  note?: string
  /** Why the agenX does an inline step itself: ok | humano | sintese | direct. */
  inlineReason?: string
  /** True once a person changed model or effort by hand: a profile or mode change leaves it alone. */
  isPinned?: boolean
  agentId?: string
  toolUseId?: string
  startedAt?: number
  endedAt?: number
  usage?: Usage
  /** What the step's agent is doing now (`lendo src/app.ts`), from its last tool call; cleared when it ends. */
  activity?: { text: string; at: number }
  /** Every action the step's agent took (its tool calls, one line each), oldest first: its DM shows them as its thoughts. */
  log?: { text: string; at: number }[]
  /** The report the agent handed back when it finished, as it wrote it (cut past 20 000 characters). */
  report?: { text: string; at: number; isOk: boolean }
}

export type RunEvent = { at: number; by: string; text: string }

export type SearchStatus = 'running' | 'done' | 'failed' | 'cancelled'

/** What the search found, as the agenX sums it up for the dashboard's map. */
export type SearchFound = { areas?: { name: string; files: number }[]; facts?: [string, string][]; brain?: string }

/**
 * The search before the plan: a scout (Explore, a cheap model) maps the repo so the agenX plans from
 * its report instead of reading the repo on the session's model. Its actions feed the Scout's DM.
 */
export type Search = {
  status: SearchStatus
  model: Model
  effort: Effort
  task?: string
  startedAt: number
  endedAt?: number
  toolUseId?: string
  agentId?: string
  activity?: { text: string; at: number }
  log?: { text: string; at: number }[]
  usage?: Usage
  note?: string
  report?: string
  found?: SearchFound
  /** Earlier tries in this phase (a model change redoes it). */
  attempts?: { model: Model; status: SearchStatus; startedAt: number; endedAt?: number; usage?: Usage }[]
}

export type Approval = { by: string; at: number; revision: number }

export type Ack = { ok: boolean; error?: string; at: number }

export type Run = {
  version: 1
  sessionId: string
  goal: string
  playbook: string
  profile: Profile
  /** Missing in runs from before the modes: read it as `padrao`. */
  flowMode?: FlowMode
  rationale: string
  complexity: number
  status: RunStatus
  /** Bumped by every change to the plan; an approval holds for one revision. */
  revision: number
  /** When the current revision was made: an approval in the chat must come from a prompt after it. */
  revisedAt?: number
  approval: Approval | null
  /** What the person asked to change, last time they sent the plan back. */
  feedback?: string
  summary?: string
  /** The repo (`owner/repo`) whose reviewer agent goes before each agent step's prompt. */
  agent?: string | null
  /** Agents the plan proposes; their notes are written in the brain only once the plan is approved. */
  newAgents?: NewAgent[]
  /** The search before the plan, when the agenX ran one. */
  search?: Search
  steps: Step[]
  events: RunEvent[]
  /** Lines of inbox.jsonl applied so far. */
  consumed: number
  /** The answer to each recent command, by its id. */
  acks: Record<string, Ack>
  createdAt: number
  updatedAt: number
}

export type PlanStepInput = {
  id: string
  title: string
  role: string
  mode?: StepMode
  agentType?: string
  model?: Model
  effort?: Effort
  wave?: number
  dependsOn?: string[]
  /** Required on an inline step in a plan: ok | humano | sintese | direct. */
  inlineReason?: string
  /** Filled by the CLI from the brain agent the step names (`agentName` in the plan file). */
  agent?: StepAgent
}

/** Complexity bands an agent's note keeps: the run's 0–10 score picks one. */
export type Band = 'simples' | 'media' | 'complexa'

/** An agent the agenX proposes in a plan, written to the brain after the approval. */
export type NewAgent = {
  name: string
  /** `repo`: cerebro/<repo>/Agentes/; `global`: cerebro/Agentes/, for every repo. */
  scope: 'repo' | 'global'
  /** The role it takes the place of (scout, builder, checker…). */
  role: string
  description: string
  /** What the agent is and how it works: the note's `## Papel`. */
  instructions: string
  bands: Record<Band, Tier>
  /** Filled by the CLI: where the note goes. */
  file?: string
  repo?: string
}

export type PlanInput = {
  goal: string
  playbook: string
  profile?: Profile
  flowMode?: FlowMode
  rationale?: string
  complexity?: number
  /** `owner/repo`: carry that repo's agent file (~/.claude/agenx/agents/owner__repo.md) into each agent step. */
  agent?: string | null
  newAgents?: NewAgent[]
  steps: PlanStepInput[]
}

/** One option of a question in the chat: `A`, `B`… and its text. */
export type ChatOption = { key: string; text: string }

/**
 * One line of a run's chat.jsonl. `to` empty: everyone in the run. `thread`: missing or `canal` is
 * the run's channel; an agent's name (or `agenX`) is the person's direct conversation with it.
 * `ask`: a question with options its author waits on until `deadline`, then takes `default`.
 * `answer`: the reply to the question `ref`.
 */
export type ChatMessage = {
  id: string
  at: number
  from: string
  to: string[]
  text: string
  thread?: string
  ask?: { options: ChatOption[]; default: string; deadline: number }
  answer?: { ref: string; key: string }
}

export type StepPatch = Partial<Pick<Step, 'title' | 'role' | 'mode' | 'agentType' | 'model' | 'effort' | 'wave' | 'dependsOn' | 'agent'>>

/** One line of inbox.jsonl, or a change the mod raises itself. */
export type Command = { id?: string; at?: number; by?: string } & (
  | { type: 'plan'; plan: PlanInput }
  | { type: 'approve'; revision?: number }
  | { type: 'reject'; reason?: string }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'cancel' }
  | { type: 'set-profile'; profile: Profile }
  | { type: 'set-flow-mode'; flowMode: FlowMode }
  | { type: 'edit-step'; stepId: string; patch: StepPatch }
  | { type: 'add-step'; step: PlanStepInput; after?: string }
  | { type: 'remove-step'; stepId: string }
  | { type: 'move-step'; stepId: string; delta: number }
  | { type: 'step'; stepId: string; status: StepStatus; note?: string }
  | { type: 'agent-start'; stepId: string; toolUseId: string }
  | { type: 'repo-agent'; stepId: string; repo: string; isNew: boolean }
  /** The agenX used its brain: a line in the journey's log, with the note. */
  | { type: 'brain'; action: 'buscou' | 'leu' | 'escreveu'; note: string }
  /** The person wrote to the agenX in the run's chat (on the dashboard): the session is told. */
  | { type: 'chat-note'; text: string; thread?: string }
  /** What a step's agent is doing, from its tool calls (the mod raises it). */
  | { type: 'agent-activity'; agentId: string; text: string }
  | { type: 'agent-bind'; toolUseId: string; agentId: string }
  | { type: 'agent-end'; agentId: string; isOk: boolean; usage?: Usage; report?: string }
  | { type: 'finish'; status?: 'done' | 'failed'; summary?: string }
  /** The search before the plan starts (or starts again): a new journey's first step. */
  | { type: 'search-start'; task?: string; model: Model; effort: Effort }
  /** The scout's Agent call went out (the mod raises it). */
  | { type: 'search-agent'; toolUseId: string }
  /** The agenX read the scout's report: the note and the map for the dashboard. */
  | { type: 'search-end'; status: 'done' | 'failed'; note?: string; found?: SearchFound }
  /** The person picked another model for the search on the dashboard: the current one stops and is redone. */
  | { type: 'search-model'; model: Model }
  /** An agent's default for a band changed (saved from the dashboard): its steps and its proposal follow. */
  | { type: 'agent-base'; name: string; band: Band; base: Tier }
)

export type Applied = { ok: boolean; error?: string; notify?: string }

/**
 * What the mod knows beside the command. `heardAt`: when the person last wrote in the chat
 * (typed or through Remote Control), null if not since the mod started. Left out (the CLI
 * applying without the mod), the chat approval is taken as it comes.
 */
export type ApplyContext = { heardAt?: number | null }

/** The repo a session runs in and the gem it goes by while open. */
export type Identity = { name: string; color: string; repo: string }

declare module 'claude-code' {
  interface PluginState {
    agenx: {
      isActive: boolean
      run: Shaped<Run | null>
      frame: number
      /** Where the sprite stands on the trail, in columns from the left. */
      pos: number
      sessionId: string
      /** The id of the last task from the dashboard this session started. */
      lastTaskId: string
      /** This session's repo and its gem (empty name until the dashboard names it); null outside a repo. */
      identity: Shaped<Identity | null>
    }
  }
}
