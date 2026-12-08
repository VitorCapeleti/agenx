// node --test tests/node
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { agentBlock, agentSlug, brainFolder, withAgentBlock, apply, applyInbox, defaultsFor, escalate, flowModeOf, gate, newRun, parseFlowMode, summarize, validatePlan } from '../../core/run-core.ts'

const PLAN = {
  goal: 'Adicionar /health',
  playbook: 'scout-then-build',
  complexity: 4,
  steps: [
    { id: 'map', title: 'Mapear', role: 'scout', wave: 1 },
    { id: 'build', title: 'Implementar', role: 'builder', wave: 2, dependsOn: ['map'] },
    { id: 'check', title: 'Revisar', role: 'checker', wave: 3, dependsOn: ['build'] },
  ],
}

const planned = () => {
  const run = newRun('s', 1)
  assert.equal(apply(run, { type: 'plan', plan: PLAN, by: 'agenx' }, 2).ok, true)
  return run
}

test('a plan takes model, effort and agent from each role', () => {
  const run = planned()
  assert.deepEqual(
    run.steps.map(s => [s.id, s.agentType, s.model, s.effort]),
    [
      ['map', 'Explore', 'haiku', 'low'],
      ['build', 'general-purpose', 'sonnet', 'medium'],
      ['check', 'general-purpose', 'sonnet', 'high'],
    ],
  )
  assert.equal(run.status, 'awaiting_approval')
  assert.equal(run.revision, 1)
})

test('validation names every problem', () => {
  const { errors } = validatePlan({ goal: '', playbook: 'x', steps: [{ id: 'A B', title: '', role: 'builder', model: 'gpt', wave: 1, dependsOn: ['nope'] }] })
  const text = errors.join('\n')
  for (const bit of ['falta goal', 'id "A B"', 'falta title', 'model "gpt"', 'depende de "nope"']) assert.match(text, new RegExp(bit.replace(/[()]/g, '\\$&')))
})

test('a dependency must sit in an earlier wave', () => {
  const { errors } = validatePlan({ ...PLAN, steps: [{ id: 'a', title: 'A', role: 'builder', wave: 1, dependsOn: ['b'] }, { id: 'b', title: 'B', role: 'builder', wave: 1 }] })
  assert.match(errors.join(), /onda anterior/)
})

test('an approval holds for one revision; any edit asks again', () => {
  const run = planned()
  assert.equal(gate(run, 'map').ok, false)
  assert.equal(apply(run, { type: 'approve', revision: 1, by: 'chat' }, 3).ok, true)
  assert.equal(gate(run, 'map').ok, true)
  assert.equal(apply(run, { type: 'edit-step', stepId: 'build', patch: { model: 'opus' }, by: 'dashboard' }, 4).ok, true)
  assert.equal(run.revision, 2)
  assert.equal(run.status, 'awaiting_approval')
  const g = gate(run, 'map')
  assert.equal(g.ok, false)
  assert.match(g.reason, /não foi aprovado/)
  assert.equal(apply(run, { type: 'approve', revision: 1, by: 'dashboard' }, 5).ok, false, 'a stale approval is refused')
  assert.equal(apply(run, { type: 'approve', revision: 2, by: 'dashboard' }, 5).notify?.includes('APROVOU'), true)
})

test('the gate waits for dependencies, refuses inline and running steps', () => {
  const run = planned()
  apply(run, { type: 'approve' }, 3)
  assert.match(gate(run, 'build').reason, /espera map/)
  apply(run, { type: 'agent-start', stepId: 'map', toolUseId: 't1' }, 4)
  assert.match(gate(run, 'map').reason, /já está running/)
  apply(run, { type: 'step', stepId: 'map', status: 'done' }, 5)
  assert.equal(gate(run, 'build').ok, true)
  apply(run, { type: 'edit-step', stepId: 'check', patch: { mode: 'inline' } }, 6)
  apply(run, { type: 'approve' }, 7)
  assert.match(gate(run, 'check').reason, /inline/)
  apply(run, { type: 'pause', by: 'dashboard' }, 8)
  assert.match(gate(run, 'build').reason, /pausado/)
})

