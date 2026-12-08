// The flow's team, for the dashboard: which agents a session's plan can use, the agent a step is
// given in the Fluxo tab, and a model/effort the person saves as an agent's default (its band for
// the run's complexity, in the agent's note).
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { BANDS, BAND_PT, bandOf, flowModeOf, parseTier, shiftTier, stepDefaults, tierText, unshiftTier } from '../../core/run-core.ts'
import { findAgent, listBrainAgents, sessionStartedAt, stepAgentFor, syncNative } from './agents.mjs'
import { today } from './brain.mjs'
import { HOME, readJson } from './store.mjs'

/** The repo (`owner/repo`) a session runs in, from its presence file; else the run's reviewer repo. */
export function repoOf(sessionId, run) {
  const info = readJson(join(HOME, 'sessions', `${sessionId}.json`), null)
  return info?.repo?.key ?? run?.agent ?? null
}

/** The agents a step can be given: the brain's for the repo (and every repo's), then the plan's proposals. */
export function teamFor(sessionId, run) {
  const repo = repoOf(sessionId, run)
  const agents = listBrainAgents({ repo }).map(a => ({ name: a.name, role: a.role, scope: a.scope, description: a.description, bands: a.bands, isNew: false }))
  for (const a of run?.newAgents ?? []) {
    if (!agents.some(x => x.name.toLowerCase() === a.name.toLowerCase())) agents.push({ name: a.name, role: a.role, scope: a.scope, description: a.description, bands: a.bands, isNew: true })
  }
  return { repo, agents }
}

/** The step agent for a name: a brain agent, or one the plan proposes (its note comes with the approval). */
export function resolveStepAgent(sessionId, run, name) {
  const want = String(name ?? '').trim()
  if (!want) return { error: 'escolha um agente' }
  const complexity = Math.max(0, Math.min(10, Number(run?.complexity) || 0))
  const found = findAgent(want, repoOf(sessionId, run))
  if (found) return { agent: stepAgentFor(found, complexity, sessionStartedAt(sessionId)), role: found.role }
  const fresh = (run?.newAgents ?? []).find(a => a.name.toLowerCase() === want.toLowerCase())
  if (fresh?.file) return { agent: { name: fresh.name, file: fresh.file, base: fresh.bands[bandOf(complexity)] }, role: fresh.role }
  return { error: `o agente "${want}" não existe no cérebro nem entre os agentes novos do plano` }
}

/** The note's text with one band set: the frontmatter line, the Faixas table's row and `atualizado`. */
export function withBand(text, band, tier) {
  const value = tierText(tier)
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  if (!m) return text
  let fm = m[1]
  const line = new RegExp(`^${band}:.*$`, 'm')
  fm = line.test(fm) ? fm.replace(line, `${band}: ${value}`) : `${fm}\n${band}: ${value}`
  fm = /^atualizado:.*$/m.test(fm) ? fm.replace(/^atualizado:.*$/m, `atualizado: ${today()}`) : fm
  let rest = text.slice(m[0].length)
  const label = BAND_PT[band].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  rest = rest.replace(new RegExp(`^(\\|\\s*${label}\\s*\\([^)]*\\)\\s*\\|)\\s*[^|\\n]*\\|`, 'm'), `$1 ${value} |`)
  return `---\n${fm}\n---${rest}`
}

/**
 * Saves a step's model/effort as its agent's default for the run's band: the base that, shifted by
 * the run's profile and mode, gives back what the person chose. Writes the agent's note when it
 * exists (a proposed agent keeps it in the plan until the approval). Returns what to apply to the run.
 */
export function saveAgentDefault(run, stepId) {
  const step = run?.steps.find(s => s.id === stepId)
  if (!step?.agent) return { error: 'essa etapa não roda como um agente do time' }
  const band = bandOf(run.complexity)
  const mode = flowModeOf(run)
  const base = unshiftTier({ model: step.model, effort: step.effort }, run.profile, mode)
  const lands = shiftTier(base, run.profile, mode)
  const file = step.agent.file
  let wrote = false
  if (file && existsSync(file)) {
    const text = readFileSync(file, 'utf8')
    const next = withBand(text, band, base)
    if (next !== text) {
      writeFileSync(file, next)
      try {
        syncNative()
      } catch {}
    }
    wrote = true
  }
  const exact = lands.model === step.model && lands.effort === step.effort
  // The role caps the band: above it, other steps stay at the role's tier and this one keeps its pin.
  const capped = stepDefaults(step.role, { ...step.agent, base }, run.profile, mode)
  const isCapped = capped.model !== step.model || capped.effort !== step.effort
  return {
    ok: true,
    command: { type: 'agent-base', name: step.agent.name, band, base },
    text: `${step.agent.name}: ${tierText(base)} é o padrão na faixa ${BAND_PT[band]}${wrote ? '' : ' (vai para o cérebro com a aprovação)'}${isCapped ? `; o papel ${step.role} limita as etapas a ${tierText(capped)}, então esta fica fixada em ${tierText(step)}` : exact ? '' : `; com este perfil e modo, a etapa fica em ${tierText(lands)}`}`,
  }
}

export { BANDS, parseTier }
