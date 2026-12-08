#!/usr/bin/env node
// CLI do agenX: o que a skill /agenx chama via Bash para gravar e consultar a run.
//   node agenx.mjs <comando> [args] --session <id>
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { AGENT_NAME, AGENT_REPO, BANDS, CHAT_PERSON, CHAT_AGENX, EFFORTS, INLINE_REASONS, SCOUT, SEARCH_DEFAULT, SEARCH_TAG, isSearching, brainFolder, FLOW_MODES, FLOW_MODE_PT, agentBlock, MODELS, PROFILES, ROLES, agentName, bandOf, defaultsFor, escalate, nextAgentsOf, parseFlowMode, parseTier, summarize, teamBlock, validatePlan } from '../core/run-core.ts'
import { HOME, agentFile, enqueue, ensureConfig, listAgents, migrateAgents, modAlive, readAgent, readConfig, readJson, readRun, submit } from './lib/store.mjs'
import { BRAIN_DIR, ensureAgentRepos, ensureBrain, ensureRepo, findNote, search as searchBrain, section } from './lib/brain.mjs'
import { agentRel, createApprovedAgents, findAgent, listBrainAgents, migrateReviewers, sessionStartedAt, stepAgentFor, syncNative, teamReport } from './lib/agents.mjs'
import { ASK_DEFAULT_S, agentsOf, answerAsk, answerOf, askChat, canonical, chatText, handoffIfSilent, inbox, recapIfSilent, parseOptions, participants, postChat, readChat } from './lib/chat.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const AGENT_TEMPLATE = join(ROOT, 'skills', 'agenx', 'references', 'agent-template.md')

const HELP = `agenx — orquestração de modelos por etapa

Uso: node agenx.mjs <comando> [args] --session <id>

  session                       primeiro comando: sessão, FIRST_RUN, dashboard e run atual
  init [--profile p] [--mode m] cria ~/.claude/agenx/config.json na primeira vez (ou muda os padrões)
  roles [--profile p]           tabela papel → agente/modelo e o effort em cada modo
  plan [--file plan.json]       grava o plano (JSON no stdin ou em --file); volta a pedir aprovação
                                campo opcional "agent": "owner/repo" leva o agente do repo a cada etapa agent
                                campo "flowMode": rapido | padrao | pensativo (sem ele, o modo do config.json ou padrao)
                                etapa com "agentName": roda como esse agente do cérebro (modelo/effort pela complexidade)
                                campo "newAgents": agentes que o plano propõe; viram nota no cérebro depois da aprovação
  status [--json]               a run como está agora (inclui edições feitas no dashboard)
  approve                       aprovação dada pelo usuário no chat
  reject --reason "..."         o usuário pediu mudanças
  edit <etapa> [--model m] [--effort e] [--title t] [--role r] [--mode agent|inline] [--wave n] [--agent-type t] [--depends a,b]
  search start [--task t] [--model m]   abre a busca antes do plano (o Scout, no modelo da engrenagem)
  search done --note n [--file mapa.json] | search failed --note n
  add --id x --title t --role r [--wave n] [--model m] [--effort e] [--mode m] [--inline-reason ok|humano|sintese|direct] [--after etapa]
  remove <etapa>
  profile <economia|equilibrado|qualidade>   o perfil escolhe o tamanho do modelo
  mode <rapido|padrao|pensativo>            o modo escolhe o effort (e o formato do fluxo)
  step <etapa> <running|done|failed|skipped> [--note "..."]
  escalate <etapa>              sobe um nível (effort/tier) de uma etapa que falhou; pede nova aprovação
  pause | resume | cancel
  finish [--failed] [--summary "..."]
  dashboard [--no-open]         sobe o dashboard local e abre o navegador
  agents [--repo r]             o time do repo: os agentes do cérebro (cerebro/<repo>/Agentes/ e cerebro/Agentes/),
                                com papel, modelo/effort por complexidade e se o agente nativo já vale nesta sessão
  agents create                 grava no cérebro os agentes novos do plano aprovado (o status e o approve já fazem)
  agents sync                   reescreve os agentes nativos (~/.claude/agents/agenx-*.md) a partir do cérebro
  chat send --as <nome> [--to a,b] "<mensagem>"   fala no canal da run (sem --to, para todos)
  chat send --as <nome> --dm <agente> "<mensagem>" responde numa DM do usuário: o agente na própria DM;
                                o agenX na dele (--dm agenX) ou por um agente parado (--dm <agente>)
  chat ask --as <nome> --options "A|B|C" [--default A] [--timeout s] "<pergunta>"
                                pergunta ao usuário com opções e espera até o prazo (padrão 300 s, máx. 540);
                                sem resposta, segue com a padrão. Rode com timeout de 600000 ms no Bash
  chat answer --as agenX <id> <letra>   responde por o usuário (quando ele responde no terminal)
  chat inbox --as <nome>        as mensagens novas para você (marca como lidas); [DM] é conversa direta
  chat log [--last n]           a conversa inteira da run
  brain where [--repo r]        o cérebro e a pasta do repositório desta sessão (cria o que faltar)
  brain search <termos> [--repo r | --all] [--limit n]
                                as notas que melhor batem, com os trechos; leia só o que servir
  brain read <nota> [--section "Seção"]
                                uma nota (caminho ou nome), ou só uma seção dela
  agent <owner/repo> [--init]   caminho e estado do agente do repo; --init cria do template se não existir
`

