// The brain's agents: notes in `cerebro/<repo>/Agentes/` (that repo's) and `cerebro/Agentes/` (every repo's),
// each with a role, a model/effort per complexity band and its instructions. The agenX picks them for a
// plan's steps; each one also becomes a native Claude Code agent in ~/.claude/agents/ (agenx-<repo>-<name>.md),
// which a session sees from its next start on.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import { AGENTS_FOLDER, AGENT_NAME, AGENT_NOTE, BANDS, BAND_PT, LEGACY_AGENT_NOTE, ROLES, bandOf, brainFolder, nativeName, parseTier, tierText } from '../../core/run-core.ts'
import { BRAIN_DIR, ensureBrain, ensureRepo, linkInSection, relinkPath, repoHub, today } from './brain.mjs'
import { HOME, frontmatter, readJson } from './store.mjs'

/** Where Claude Code reads the user's agents; AGENX_NATIVE_DIR moves it (tests). */
export const NATIVE_DIR = process.env.AGENX_NATIVE_DIR || join(homedir(), '.claude', 'agents')
/** Marks a native file as the agenX's, so only those are rewritten or removed. */
const MARK = '<!-- agenx:agente -->'
const INDEX = 'Cérebro'

const read = file => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

/** Where an agent's note goes: `<repo>/Agentes/<name>.md`, or `Agentes/<name>.md` for every repo's. */
export function agentRel(name, scope, repo) {
  if (scope === 'global') return `${AGENTS_FOLDER}/${name}.md`
  if (!repo) return null
  return `${brainFolder(repo)}/${AGENTS_FOLDER}/${name}.md`
}

/** An agent's note as the agenX uses it. A band the note lacks (or writes wrong) falls back to its role's. */
export function parseAgent(rel, text = read(join(BRAIN_DIR, ...rel.split('/')))) {
  const fm = frontmatter(text)
  const parts = rel.split('/')
  const isGlobal = parts[0] === AGENTS_FOLDER
  const folder = isGlobal ? null : parts[0]
  const name = String(fm.nome || basename(rel).replace(/\.md$/i, '')).trim()
  const role = typeof fm.papel === 'string' && ROLES[fm.papel] ? fm.papel : 'builder'
  const byRole = { model: ROLES[role].model, effort: ROLES[role].effort }
  const bands = Object.fromEntries(BANDS.map(b => [b, parseTier(fm[b]) ?? byRole]))
  const tools = Array.isArray(fm.ferramentas) ? fm.ferramentas : typeof fm.ferramentas === 'string' && fm.ferramentas ? fm.ferramentas.split(',').map(s => s.trim()).filter(Boolean) : []
  return {
    name,
    scope: isGlobal ? 'global' : 'repo',
    folder,
    repo: typeof fm.repo === 'string' && fm.repo ? fm.repo : folder,
    role,
    description: typeof fm.descricao === 'string' ? fm.descricao : '',
    bands,
    tools,
    rel,
    file: join(BRAIN_DIR, ...parts),
    native: nativeName(name, folder),
  }
}