test('a running or done step cannot be edited', () => {
  const run = planned()
  apply(run, { type: 'approve' }, 3)
  apply(run, { type: 'step', stepId: 'map', status: 'running' }, 4)
  const r = apply(run, { type: 'edit-step', stepId: 'map', patch: { effort: 'max' } }, 5)
  assert.equal(r.ok, false)
  assert.match(r.error, /running/)
})

test('agent start, bind and end move the step and keep usage', () => {
  const run = planned()
  apply(run, { type: 'approve' }, 3)
  apply(run, { type: 'agent-start', stepId: 'map', toolUseId: 't1' }, 4)
  apply(run, { type: 'agent-bind', toolUseId: 't1', agentId: 'a1' }, 5)
  apply(run, { type: 'agent-end', agentId: 'a1', isOk: true, usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 } }, 6)
  const map = run.steps[0]
  assert.equal(map.status, 'done')
  assert.equal(map.usage.output, 5)
  assert.equal(run.status, 'running')
})

test('the profile picks the model and leaves the effort alone; pinned steps stay', () => {
  const run = planned()
  apply(run, { type: 'edit-step', stepId: 'check', patch: { model: 'opus' } }, 3)
  apply(run, { type: 'set-profile', profile: 'economia' }, 4)
  assert.deepEqual(
    run.steps.map(s => `${s.model}/${s.effort}`),
    ['haiku/low', 'haiku/medium', 'opus/high'],
  )
  assert.equal(defaultsFor('planner', 'economia').model, 'sonnet', 'one tier down, never below sonnet for the planner')
  assert.equal(defaultsFor('builder', 'qualidade').model, 'opus')
  assert.equal(defaultsFor('scout', 'qualidade').model, 'sonnet')
  assert.equal(defaultsFor('builder-complex', 'qualidade').model, 'opus', 'opus is the top')
})

test('the mode picks the effort: rápido one level down to medium at most, pensativo one up to xhigh', () => {
  const effort = (role, mode) => defaultsFor(role, 'equilibrado', mode).effort
  assert.deepEqual(['scout', 'builder', 'checker', 'planner'].map(r => effort(r, 'rapido')), ['low', 'low', 'medium', 'medium'])
  assert.deepEqual(['scout', 'builder', 'checker', 'planner'].map(r => effort(r, 'padrao')), ['low', 'medium', 'high', 'high'])
  assert.deepEqual(['scout', 'builder', 'checker', 'planner'].map(r => effort(r, 'pensativo')), ['medium', 'high', 'xhigh', 'xhigh'])
  // The two axes together, as the person picks them.
  assert.deepEqual(defaultsFor('builder', 'qualidade', 'rapido'), { ...defaultsFor('builder', 'qualidade'), model: 'opus', effort: 'low' })
  assert.equal(`${defaultsFor('builder', 'economia', 'rapido').model}/${defaultsFor('builder', 'economia', 'rapido').effort}`, 'haiku/low')
  assert.equal(`${defaultsFor('builder', 'equilibrado', 'pensativo').model}/${defaultsFor('builder', 'equilibrado', 'pensativo').effort}`, 'sonnet/high')
})

test('a plan takes its mode, and a mode change retunes pending steps and asks for approval again', () => {
  const run = newRun('s', 1)
  assert.equal(apply(run, { type: 'plan', plan: { ...PLAN, flowMode: 'rapido', profile: 'qualidade' } }, 2).ok, true)
  assert.equal(run.flowMode, 'rapido')
  assert.deepEqual(run.steps.map(s => `${s.model}/${s.effort}`), ['sonnet/low', 'opus/low', 'opus/medium'])
  apply(run, { type: 'approve' }, 3)
  apply(run, { type: 'step', stepId: 'map', status: 'done' }, 4)
  apply(run, { type: 'edit-step', stepId: 'check', patch: { effort: 'low' } }, 5)
  const r = apply(run, { type: 'set-flow-mode', flowMode: 'pensativo', by: 'dashboard' }, 6)
  assert.equal(r.ok, true)
  assert.match(r.notify, /modo para pensativo/)
  assert.equal(run.status, 'awaiting_approval')
  assert.deepEqual(run.steps.map(s => `${s.model}/${s.effort}`), ['sonnet/low', 'opus/high', 'opus/low'], 'done and pinned steps stay')
  assert.match(summarize(run), /modo pensativo · perfil qualidade/)
  assert.equal(apply(run, { type: 'set-flow-mode', flowMode: 'turbo' }, 7).ok, false)
  assert.equal(apply(run, { type: 'plan', plan: { ...PLAN, flowMode: 'turbo' } }, 8).ok, false)
})