function parse(argv) {
  const pos = []
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) {
      const key = a.slice(2)
      const next = argv[i + 1]
      if (next === undefined || next.startsWith('--')) flags[key] = true
      else {
        flags[key] = next
        i++
      }
    } else pos.push(a)
  }
  return { pos, flags }
}

const { pos, flags } = parse(process.argv.slice(2))
const [command, ...args] = pos

function die(message) {
  console.error(`agenx: ${message}`)
  process.exit(1)
}

function session() {
  const id = flags.session || process.env.AGENX_SESSION
  if (!id || id === true) die('falta --session <id> (está no bloco <agenx-session> da skill)')
  if (!/^[\w-]{1,80}$/.test(id)) die(`session inválida: ${id}`)
  return id
}

function readStdin() {
  try {
    return readFileSync(0, 'utf8')
  } catch {
    return ''
  }
}

// Approvals and requested changes come from the person, in the chat; the rest is the orchestrator's.
const BY_PERSON = new Set(['approve', 'reject'])

async function send(cmd, { quiet = false } = {}) {
  const sid = session()
  const r = await submit(sid, cmd, { by: BY_PERSON.has(cmd.type) ? 'chat' : 'agenx' })
  if (!r.ok) die(r.error ?? 'falhou')
  if (!quiet) console.log(describeRun(r.run))
  return r
}

/** The repo this call is about: --repo, the session's (from its presence file), else the git repo here; null outside git. */
function currentRepo() {
  if (typeof flags.repo === 'string' && flags.repo.trim()) return flags.repo.trim()
  const sid = flags.session || process.env.AGENX_SESSION
  if (typeof sid === 'string' && /^[\w-]{1,80}$/.test(sid)) {
    const info = readJson(join(HOME, 'sessions', `${sid}.json`), null)
    if (info?.repo?.key) return info.repo.key
  }
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    const m = /[:/]([^/:]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url)
    if (m) return `${m[1]}/${m[2]}`
  } catch {}
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    if (top) return top.split(/[\\/]/).pop()
  } catch {}
  return null
}

/** Puts a line about the brain in the journey's log, when this session has a run. */
function logBrain(action, note) {
  const sid = flags.session || process.env.AGENX_SESSION
  if (typeof sid !== 'string' || !/^[\w-]{1,80}$/.test(sid)) return
  try {
    if ((readRun(sid)?.revision ?? 0) > 0) enqueue(sid, { type: 'brain', action, note })
  } catch {}
}

/** The block that opens every agent step's prompt, on one line, to be copied as it is. */
const blockLine = repo => agentBlock(repo, agentFile(repo)).trimEnd()

const describeRun = run => summarize(run, run.agent ? readAgent(run.agent) : null)

/** The CLI path the blocks name: the one the mod exported, so its check finds the same text. */
const cliPath = () => process.env.AGENX_CLI || join(ROOT, 'bin', 'agenx.mjs')

/** The block a step that runs as a brain agent starts its prompt with (after the AGENT_BLOCK, when there is one). */
const teamBlockFor = (run, step, sid) =>
  teamBlock({ name: step.agent.name, file: step.agent.file, cli: cliPath(), sessionId: sid, team: participants(run).slice(2), next: nextAgentsOf(run, step.agent.name) }).trimEnd()

/** Writes the notes of the agents an approved plan proposed; says which. */
function createAgents(run) {
  try {
    const created = createApprovedAgents(run)
    if (created.length) console.log(`Agentes gravados no cérebro: ${created.join(', ')} (agente nativo a partir da próxima sessão)`)
  } catch (err) {
    console.log(`aviso: não consegui gravar os agentes novos: ${err.message}`)
  }
}

/** The execution agents the plugin ships (Integrador, Testador, Dev): skills/agenx/references/agents/execucao.json. */
function builtinAgents() {
  try {
    return JSON.parse(readFileSync(join(ROOT, 'skills', 'agenx', 'references', 'agents', 'execucao.json'), 'utf8'))
  } catch {
    return []
  }
}