const notesIn = dir => (existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.md') && !f.startsWith('.')) : [])

/** Every agent in the brain, or a repo's plus every repo's. A note whose name does not fit an agent is left out. */
export function listBrainAgents({ repo } = {}) {
  if (!existsSync(BRAIN_DIR)) return []
  const out = notesIn(join(BRAIN_DIR, AGENTS_FOLDER)).map(f => `${AGENTS_FOLDER}/${f}`)
  const folders = repo ? [brainFolder(repo)] : readdirSync(BRAIN_DIR).filter(f => !f.startsWith('.') && f !== AGENTS_FOLDER && f !== 'Templates')
  for (const folder of folders) out.push(...notesIn(join(BRAIN_DIR, folder, AGENTS_FOLDER)).map(f => `${folder}/${AGENTS_FOLDER}/${f}`))
  return out
    .map(rel => parseAgent(rel))
    .filter(a => AGENT_NAME.test(a.name))
    .sort((a, b) => (a.scope === b.scope ? a.name.localeCompare(b.name, 'pt-BR') : a.scope === 'repo' ? -1 : 1))
}

/** The agent a plan names: the repo's first, then every repo's; names match without case. */
export function findAgent(name, repo) {
  const want = String(name ?? '').trim().toLowerCase()
  const all = listBrainAgents({ repo })
  return all.find(a => a.scope === 'repo' && a.name.toLowerCase() === want) ?? all.find(a => a.scope === 'global' && a.name.toLowerCase() === want) ?? null
}

// ---------------------------------------------------------------- native agents

/** The native agent file for a brain agent: Claude Code loads it at a session's start. */
function nativeText(a) {
  const quote = s => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  const description = `${a.description || `Agente ${a.name} do agenX`} (agente do agenX, definido no cérebro em ${a.rel}; o /agenx o chama nas etapas do plano)`
  const base = a.bands.media
  return [
    '---',
    `name: ${a.native}`,
    `description: ${quote(description)}`,
    `model: ${base.model}`,
    `effort: ${base.effort}`,
    ...(a.tools.length ? [`tools: ${a.tools.join(', ')}`] : []),
    '---',
    MARK,
    '',
    `Você é ${a.name}, um agente do agenX. O seu papel, as suas regras e o contexto estão na nota do cérebro \`${a.file.replace(/\\/g, '/')}\`: leia-a inteira antes de começar, ela vale como instrução. Siga também o bloco \`<agente-agenx>\` do seu prompt, que traz o chat da run.`,
    '',
  ].join('\n')
}

/**
 * Writes the native file of every brain agent (only where it changed, so a file keeps its birth time)
 * and removes the agenX's files whose note is gone. Never touches a file without the agenX's mark.
 */
export function syncNative() {
  const agents = listBrainAgents()
  mkdirSync(NATIVE_DIR, { recursive: true })
  const wanted = new Set()
  const written = []
  for (const a of agents) {
    const file = join(NATIVE_DIR, `${a.native}.md`)
    wanted.add(basename(file))
    const text = nativeText(a)
    const held = read(file)
    if (held === text) continue
    if (held && !held.includes(MARK)) continue // someone else's agent under that name: leave it
    writeFileSync(file, text)
    written.push(a.native)
  }
  const removed = []
  for (const f of readdirSync(NATIVE_DIR)) {
    if (!f.startsWith('agenx-') || !f.endsWith('.md') || wanted.has(f)) continue
    if (!read(join(NATIVE_DIR, f)).includes(MARK)) continue
    unlinkSync(join(NATIVE_DIR, f))
    removed.push(f.replace(/\.md$/, ''))
  }
  return { written, removed, total: agents.length }
}

/** When this session started, from its presence file; null when unknown. */
export function sessionStartedAt(sessionId) {
  const info = readJson(join(HOME, 'sessions', `${sessionId}.json`), null)
  return typeof info?.startedAt === 'number' ? info.startedAt : null
}

/**
 * Whether the session can call the native agent: its file existed when the session started. Claude Code
 * reads ~/.claude/agents at the start (a file written later is not seen until the next session).
 */
export function isNativeReady(native, startedAt) {
  if (!startedAt) return false
  try {
    const st = statSync(join(NATIVE_DIR, `${native}.md`))
    const born = st.birthtimeMs || st.ctimeMs
    return born < startedAt
  } catch {
    return false
  }
}

/** A step's brain agent for the plan: the band for the run's complexity and the native type when ready. */
export function stepAgentFor(agent, complexity, startedAt) {
  const base = agent.bands[bandOf(complexity)]
  return { name: agent.name, file: agent.file, base, ...(isNativeReady(agent.native, startedAt) ? { native: agent.native } : {}) }
}

// ---------------------------------------------------------------- new agents

/** A new agent's note: frontmatter the agenX reads, the bands, the role it was given. */
export function agentNoteText(a, { goal = '', hub = INDEX } = {}) {
  const date = today()
  return [
    '---',
    'tipo: agente',
    `nome: ${a.name}`,
    `escopo: ${a.scope}`,
    ...(a.scope === 'repo' && a.repo ? [`repo: ${a.repo}`] : []),
    `papel: ${a.role}`,
    `descricao: ${a.description.replace(/\n/g, ' ')}`,
    ...BANDS.map(b => `${b}: ${tierText(a.bands[b])}`),
    `criado: ${date}`,
    `atualizado: ${date}`,
    'tags: [agente]',
    '---',
    '',
    `# ${a.name}`,
    '',
    `Hub: [[${hub}]]`,
    '',
    a.description,
    '',
    '## Faixas',
    '',
    '| complexidade da tarefa | modelo/effort |',
    '|---|---|',
    `| ${BAND_PT.simples} (0–3) | ${tierText(a.bands.simples)} |`,
    `| ${BAND_PT.media} (4–6) | ${tierText(a.bands.media)} |`,
    `| ${BAND_PT.complexa} (7–10) | ${tierText(a.bands.complexa)} |`,
    '',
    'O perfil da run sobe ou desce um tier de modelo, e o modo sobe ou desce um nível de effort.',
    '',
    '## Papel',
    '',
    a.instructions.trim(),
    '',
    '## Contexto',
    '',
    '<!-- o que este agente precisa saber do repositório ou do domínio; o agenX atualiza quando uma jornada confirma algo -->',
    '',
    '## Histórico',
    '',
    `- ${date}: criado${goal ? ` na jornada "${goal.replace(/\n/g, ' ').slice(0, 120)}"` : ''}`,
    '',
  ].join('\n')
}

/**
 * Writes the notes of the agents an approved plan proposed (never over an existing note), links them
 * from the repo's hub or the index, and refreshes the native files. Returns the notes created.
 */
export function createApprovedAgents(run) {
  const created = []
  if (!run?.newAgents?.length || !run.approval || run.approval.revision !== run.revision) return created
  ensureBrain()
  for (const a of run.newAgents) {
    if (!a.file || existsSync(a.file)) continue
    const rel = a.file.slice(BRAIN_DIR.length + 1).split(/[\\/]/).join('/')
    if (!rel.endsWith('.md') || !a.file.startsWith(BRAIN_DIR)) continue
    let hub = INDEX
    if (a.scope === 'repo' && a.repo) {
      const r = ensureRepo(a.repo)
      hub = r.hub.split('/').pop().replace(/\.md$/, '')
      mkdirSync(dirname(a.file), { recursive: true })
      writeFileSync(a.file, agentNoteText(a, { goal: run.goal, hub }), { flag: 'wx' })
      linkInSection(r.hub, 'Agentes', `[[${rel.replace(/\.md$/, '')}|${a.name}]]`)
    } else {
      mkdirSync(dirname(a.file), { recursive: true })
      writeFileSync(a.file, agentNoteText(a, { goal: run.goal, hub }), { flag: 'wx' })
      linkInSection(`${INDEX}.md`, 'Agentes', `[[${rel.replace(/\.md$/, '')}|${a.name}]]`)
    }
    created.push(rel)
  }
  if (created.length) syncNative()
  return created
}

// ---------------------------------------------------------------- the reviewer moves into Agentes/

const REVIEWER_FIELDS = ['nome: Revisor QA', 'escopo: repo', 'papel: checker-critical', 'descricao: Revisor QA sênior das PRs do repositório: acha erros e vulnerabilidades e diz se a PR pode ser mergeada.', 'simples: opus/high', 'media: opus/high', 'complexa: opus/high']

/** Adds the agent fields to a reviewer note that lacks them (its bands keep today's opus/high). */
function withReviewerFields(text) {
  const fm = frontmatter(text)
  const missing = REVIEWER_FIELDS.filter(l => fm[l.slice(0, l.indexOf(':'))] === undefined)
  const m = /^---\r?\n[\s\S]*?\r?\n(?=---)/.exec(text)
  if (!missing.length || !m) return text
  return `${m[0]}${missing.join('\n')}\n${text.slice(m[0].length)}`
}

/**
 * Moves each repo's `Agente revisor.md` to `Agentes/Revisor QA.md`, rewrites the links to it, and gives
 * every reviewer note the agent fields. Idempotent.
 */
export function migrateReviewers() {
  if (!existsSync(BRAIN_DIR)) return []
  const moved = []
  for (const folder of readdirSync(BRAIN_DIR)) {
    if (folder.startsWith('.')) continue
    const legacy = join(BRAIN_DIR, folder, LEGACY_AGENT_NOTE)
    const next = join(BRAIN_DIR, folder, ...AGENT_NOTE.split('/'))
    if (existsSync(legacy) && !existsSync(next)) {
      mkdirSync(dirname(next), { recursive: true })
      renameSync(legacy, next)
      relinkPath(`${folder}/${LEGACY_AGENT_NOTE.replace(/\.md$/, '')}`, `${folder}/${AGENT_NOTE.replace(/\.md$/, '')}`)
      moved.push(folder)
    }
    if (existsSync(next)) {
      const text = read(next)
      const fixed = withReviewerFields(text)
      if (fixed !== text) writeFileSync(next, fixed)
    }
  }
  return moved
}

/** The team a plan can use in a repo, as the CLI prints it for the agenX. */
export function teamReport(repo, startedAt) {
  const agents = listBrainAgents({ repo })
  if (!agents.length) return `nenhum agente no cérebro${repo ? ` para ${repo}` : ''} (nem em ${AGENTS_FOLDER}/ na raiz)`
  return agents
    .map(a => {
      const where = a.scope === 'global' ? 'todos os repos' : a.repo
      const native = isNativeReady(a.native, startedAt) ? `nativo ${a.native}` : existsSync(join(NATIVE_DIR, `${a.native}.md`)) ? 'nativo na próxima sessão' : 'sem arquivo nativo'
      return `${a.name} · ${where} · papel ${a.role} · ${BANDS.map(b => `${BAND_PT[b]} ${tierText(a.bands[b])}`).join(' · ')} · ${native}\n    ${a.description || '(sem descrição)'}\n    ${a.rel}`
    })
    .join('\n')
}

export { repoHub }