test('a mode is read the way a person writes it; old runs count as padrão', () => {
  assert.equal(parseFlowMode('Rápido'), 'rapido')
  assert.equal(parseFlowMode(' padrão '), 'padrao')
  assert.equal(parseFlowMode('pensativo'), 'pensativo')
  assert.equal(parseFlowMode('auto'), null)
  assert.equal(flowModeOf({}), 'padrao')
  const run = planned()
  delete run.flowMode
  assert.match(summarize(run), /modo padrão/)
})

test('escalate climbs effort, then tier', () => {
  assert.deepEqual(escalate({ model: 'haiku', effort: 'low' }), { model: 'haiku', effort: 'medium' })
  assert.deepEqual(escalate({ model: 'haiku', effort: 'medium' }), { model: 'sonnet', effort: 'medium' })
  assert.deepEqual(escalate({ model: 'opus', effort: 'high' }), { model: 'opus', effort: 'xhigh' })
  assert.deepEqual(escalate({ model: 'opus', effort: 'xhigh' }), { model: 'opus', effort: 'xhigh' })
})

test('the inbox is applied once, bad lines acked, partial lines waited for', () => {
  const run = planned()
  const lines = [JSON.stringify({ id: 'x1', type: 'approve', by: 'dashboard' }), 'not json', JSON.stringify({ id: 'x2', type: 'cancel', by: 'chat' })]
  const notes = applyInbox(run, lines, 9)
  assert.equal(run.consumed, 3)
  assert.equal(run.acks.x1.ok, true)
  assert.equal(run.status, 'cancelled')
  assert.equal(notes.length, 1, 'only the dashboard approval is told to the session')
  assert.deepEqual(applyInbox(run, lines, 10), [])
  assert.equal(run.events.filter(e => e.text === 'cancelou a run').length, 1)
})

test('a replan keeps steps that already ran', () => {
  const run = planned()
  apply(run, { type: 'approve' }, 3)
  apply(run, { type: 'step', stepId: 'map', status: 'done', note: 'ok' }, 4)
  apply(run, { type: 'plan', plan: { ...PLAN, steps: [...PLAN.steps, { id: 'docs', title: 'Docs', role: 'writer', wave: 4 }] } }, 5)
  assert.equal(run.steps.find(s => s.id === 'map').status, 'done')
  assert.equal(run.steps.length, 4)
  assert.equal(run.revision, 2)
})

test('a replan over a run still going keeps done and running steps, and renews the rest', () => {
  const run = planned()
  apply(run, { type: 'approve' }, 3)
  apply(run, { type: 'step', stepId: 'map', status: 'done', note: 'ok' }, 4)
  apply(run, { type: 'agent-start', stepId: 'build', toolUseId: 't1' }, 5)
  apply(run, { type: 'step', stepId: 'check', status: 'failed', note: 'quebrou' }, 6)
  apply(run, { type: 'plan', plan: PLAN }, 7)
  assert.deepEqual(run.steps.map(s => s.status), ['done', 'running', 'pending'])
  assert.equal(run.steps[0].note, 'ok')
  assert.equal(run.steps[1].toolUseId, 't1')
  assert.equal(run.steps[2].note, undefined)
  assert.equal(run.status, 'awaiting_approval')
})