/**
 * Fills each step's brain agent (`agentName`) and where each proposed agent's note goes. A name not in
 * the brain nor among the plan's new agents is an error, and so is a new agent that already exists.
 */
function resolveAgents(plan, sid) {
  const errors = []
  const repo = currentRepo()
  const startedAt = sessionStartedAt(sid)
  const complexity = Math.max(0, Math.min(10, Number(plan.complexity ?? 0) || 0))
  const proposed = new Map()
  // The execution agents ship with the plugin: a plan that names one the brain lacks proposes it, and it
  // goes to the brain with the approval like any new agent.
  const named = new Set((Array.isArray(plan.steps) ? plan.steps : []).map(s => String(s?.agentName ?? '').trim().toLowerCase()).filter(Boolean))
  const offered = new Set((Array.isArray(plan.newAgents) ? plan.newAgents : []).map(a => String(a?.name ?? '').trim().toLowerCase()))
  for (const b of builtinAgents()) {
    const key = b.name.toLowerCase()
    if (named.has(key) && !offered.has(key) && !findAgent(b.name, repo)) (plan.newAgents ??= []).push(structuredClone(b))
  }
  for (const a of Array.isArray(plan.newAgents) ? plan.newAgents : []) {
    const name = String(a?.name ?? '').trim()
    if (!AGENT_NAME.test(name)) continue // validatePlan says why
    const rel = agentRel(name, a.scope, repo)
    if (!rel) {
      errors.push(`agente novo ${name}: escopo repo fora de um repositório git (use --repo ou scope global)`)
      continue
    }
    if (findAgent(name, a.scope === 'global' ? null : repo)?.scope === a.scope) errors.push(`agente novo ${name}: já existe no cérebro; use "agentName": "${name}" na etapa`)
    a.file = join(BRAIN_DIR, ...rel.split('/'))
    if (a.scope !== 'global') a.repo = repo
    proposed.set(name.toLowerCase(), a)
  }
  for (const s of Array.isArray(plan.steps) ? plan.steps : []) {
    // Every step a subagent does is one of the team's agents: one the brain has, or one the plan proposes.
    if (s && s.agentName == null && s.agent == null && (s.mode ?? 'agent') !== 'inline') {
      errors.push(`etapa ${s.id}: toda etapa de subagente roda como um agente do time; ponha "agentName" (um agente da lista de agents ou um novo em newAgents)`)
      continue
    }
    if (s?.agentName == null) continue
    const name = String(s.agentName).trim()
    delete s.agentName
    const found = findAgent(name, repo)
    const fresh = proposed.get(name.toLowerCase())
    if (found) {
      s.agent = stepAgentFor(found, complexity, startedAt)
      s.role ??= found.role
    } else if (fresh) {
      const base = parseTier(typeof fresh.bands?.[bandOf(complexity)] === 'string' ? fresh.bands[bandOf(complexity)] : `${fresh.bands?.[bandOf(complexity)]?.model}/${fresh.bands?.[bandOf(complexity)]?.effort}`)
      if (base) s.agent = { name: fresh.name.trim(), file: fresh.file, base }
      s.role ??= fresh.role
    } else errors.push(`etapa ${s.id}: agente "${name}" não existe no cérebro${repo ? ` (${repo} nem na raiz)` : ''} nem em newAgents`)
  }
  return errors
}

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** A new agent file's text: the skill's template, or a bare frontmatter when it is missing. */
function agentDraft(repo) {
  const vars = { repo, name: agentName(repo), date: today() }
  let template
  try {
    template = readFileSync(AGENT_TEMPLATE, 'utf8')
  } catch {
    template = ['---', 'name: {{name}}', 'repo: {{repo}}', 'criado: {{date}}', 'atualizado: {{date}}', 'ultima_revisao:', 'prs_revisadas: []', '---', '', '# {{name}}', '', 'Revisor das PRs de {{repo}}.', ''].join('\n')
  }
  return template.replace(/\{\{(repo|name|date)\}\}/g, (_, k) => vars[k])
}

/** Each role's agent and model under the profile, with its effort in every mode. */
function table(profile) {
  const head = FLOW_MODES.map(m => FLOW_MODE_PT[m].padEnd(10)).join('')
  const rows = Object.entries(ROLES).map(([role, r]) => {
    const d = defaultsFor(role, profile)
    const efforts = FLOW_MODES.map(m => defaultsFor(role, profile, m).effort.padEnd(10)).join('')
    return `  ${role.padEnd(17)} ${d.agentType.padEnd(16)} ${d.model.padEnd(7)} ${efforts}${r.label}`
  })
  return [`Perfil ${profile} (modelo) · effort por modo:`, `  ${'papel'.padEnd(17)} ${'agentType'.padEnd(16)} ${'modelo'.padEnd(7)} ${head}`, ...rows].join('\n')
}