test('a plan over a finished run starts over: every step pending, nothing carried', () => {
  for (const end of [{ type: 'finish', summary: 'feito' }, { type: 'finish', status: 'failed' }, { type: 'cancel' }]) {
    const run = planned()
    apply(run, { type: 'approve' }, 3)
    apply(run, { type: 'agent-start', stepId: 'map', toolUseId: 't1' }, 4)
    apply(run, { type: 'agent-bind', toolUseId: 't1', agentId: 'a1' }, 5)
    apply(run, { type: 'agent-end', agentId: 'a1', isOk: true, usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 } }, 6)
    apply(run, { type: 'step', stepId: 'build', status: 'done', note: 'ok' }, 7)
    apply(run, end, 8)
    assert.equal(apply(run, { type: 'plan', plan: PLAN }, 9).ok, true)
    assert.equal(run.status, 'awaiting_approval', end.type)
    assert.equal(run.approval, null)
    assert.equal(run.summary, undefined)
    for (const s of run.steps) {
      assert.equal(s.status, 'pending', `${end.type}: ${s.id}`)
      for (const key of ['note', 'usage', 'agentId', 'toolUseId', 'startedAt', 'endedAt']) assert.equal(s[key], undefined, `${s.id}.${key}`)
    }
    assert.ok(run.events.some(e => e.text.startsWith('nova jornada')))
    assert.equal(gate(run, 'map').ok, false, 'the new plan needs its own approval')
  }
})

test('a plan names its repo agent as owner/repo', () => {
  for (const agent of ['acme/meu-app', 'a-b/d_e.f', undefined, null]) assert.deepEqual(validatePlan({ ...PLAN, agent }).errors, [], String(agent))
  for (const agent of ['meu-app', '../x', 'a/..', 'a/.', 'a_b/c', '_a/c', 'a/b/c', 'a b/c', '/repo', 'owner/', '', 42]) {
    assert.match(validatePlan({ ...PLAN, agent }).errors.join(), /agent ".*" inválido \(use owner\/repo/, String(agent))
  }
  assert.equal(agentSlug('acme/meu-app'), 'acme__meu-app')
})

test('the run keeps the plan’s agent; a replan without it clears it', () => {
  const run = newRun('s', 1)
  apply(run, { type: 'plan', plan: { ...PLAN, agent: ' acme/meu-app ' } }, 2)
  assert.equal(run.agent, 'acme/meu-app')
  assert.match(summarize(run), /Agente: revisor-meu-app \(acme\/meu-app, ainda sem arquivo\)/)
  assert.match(summarize(run, { name: 'revisor-cf' }), /Agente: revisor-cf \(acme\/meu-app\)$/m)
  assert.equal(apply(run, { type: 'plan', plan: { ...PLAN, agent: 'nope' } }, 3).ok, false)
  assert.equal(run.agent, 'acme/meu-app')
  apply(run, { type: 'plan', plan: PLAN }, 4)
  assert.equal(run.agent, undefined)
  assert.doesNotMatch(summarize(run), /Agente:/)
})

test('the agent block points at the file and never carries it', () => {
  const b = agentBlock('o/r', 'C:\\a\\o__r.md')
  assert.match(b, /^<agente-do-repo repo="o\/r" arquivo="C:\/a\/o__r.md">Antes de tudo, leia este arquivo inteiro.*<\/agente-do-repo>\n\n$/)
  assert.equal(b, agentBlock('o/r', 'C:/a/o__r.md'))
  const run = planned()
  assert.equal(apply(run, { type: 'repo-agent', stepId: 'map', repo: 'o/r', isNew: true }, 3).ok, true)
  assert.equal(run.events.at(-1).text, 'map → agente do repo o/r (ainda sem arquivo)')
})

test('the block goes in front once, and a prompt that has it stays the same', () => {
  const b = agentBlock('o/r', 'C:/a/o__r.md')
  assert.equal(withAgentBlock('Faça.', b), `${b}Faça.`)
  const ready = `${b}Faça.`
  assert.equal(withAgentBlock(ready, b), ready)
  assert.equal(withAgentBlock(`${b.trimEnd()}\r\nFaça.`, b), `${b.trimEnd()}\r\nFaça.`)
  assert.equal(withAgentBlock(`${b}${b}Faça.`, b), `${b}Faça.`)
  assert.equal(withAgentBlock('<agente-do-repo repo="o/r" arquivo="x">\nvelho\n</agente-do-repo>\n\nFaça.', b), `${b}Faça.`)
})

test('a step set back to pending or failed lets go of its agent, and running by hand can still launch', () => {
  const run = planned()
  run.status = 'approved'
  run.approval = { by: 'chat', at: 1, revision: run.revision }
  apply(run, { type: 'agent-start', stepId: 'map', toolUseId: 't1' }, 3)
  assert.equal(gate(run, 'map').ok, false)
  apply(run, { type: 'step', stepId: 'map', status: 'failed' }, 4)
  assert.equal(run.steps.find(s => s.id === 'map').toolUseId, undefined)
  apply(run, { type: 'step', stepId: 'map', status: 'running' }, 5)
  assert.equal(gate(run, 'map').ok, true)
})

test('an edit changes only the editable fields of a step', () => {
  const run = planned()
  const r = apply(run, { type: 'edit-step', stepId: 'build', patch: { effort: 'high', status: 'done', agentId: 'x', usage: { input: 1 } }, by: 'dashboard' }, 3)
  assert.equal(r.ok, true)
  const build = run.steps.find(s => s.id === 'build')
  assert.equal(build.effort, 'high')
  assert.equal(build.status, 'pending')
  assert.equal(build.agentId, undefined)
  assert.equal(build.usage, undefined)
  assert.doesNotMatch(run.events.at(-1).text, /status|agentId/)
  assert.match(apply(run, { type: 'edit-step', stepId: 'build', patch: { agentType: 'x; rm -rf /' } }, 4).error, /agentType inválido/)
  assert.match(apply(run, { type: 'edit-step', stepId: 'build', patch: { dependsOn: 'map' } }, 4).error, /lista de ids/)
  assert.equal(apply(run, { type: 'edit-step', stepId: 'build', patch: { agentType: 'my-plugin:reviewer' } }, 5).ok, true)
})

test('a chat approval counts only after the person wrote, once the revision was made', () => {
  const run = planned()
  const at = run.revisedAt
  assert.equal(at, 2)
  const r = apply(run, { type: 'approve', by: 'chat' }, 3, { heardAt: 1 })
  assert.equal(r.ok, false)
  assert.match(r.error, /ninguém aprovou a rev 1/)
  assert.equal(apply(run, { type: 'approve', by: 'chat' }, 4, { heardAt: null }).ok, false, 'nothing heard since the mod started')
  assert.equal(apply(run, { type: 'approve', by: 'dashboard' }, 5, { heardAt: null }).ok, true, 'the dashboard is the person too')
  apply(run, { type: 'edit-step', stepId: 'build', patch: { effort: 'high' } }, 6)
  assert.equal(run.revisedAt, 6)
  assert.equal(apply(run, { type: 'approve', by: 'chat' }, 7, { heardAt: 5 }).ok, false, 'an answer to an older revision')
  assert.equal(apply(run, { type: 'approve', by: 'chat' }, 8, { heardAt: 7 }).ok, true)
  const plain = planned()
  assert.equal(apply(plain, { type: 'approve', by: 'chat' }, 3).ok, true, 'the CLI without the mod cannot tell, and lets it through')
})

test('the brain log: a line per note read or written, and nothing before there is a plan', () => {
  const empty = newRun('s', 1)
  assert.equal(apply(empty, { type: 'brain', action: 'leu', note: 'a/b.md' }, 2).ok, true)
  assert.equal(empty.events.length, 0)
  const run = planned()
  assert.equal(apply(run, { type: 'brain', action: 'leu', note: 'app/Bug/x.md' }, 3).ok, true)
  assert.equal(run.events.at(-1).text, 'cérebro: leu app/Bug/x.md')
  assert.equal(apply(run, { type: 'brain', action: 'apagou', note: 'x' }, 4).ok, false)
  assert.equal(apply(run, { type: 'brain', action: 'leu', note: '' }, 5).ok, false)
  assert.equal(brainFolder('acme/meu-app'), 'meu-app')
  assert.equal(brainFolder('acme/.github'), 'github')
  assert.equal(brainFolder('meu-app'), 'meu-app')
})

test('an inline step needs a named reason; direct only in the direct playbook', () => {
  const inline = (reason, playbook = 'scout-then-build') => validatePlan({ goal: 'g', playbook, steps: [{ id: 'fim', title: 'Fechar', role: 'builder', wave: 1, mode: 'inline', ...(reason ? { inlineReason: reason } : {}) }] }).errors.join('\n')
  assert.match(inline(undefined), /inlineReason/)
  assert.match(inline('rapidinho'), /inlineReason "rapidinho" inválido/)
  assert.match(inline('direct'), /só no playbook direct/)
  assert.equal(inline('direct', 'direct'), '')
  for (const r of ['ok', 'humano', 'sintese']) assert.equal(inline(r), '')
  const run = newRun('s', 1)
  apply(run, { type: 'plan', plan: { goal: 'g', playbook: 'research', steps: [{ id: 'fim', title: 'Síntese', role: 'writer', wave: 1, mode: 'inline', inlineReason: 'sintese' }] }, by: 'agenx' }, 2)
  assert.equal(run.steps[0].inlineReason, 'sintese')
  assert.match(summarize(run), /inline \(agenX: síntese final\)/)
})

test('economia keeps a step the plan pins at sonnet, except planner and checker-critical', () => {
  const steps = [
    { id: 'a', title: 'A', role: 'builder', wave: 1, model: 'opus' },
    { id: 'b', title: 'B', role: 'planner', wave: 1, model: 'opus' },
    { id: 'c', title: 'C', role: 'checker-critical', wave: 1, model: 'opus' },
  ]
  const eco = validatePlan({ goal: 'g', playbook: 'audit', profile: 'economia', steps }).steps
  assert.deepEqual(eco.map(s => s.model), ['sonnet', 'opus', 'opus'])
  const bal = validatePlan({ goal: 'g', playbook: 'audit', profile: 'equilibrado', steps }).steps
  assert.deepEqual(bal.map(s => s.model), ['opus', 'opus', 'opus'])
  const run = newRun('s', 1)
  apply(run, { type: 'plan', plan: { goal: 'g', playbook: 'audit', profile: 'economia', steps }, by: 'agenx' }, 2)
  assert.equal(apply(run, { type: 'edit-step', stepId: 'a', patch: { model: 'opus' } }, 3).ok, true)
  assert.equal(run.steps[0].model, 'opus', 'a person editing goes past the ceiling')
})

test('the scout binds, logs its actions and ends like a step, and a finished journey starts over with a search', () => {
  const run = newRun('s', 1)
  assert.equal(apply(run, { type: 'search-start', task: 'Mapear', model: 'haiku', effort: 'low' }, 2).ok, true)
  assert.equal(apply(run, { type: 'search-agent', toolUseId: 'tu1' }, 3).ok, true)
  apply(run, { type: 'agent-bind', toolUseId: 'tu1', agentId: 'ag1' }, 4)
  apply(run, { type: 'agent-activity', agentId: 'ag1', text: 'lendo src/a.ts' }, 5)
  apply(run, { type: 'agent-activity', agentId: 'ag1', text: 'lendo src/a.ts' }, 6)
  assert.deepEqual(run.search.log.map(l => l.text), ['lendo src/a.ts'])
  apply(run, { type: 'agent-end', agentId: 'ag1', isOk: true, report: 'mapa', usage: { input: 1, output: 2, cacheRead: 3, cacheWrite: 0 } }, 7)
  assert.equal(run.search.status, 'running', 'the agenX still sums it up')
  assert.equal(run.search.report, 'mapa')
  assert.match(summarize(run), /^Antes do plano: Mapear\nBusca: buscando · Scout Explore haiku\/low/)
  apply(run, { type: 'search-end', status: 'done', note: 'ok', found: { areas: [{ name: 'src', files: '3' }, { name: '' }], facts: [['Stack', 'Node'], 'x'] } }, 8)
  assert.deepEqual(run.search.found, { areas: [{ name: 'src', files: 3 }], facts: [['Stack', 'Node']] })
  apply(run, { type: 'plan', plan: PLAN, by: 'agenx' }, 9)
  apply(run, { type: 'finish', status: 'done' }, 10)
  assert.equal(apply(run, { type: 'search-start', task: 'Outra', model: 'sonnet', effort: 'low' }, 11).ok, true)
  assert.deepEqual([run.revision, run.steps.length, run.status, run.goal, run.search.model, run.search.attempts], [0, 0, 'awaiting_approval', 'Outra', 'sonnet', undefined])
})