/** `auto` or a mode id from the config; anything else reads as auto. */
const configMode = cfg => parseFlowMode(cfg.mode) ?? 'auto'

const port = () => Number(process.env.AGENX_PORT) || Number(readConfig().port) || 4477
const dashboardUrl = sid => `http://127.0.0.1:${port()}/?session=${encodeURIComponent(sid)}`

async function isServerUp() {
  try {
    const r = await fetch(`http://127.0.0.1:${port()}/api/health`, { signal: AbortSignal.timeout(800) })
    return r.ok && (await r.json()).app === 'agenx'
  } catch {
    return false
  }
}

async function ensureServer() {
  if (await isServerUp()) return true
  const child = spawn(process.execPath, [join(ROOT, 'dashboard', 'server.mjs')], { detached: true, stdio: 'ignore', windowsHide: true, env: process.env })
  child.unref()
  for (let i = 0; i < 25; i++) {
    await new Promise(r => setTimeout(r, 200))
    if (await isServerUp()) return true
  }
  return false
}

function openBrowser(url) {
  const [cmd, argv] =
    process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]]
  spawn(cmd, argv, { detached: true, stdio: 'ignore', windowsHide: true }).unref()
}

/** The search's model: the gear's choice in config.json, else haiku. */
const searchModelOf = cfg => (MODELS.includes(cfg?.searchModel) ? cfg.searchModel : SEARCH_DEFAULT.model)

const patchFrom = f => {
  const patch = {}
  if (typeof f.model === 'string') patch.model = f.model
  if (typeof f.effort === 'string') patch.effort = f.effort
  if (typeof f.title === 'string') patch.title = f.title
  if (typeof f.role === 'string') patch.role = f.role
  if (typeof f.mode === 'string') patch.mode = f.mode
  if (typeof f['agent-type'] === 'string') patch.agentType = f['agent-type']
  if (f.wave !== undefined) patch.wave = Number(f.wave)
  if (typeof f.depends === 'string') patch.dependsOn = f.depends.split(',').map(s => s.trim()).filter(Boolean)
  return patch
}

switch (command) {
  case undefined:
  case 'help':
  case '--help':
    console.log(HELP)
    break
  case 'session': {
    const sid = session()
    const run = readRun(sid)
    // Every URL the session shows must answer: bring the server up now, not only on `dashboard`.
    const isUp = await ensureServer()
    // What only the person knows (their org, where their clones live, their review style) stays local.
    const cfg = readConfig()
    const localComment = join(HOME, 'review-comment.md')
    // The brain is ready before the first look: root, the repo's folder and hub, the agents moved in.
    let brainRepo = null
    try {
      ensureBrain()
      migrateAgents()
      migrateReviewers()
      ensureAgentRepos()
      syncNative()
      const repo = currentRepo()
      if (repo) brainRepo = ensureRepo(repo)
    } catch {}
    console.log(
      [
        `SESSION_ID: ${sid}`,
        `FIRST_RUN: ${existsSync(join(HOME, 'config.json')) ? 'no' : 'yes'}`,
        `DASHBOARD: ${dashboardUrl(sid)}${isUp ? '' : ` (não subiu na porta ${port()}; rode \`dashboard\` para ver o erro)`}`,
        `PAINEL: ${modAlive(sid) ? 'ativo' : 'o mod ainda não respondeu (o painel abre quando ele ativar)'}`,
        `CURRENT_RUN: ${run && run.revision > 0 ? `${run.status} · rev ${run.revision} · ${run.goal}` : isSearching(run) ? `busca ${run.search.status} · ${run.goal}` : 'none'}`,
        `SEARCH_MODEL: ${searchModelOf(cfg)}`,
        `DEFAULT_MODE: ${configMode(cfg)}`,
        `DEFAULT_PROFILE: ${PROFILES.includes(cfg.profile) ? cfg.profile : 'equilibrado'}`,
        `DEFAULT_OWNER: ${typeof cfg.defaultOwner === 'string' && cfg.defaultOwner ? cfg.defaultOwner : 'none'}`,
        `REPOS_DIR: ${typeof cfg.reposDir === 'string' && cfg.reposDir ? cfg.reposDir : 'none'}`,
        `REVIEW_COMMENT: ${existsSync(localComment) ? localComment : join(ROOT, 'skills', 'agenx', 'references', 'review-comment.md')}`,
        `BRAIN: ${BRAIN_DIR}`,
        `BRAIN_REPO: ${brainRepo ? `${brainRepo.folder} · hub ${brainRepo.hub}` : 'none (fora de um repositório git: só a raiz do cérebro)'}`,
        `AGENTS: ${(() => { try { return `${listBrainAgents({ repo: currentRepo() ?? undefined }).length} no cérebro para esta sessão (\`agents\` mostra o time)` } catch { return 'none' } })()}`,
      ].join('\n'),
    )
    break
  }
  case 'init': {
    const profile = typeof flags.profile === 'string' ? flags.profile : undefined
    if (profile && !PROFILES.includes(profile)) die(`perfil inválido (${PROFILES.join('|')})`)
    const mode = typeof flags.mode === 'string' ? (flags.mode === 'auto' ? 'auto' : parseFlowMode(flags.mode)) : undefined
    if (mode === null) die(`modo inválido (auto|${FLOW_MODES.join('|')})`)
    const { config, isNew } = ensureConfig(profile, mode)
    console.log(`${isNew ? 'Configuração criada' : 'Configuração existente'} em ${join(HOME, 'config.json')}`)
    console.log(`Perfil padrão: ${config.profile} · modo padrão: ${configMode(config) === 'auto' ? 'auto (o agenX escolhe pela tarefa)' : FLOW_MODE_PT[configMode(config)]} · dashboard na porta ${config.port}`)
    console.log(table(config.profile))
    break
  }
  case 'roles': {
    const profile = typeof flags.profile === 'string' ? flags.profile : readConfig().profile
    console.log(table(profile))
    console.log(`\nModelos: ${MODELS.join(', ')} · efforts: ${EFFORTS.join(', ')}`)
    break
  }
  case 'plan': {
    const text = typeof flags.file === 'string' ? readFileSync(flags.file, 'utf8') : readStdin()
    let plan
    try {
      plan = JSON.parse(text)
    } catch (err) {
      die(`JSON inválido: ${err.message}`)
    }
    const cfg = readConfig()
    plan.profile ??= cfg.profile
    if (plan.flowMode != null) plan.flowMode = parseFlowMode(plan.flowMode) ?? plan.flowMode
    else plan.flowMode = configMode(cfg) === 'auto' ? 'padrao' : configMode(cfg)
    const agentErrors = resolveAgents(plan, session())
    if (agentErrors.length) die(`plano inválido:\n  - ${agentErrors.join('\n  - ')}`)
    const { errors } = validatePlan(plan)
    if (errors.length) die(`plano inválido:\n  - ${errors.join('\n  - ')}`)
    await send({ type: 'plan', plan })
    const isUp = await ensureServer()
    console.log(`\nDashboard: ${dashboardUrl(session())}${isUp ? '' : ' (o servidor não subiu; rode `dashboard`)'}`)
    break
  }
  case 'search': {
    // The search before the plan: a scout on a cheap model maps the repo for the agenX.
    const sub = args[0]
    if (sub === 'start') {
      const model = typeof flags.model === 'string' ? flags.model : searchModelOf(readConfig())
      if (!MODELS.includes(model)) die(`modelo inválido: ${model} (${MODELS.join('|')})`)
      const r = await send({ type: 'search-start', task: typeof flags.task === 'string' ? flags.task : undefined, model, effort: SEARCH_DEFAULT.effort }, { quiet: true })
      const q = r.run.search
      console.log([
        `SEARCH_MODEL: ${q.model}`,
        `SEARCH_EFFORT: ${q.effort}`,
        `Lance agora uma chamada Agent: description "agenx:${SEARCH_TAG} Mapear o repositório", subagent_type ${SEARCH_DEFAULT.agentType}, model ${q.model}, effort ${q.effort}.`,
        `No prompt: a tarefa, o que mapear (áreas e nº de arquivos, stack, testes e comandos, padrões a seguir, riscos), que não muda nada, e que pode falar no chat com: node "${join(ROOT, 'bin', 'agenx.mjs')}" --session ${session()} chat send --as ${SCOUT} "<mensagem curta>".`,
        `Quando ele voltar: <CLI> search done --note "<1 frase>" --file <mapa.json>  (mapa: {"areas":[{"name","files"}],"facts":[["Stack","…"]],"brain":"…"}).`,
      ].join('\n'))
      break
    }
    if (sub === 'done' || sub === 'failed') {
      let found
      if (typeof flags.file === 'string') {
        try {
          found = JSON.parse(readFileSync(flags.file, 'utf8'))
        } catch (err) {
          die(`mapa inválido em ${flags.file}: ${err.message}`)
        }
      }
      await send({ type: 'search-end', status: sub, note: typeof flags.note === 'string' ? flags.note : undefined, found })
      break
    }
    die('search start [--task t] [--model m] | search done --note "..." [--file mapa.json] | search failed --note "..."')
  }
  case 'status': {
    const run = readRun(session())
    if (!run) {
      console.log('Nenhum plano ainda nesta sessão.')
      break
    }
    if (!flags.json) createAgents(run)
    console.log(flags.json ? JSON.stringify(run, null, 1) : describeRun(run))
    if (!flags.json && run.agent) console.log(`AGENT_BLOCK (no início do prompt de toda etapa agent, igual): ${blockLine(run.agent)}`)
    if (!flags.json) {
      const seen = new Set()
      for (const s of run.steps) {
        if (!s.agent || s.mode !== 'agent' || seen.has(s.agent.name)) continue
        seen.add(s.agent.name)
        console.log(`TEAM_BLOCK ${s.agent.name} (no início do prompt das etapas desse agente${run.agent ? ', logo depois do AGENT_BLOCK' : ''}, igual): ${teamBlockFor(run, s, session())}`)
      }
    }
    break
  }
  case 'approve': {
    const run = readRun(session())
    const r = await send({ type: 'approve', revision: run?.revision })
    createAgents(r.run)
    break
  }
  case 'reject':
    await send({ type: 'reject', reason: typeof flags.reason === 'string' ? flags.reason : '' })
    break
  case 'pause':
  case 'resume':
  case 'cancel':
    await send({ type: command })
    break
  case 'profile':
    if (!PROFILES.includes(args[0])) die(`perfil inválido (${PROFILES.join('|')})`)
    await send({ type: 'set-profile', profile: args[0] })
    break
  case 'mode': {
    const mode = parseFlowMode(args[0])
    if (!mode) die(`modo inválido (${FLOW_MODES.join('|')})`)
    await send({ type: 'set-flow-mode', flowMode: mode })
    break
  }
  case 'edit': {
    if (!args[0]) die('edit <etapa> [--model ...]')
    const patch = patchFrom(flags)
    if (Object.keys(patch).length === 0) die('nada para mudar')
    await send({ type: 'edit-step', stepId: args[0], patch })
    break
  }
  case 'add': {
    const step = { id: flags.id, title: flags.title, role: flags.role ?? 'builder', ...patchFrom(flags) }
    if (step.mode === 'inline') {
      // The agenX does a step itself only for a named reason; the rest goes to an agent.
      if (typeof flags['inline-reason'] !== 'string') die(`etapa inline precisa de --inline-reason (${INLINE_REASONS.join('|')}); o resto vai para um agente do time`)
      step.inlineReason = flags['inline-reason']
    }
    await send({ type: 'add-step', step, after: typeof flags.after === 'string' ? flags.after : undefined })
    break
  }
  case 'remove':
    if (!args[0]) die('remove <etapa>')
    await send({ type: 'remove-step', stepId: args[0] })
    break
  case 'step': {
    const [stepId, status] = args
    if (!stepId || !status) die('step <etapa> <running|done|failed|skipped> [--note "..."]')
    const r = await send({ type: 'step', stepId, status, note: typeof flags.note === 'string' ? flags.note : undefined }, { quiet: true })
    console.log(`${stepId} → ${status}`)
    const done = status === 'done' ? r.run.steps.find(s => s.id === stepId) : null
    const said = done ? handoffIfSilent(session(), r.run, done) : null
    if (said) console.log(`Passagem no canal (${done.agent.name} não avisou): ${said.text}`)
    const told = done ? recapIfSilent(session(), done) : null
    if (told) console.log(`Resumo na DM de ${done.agent.name} (ele não escreveu lá): ${told.text}`)
    const left = r.run.steps.filter(s => s.status === 'pending' || s.status === 'running').length
    console.log(left ? `${left} etapa(s) por terminar.` : 'Todas as etapas terminaram: rode `finish`.')
    break
  }
  case 'escalate': {
    const run = readRun(session())
    const step = run?.steps.find(s => s.id === args[0])
    if (!step) die(`etapa "${args[0]}" não existe`)
    const up = escalate(step)
    await send({ type: 'edit-step', stepId: step.id, patch: up })
    console.log(`\n${step.id}: ${step.model}/${step.effort} → ${up.model}/${up.effort}. Peça a aprovação da nova revisão antes de relançar.`)
    break
  }
  case 'finish':
    await send({ type: 'finish', status: flags.failed ? 'failed' : 'done', summary: typeof flags.summary === 'string' ? flags.summary : '' })
    break
  case 'dashboard': {
    const sid = session()
    if (!(await ensureServer())) die(`o dashboard não subiu na porta ${port()}`)
    const url = dashboardUrl(sid)
    if (!flags['no-open']) openBrowser(url)
    console.log(`Dashboard: ${url}`)
    break
  }
  case 'agents': {
    ensureBrain()
    migrateAgents()
    migrateReviewers()
    ensureAgentRepos()
    if (args[0] === 'create') {
      const run = readRun(session())
      if (!run?.newAgents?.length) die('o plano desta sessão não propõe agentes novos')
      if (!run.approval || run.approval.revision !== run.revision) die('o plano ainda não foi aprovado: os agentes só vão para o cérebro depois da aprovação')
      createAgents(run)
      break
    }
    if (args[0] === 'sync') {
      const r = syncNative()
      console.log(`${r.total} agente(s) no cérebro · nativos reescritos: ${r.written.join(', ') || 'nenhum'} · removidos: ${r.removed.join(', ') || 'nenhum'}`)
      break
    }
    const repo = currentRepo()
    const sid = flags.session || process.env.AGENX_SESSION
    console.log(teamReport(repo, typeof sid === 'string' ? sessionStartedAt(sid) : null))
    const reviewers = listAgents()
    if (reviewers.length && !repo) {
      console.log('\nRevisores de PR por repositório:')
      for (const a of reviewers) console.log(`  ${a.name} · ${a.repo} · última revisão ${a.ultimaRevisao || '—'} · ${a.prs.length} PR(s) revisada(s)`)
    }
    break
  }
  case 'chat': {
    const sid = session()
    const run = readRun(sid)
    if (!run || (run.revision === 0 && !run.search)) die('não há plano nesta sessão')
    const sub = args[0]
    if (sub === 'log') {
      const all = readChat(sid)
      const last = Math.max(1, Math.min(500, Number(flags.last) || 60))
      console.log(all.length ? chatText(all.slice(-last)) : 'ninguém falou no chat ainda')
      break
    }
    const who = canonical(run, flags.as)
    if (typeof flags.as !== 'string' || !who) die(`--as precisa ser um participante da run: ${participants(run).filter(p => p !== CHAT_PERSON).join(', ')}`)
    if (who === CHAT_PERSON) die(`só o usuário fala como ${CHAT_PERSON}, pelo dashboard`)
    if (sub === 'inbox') {
      const fresh = inbox(sid, who)
      console.log(fresh.length ? chatText(fresh) : 'nada novo para você')
      break
    }
    if (sub === 'send' && flags.dm !== undefined) {
      // A DM is the person's conversation with one agent (or the agenX): the agent answers in its
      // own; the agenX in its own, or for an agent that is not working.
      const dm = typeof flags.dm === 'string' ? canonical(run, flags.dm) : null
      if (!dm || dm === CHAT_PERSON) die(`--dm precisa ser ${CHAT_AGENX} ou um agente da run: ${agentsOf(run).join(', ') || '(nenhum)'}`)
      if (who !== CHAT_AGENX && dm !== who) die(`${who} só responde na própria DM (--dm "${who}")`)
      if (who === CHAT_AGENX && dm !== CHAT_AGENX && !agentsOf(run).includes(dm)) die(`${dm} não é um agente da run`)
      const r = postChat(sid, { from: who, to: [CHAT_PERSON], text: args.slice(1).join(' '), thread: dm })
      if (r.error) die(r.error)
      console.log(`enviado na DM ${dm === who ? `de ${who}` : `com ${dm}`}`)
      break
    }
    if (sub === 'send') {
      const text = args.slice(1).join(' ')
      const to = typeof flags.to === 'string' ? flags.to.split(',').map(n => n.trim()).filter(Boolean) : []
      const unknown = to.filter(n => !canonical(run, n))
      if (unknown.length) die(`não está na run: ${unknown.join(', ')} (participantes: ${participants(run).join(', ')})`)
      const r = postChat(sid, { from: who, to: to.map(n => canonical(run, n)), text })
      if (r.error) die(r.error)
      console.log(`enviado para ${r.message.to.length ? r.message.to.join(', ') : 'todos'}`)
      break
    }
    if (sub === 'ask') {
      // Waits for the person's answer until the deadline, then takes the default: the only wait an
      // agent makes, for a decision only the person can take.
      const parsed = parseOptions(typeof flags.options === 'string' ? flags.options : '')
      if (parsed.error) die(parsed.error)
      const seconds = flags.timeout === undefined ? ASK_DEFAULT_S : Number(flags.timeout)
      const r = askChat(sid, { from: who, question: args.slice(1).join(' '), options: parsed.options, defaultKey: typeof flags.default === 'string' ? flags.default : 'A', seconds })
      if (r.error) die(r.error)
      const ask = r.message
      const optionText = key => {
        const o = ask.ask.options.find(x => x.key === key)
        return `${key} — ${o?.text ?? ''}`
      }
      console.log(`pergunta ${ask.id.slice(0, 8)} no chat; esperando até ${new Date(ask.ask.deadline).toTimeString().slice(0, 5)}`)
      for (;;) {
        const answer = answerOf(readChat(sid), ask.id)
        if (answer) {
          console.log(`RESPOSTA de ${answer.from}: ${optionText(answer.answer.key)}`)
          break
        }
        if (Date.now() > ask.ask.deadline) {
          console.log(`SEM RESPOSTA no prazo: siga com a padrão, ${optionText(ask.ask.default)}`)
          break
        }
        await new Promise(res => setTimeout(res, 1500))
      }
      break
    }
    if (sub === 'answer') {
      if (who !== CHAT_AGENX) die(`só o ${CHAT_AGENX} responde pelo usuário (quando ele responde no terminal)`)
      const r = answerAsk(sid, { ref: args[1], key: args[2], by: CHAT_AGENX })
      if (r.error) die(r.error)
      console.log(`respondido: ${r.message.text}`)
      break
    }
    die('chat <send --as nome [--to a,b | --dm agente] "mensagem" | ask --as nome --options "A|B" "pergunta" | answer --as agenX <id> <letra> | inbox --as nome | log [--last n]>')
  }
  case 'agent': {
    const repo = String(args[0] ?? '').trim()
    if (!AGENT_REPO.test(repo)) die('agent <owner/repo> [--init]')
    migrateAgents()
    migrateReviewers()
    const file = agentFile(repo)
    const exists = existsSync(file)
    if (!exists && flags.init) {
      ensureRepo(repo)
      mkdirSync(dirname(file), { recursive: true })
      // `wx`: never over a file someone else wrote meanwhile.
      writeFileSync(file, agentDraft(repo), { flag: 'wx' })
    }
    console.log(`AGENT_FILE: ${file}`)
    console.log(`AGENT_STATE: ${exists ? 'existente' : 'novo'}`)
    console.log(`AGENT_BLOCK: ${blockLine(repo)}`)
    if (!exists) console.log(flags.init ? `Criado ${existsSync(AGENT_TEMPLATE) ? 'a partir do template' : 'com o mínimo (template não encontrado)'}.` : 'O arquivo ainda não existe; rode com --init para criar.')
    break
  }
  case 'brain': {
    const sub = args[0]
    ensureBrain()
    if (sub === 'where' || sub === 'init' || sub === undefined) {
      const repo = currentRepo()
      const r = repo ? ensureRepo(repo) : null
      console.log(`BRAIN: ${BRAIN_DIR}`)
      console.log(`RULES: ${join(BRAIN_DIR, 'Regras do cérebro.md')}`)
      console.log(`REPO: ${repo ?? 'none'}`)
      console.log(`REPO_FOLDER: ${r ? join(BRAIN_DIR, r.folder) : 'none'}`)
      console.log(`HUB: ${r ? join(BRAIN_DIR, r.hub) : join(BRAIN_DIR, 'Cérebro.md')}`)
      break
    }
    if (sub === 'search') {
      const query = args.slice(1).join(' ').trim()
      if (!query) die('brain search <termos>')
      const repo = flags.all ? null : currentRepo()
      const limit = Math.max(1, Math.min(20, Number(flags.limit) || 6))
      const hits = searchBrain(query, { scope: repo ? brainFolder(repo) : 'all', limit })
      logBrain('buscou', `"${query.slice(0, 80)}" → ${hits.length} nota(s)`)
      if (!hits.length) {
        console.log(`nada no cérebro para "${query}"${repo ? ` (em ${brainFolder(repo)}/ e na raiz; --all busca em todos)` : ''}`)
        break
      }
      for (const h of hits) {
        console.log(`${h.path}  [${[h.tipo, h.status].filter(Boolean).join(' · ') || 'nota'}] score ${h.score}`)
        for (const l of h.lines) console.log(`    ${l}`)
      }
      console.log('\nLeia só o que serve à tarefa: brain read <caminho> [--section "Seção"]')
      break
    }
    if (sub === 'read') {
      const name = args.slice(1).join(' ').trim()
      if (!name) die('brain read <nota> [--section "Seção"]')
      const repo = currentRepo()
      const path = findNote(name, repo ? `${brainFolder(repo)}/x.md` : undefined)
      if (!path) die(`nota não encontrada: ${name} (use brain search)`)
      const text = readFileSync(join(BRAIN_DIR, ...path.split('/')), 'utf8')
      const wanted = typeof flags.section === 'string' ? section(text, flags.section) : null
      if (typeof flags.section === 'string' && wanted === null) die(`seção "${flags.section}" não existe em ${path}`)
      logBrain('leu', wanted ? `${path}#${flags.section}` : path)
      console.log(`# ${path}\n`)
      console.log(wanted ?? text)
      break
    }
    die('brain <where | search <termos> | read <nota>>')
  }
  default:
    die(`comando desconhecido: ${command}\n\n${HELP}`)
}
