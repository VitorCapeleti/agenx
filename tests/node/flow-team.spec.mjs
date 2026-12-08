// node --test tests/node — every step is a team agent: picking it and its model/effort in the Fluxo tab,
// saving that as the agent's default, its actions as thoughts, and the handoff in the channel.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { apply, chatReaches, chatReminder, newRun, nextAgentsOf, nextOfStep, parseChat, shiftTier, teamBlock, unshiftTier, validatePlan } from '../../core/run-core.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const HOME = mkdtempSync(join(tmpdir(), 'agenx-flow-team-'))
const PORT = 47000 + Math.floor(Math.random() * 1000)
const BASE = `http://127.0.0.1:${PORT}`
const env = { ...process.env, AGENX_HOME: HOME, AGENX_PORT: String(PORT), AGENX_NATIVE_DIR: join(HOME, 'native'), AGENX_CLI: '' }
const AGENTS = join(HOME, 'cerebro', 'Agentes')

const cli = (sid, args, input) => execFileSync(process.execPath, [join(ROOT, 'bin', 'agenx.mjs'), ...args, '--session', sid], { env, cwd: HOME, encoding: 'utf8', stdio: 'pipe', input })
const fails = (sid, args, input) => {
  try {
    cli(sid, args, input)
  } catch (err) {
    return String(err.stderr)
  }
  throw new Error(`expected ${args.join(' ')} to fail`)
}
const note = (name, role, tier) =>
  ['---', 'tipo: agente', `nome: ${name}`, 'escopo: global', `papel: ${role}`, `descricao: ${name} de teste`, `simples: ${tier}`, `media: ${tier}`, `complexa: ${tier}`, 'atualizado: 2026-01-01', '---', '', `# ${name}`, '', '## Faixas', '', '| complexidade da tarefa | modelo/effort |', '|---|---|', `| simples (0–3) | ${tier} |`, `| média (4–6) | ${tier} |`, `| complexa (7–10) | ${tier} |`, ''].join('\n')

let server
before(async () => {
  mkdirSync(AGENTS, { recursive: true })
  writeFileSync(join(AGENTS, 'Dev.md'), note('Dev', 'builder', 'sonnet/medium'))
  writeFileSync(join(AGENTS, 'QA.md'), note('QA', 'checker', 'sonnet/high'))
  server = spawn(process.execPath, [join(ROOT, 'dashboard', 'server.mjs')], { env, stdio: 'ignore' })
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return
    } catch {}
    await new Promise(r => setTimeout(r, 100))
  }
  throw new Error('server did not start')
})

after(() => {
  server?.kill()
  rmSync(HOME, { recursive: true, force: true })
})

const post = (sid, body) => fetch(`${BASE}/api/runs/${sid}/commands`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify(body) }).then(r => r.json())

// ---------------------------------------------------------------- the core

test('a saved default is the base that gives back the chosen tier under the run’s profile and mode', () => {
  for (const profile of ['economia', 'equilibrado', 'qualidade']) {
    for (const mode of ['padrao', 'pensativo']) {
      // Economia never reaches opus, so its tiers stop at sonnet.
      const tiers = profile === 'economia' ? [{ model: 'sonnet', effort: 'high' }, { model: 'haiku', effort: 'medium' }] : [{ model: 'sonnet', effort: 'high' }, { model: 'opus', effort: 'medium' }]
      for (const tier of tiers) {
        assert.deepEqual(shiftTier(unshiftTier(tier, profile, mode), profile, mode), tier, `${profile}/${mode} ${tier.model}/${tier.effort}`)
      }
    }
  }
  assert.deepEqual(unshiftTier({ model: 'sonnet', effort: 'medium' }, 'equilibrado', 'rapido'), { model: 'sonnet', effort: 'high' })
})

const agent = (name, tier = 'sonnet/medium') => ({ name, file: `C:/b/${name}.md`, base: { model: tier.split('/')[0], effort: tier.split('/')[1] } })

function planned(steps, extra = {}) {
  const run = newRun('s', 1)
  const r = apply(run, { type: 'plan', plan: { goal: 'g', playbook: 'build', complexity: 5, steps, ...extra } }, 2)
  assert.equal(r.ok, true, r.error)
  return run
}

test('who comes after a step: its dependents, else the next wave; an inline step is the agenX', () => {
  const run = planned([
    { id: 'map', title: 'Mapear', role: 'scout', wave: 1, agent: agent('Scout') },
    { id: 'api', title: 'API', role: 'builder', wave: 2, dependsOn: ['map'], agent: agent('Dev') },
    { id: 'tela', title: 'Tela', role: 'builder', wave: 2, agent: agent('Front') },
    { id: 'qa', title: 'QA', role: 'checker', wave: 3, dependsOn: ['api'], agent: agent('QA') },
    { id: 'fim', title: 'Fechar', role: 'builder', wave: 4, mode: 'inline', inlineReason: 'sintese' },
  ])
  const at = id => run.steps.find(s => s.id === id)
  assert.deepEqual(nextOfStep(run, at('map')), ['Dev'])
  assert.deepEqual(nextOfStep(run, at('tela')), ['QA'])
  assert.deepEqual(nextOfStep(run, at('qa')), ['agenX'])
  assert.deepEqual(nextOfStep(run, at('fim')), [])
  assert.deepEqual(nextAgentsOf(run, 'Dev'), ['QA'])
})

test('the team block tells the agent news comes by itself and how to hand over in the channel', () => {
  const block = teamBlock({ name: 'Dev', file: 'C:/b/Dev.md', cli: 'C:/p/agenx.mjs', sessionId: 's1', team: ['Dev', 'QA'], next: ['QA'] })
  assert.match(block, /chegam sozinhas, num lembrete logo depois de uma ação sua/)
  assert.match(block, /quem vem depois: QA/)
  assert.match(block, /chat send --as "Dev" --to "QA" --session s1 "Terminei <a etapa>: <o que entreguei e onde>\. @QA,/)
  assert.match(block, /conversa de WhatsApp entre colegas/)
  assert.match(block, /primeiro conte na sua DM.*chat send --as "Dev" --dm "Dev" --session s1 "<mensagem>".*depois avise no canal/)
  assert.doesNotMatch(block.trimEnd(), /\n/)
  const last = teamBlock({ name: 'QA', file: 'C:/b/QA.md', cli: 'C:/p/agenx.mjs', sessionId: 's1', team: ['Dev', 'QA'] })
  assert.match(last, /você é o último: avise o agenX/)
  assert.match(last, /--to "agenX"/)
})

test('an agent’s actions are kept as its thoughts: one line per change, at most 200', () => {
  const run = planned([{ id: 'api', title: 'API', role: 'builder', wave: 1, agent: agent('Dev') }])
  apply(run, { type: 'approve' }, 3)
  apply(run, { type: 'agent-start', stepId: 'api', toolUseId: 't1' }, 4)
  apply(run, { type: 'agent-bind', toolUseId: 't1', agentId: 'a1' }, 4)
  for (const [i, text] of ['lendo a.ts', 'lendo a.ts', 'editando a.ts'].entries()) apply(run, { type: 'agent-activity', agentId: 'a1', text }, 10 + i)
  assert.deepEqual(run.steps[0].log, [{ text: 'lendo a.ts', at: 10 }, { text: 'editando a.ts', at: 12 }])
  for (let i = 0; i < 250; i++) apply(run, { type: 'agent-activity', agentId: 'a1', text: `rodando teste ${i}` }, 100 + i)
  assert.equal(run.steps[0].log.length, 200)
  assert.equal(run.steps[0].log.at(-1).text, 'rodando teste 249')
})

test('the report an agent hands back when it finishes stays on its step, for its DM', () => {
  const run = planned([
    { id: 'api', title: 'API', role: 'builder', wave: 1, agent: agent('Dev') },
    { id: 'qa', title: 'QA', role: 'tester', wave: 1, agent: agent('QA') },
  ])
  apply(run, { type: 'approve' }, 3)
  for (const [i, id] of ['api', 'qa'].entries()) {
    apply(run, { type: 'agent-start', stepId: id, toolUseId: `t${i}` }, 4)
    apply(run, { type: 'agent-bind', toolUseId: `t${i}`, agentId: `a${i}` }, 4)
  }
  apply(run, { type: 'agent-end', agentId: 'a0', isOk: true, report: '  ## Relatório\n\nRota /health criada em src/routes.\u0007\n' }, 20)
  assert.deepEqual(run.steps[0].report, { text: '## Relatório\n\nRota /health criada em src/routes.', at: 20, isOk: true })
  assert.equal(run.steps[0].status, 'done')
  apply(run, { type: 'agent-end', agentId: 'a1', isOk: false, report: 'x'.repeat(25_000) }, 30)
  assert.equal(run.steps[1].report.isOk, false)
  assert.ok(run.steps[1].report.text.length < 20_100 && run.steps[1].report.text.endsWith('…(relatório cortado)'))
  const quiet = planned([{ id: 'api', title: 'API', role: 'builder', wave: 1, agent: agent('Dev') }])
  apply(quiet, { type: 'approve' }, 3)
  apply(quiet, { type: 'agent-start', stepId: 'api', toolUseId: 't1' }, 4)
  apply(quiet, { type: 'agent-bind', toolUseId: 't1', agentId: 'a1' }, 4)
  apply(quiet, { type: 'agent-end', agentId: 'a1', isOk: true, report: '   ' }, 5)
  assert.equal(quiet.steps[0].report, undefined, 'an empty answer leaves no report')
})

test('another agent for a step brings its role and its band, and a hand-picked tier unpins', () => {
  const run = planned([{ id: 'api', title: 'API', role: 'builder', wave: 1, agent: agent('Dev') }])
  assert.equal(apply(run, { type: 'edit-step', stepId: 'api', patch: { model: 'opus' } }, 3).ok, true)
  assert.equal(run.steps[0].isPinned, true)
  assert.equal(apply(run, { type: 'edit-step', stepId: 'api', patch: { agent: agent('QA', 'haiku/high'), role: 'checker' } }, 4).ok, true)
  const s = run.steps[0]
  assert.deepEqual([s.agent.name, s.role, s.mode, s.model, s.effort, s.isPinned], ['QA', 'checker', 'agent', 'haiku', 'high', undefined])
  assert.match(apply(run, { type: 'edit-step', stepId: 'api', patch: { agent: { name: '' } } }, 5).error, /inválid/)
})

test('a new default for an agent moves its steps that follow the defaults and unpins the one that chose it', () => {
  const run = planned(
    [
      { id: 'a', title: 'A', role: 'builder', wave: 1, agent: agent('Dev') },
      { id: 'b', title: 'B', role: 'builder', wave: 2, agent: agent('Dev') },
    ],
    { newAgents: [{ name: 'Dev', scope: 'global', role: 'builder', description: 'd', instructions: 'i', bands: { simples: 'sonnet/low', media: 'sonnet/medium', complexa: 'opus/high' } }] },
  )
  apply(run, { type: 'edit-step', stepId: 'a', patch: { model: 'opus', effort: 'high' } }, 3)
  assert.equal(apply(run, { type: 'agent-base', name: 'Dev', band: 'media', base: { model: 'opus', effort: 'high' } }, 4).ok, true)
  // The band goes up, but the builder role still caps the steps: the pinned one keeps its pin.
  assert.deepEqual(run.steps.map(s => [s.model, s.effort, s.isPinned]), [['opus', 'high', true], ['sonnet', 'medium', undefined]])
  assert.deepEqual(run.newAgents[0].bands.media, { model: 'opus', effort: 'high' })
})

test('the chat rules the mod shares: who a message reaches, and the reminder it reads', () => {
  const all = parseChat(['{"id":"1","at":1,"from":"Você","to":["Dev"],"text":"oi","thread":"Dev"}', 'lixo', '{"id":"2","at":2,"from":"Dev","to":[],"text":"eu"}', '{"id":"3","at":3,"from":"agenX","to":["QA"],"text":"só QA"}', ''].join('\n'))
  assert.equal(all.length, 3)
  assert.deepEqual(all.filter(m => chatReaches(m, 'Dev')).map(m => m.id), ['1'])
  assert.match(chatReminder('Dev', all.slice(0, 1)), /^\[agenx\] Mensagens novas para Dev[\s\S]*\[DM com Dev\] Você → Dev: oi$/)
})

// ---------------------------------------------------------------- the CLI

const plan = steps => JSON.stringify({ goal: 'Fazer', playbook: 'build', complexity: 5, steps })

test('every subagent step names a team agent; the agenX’s own steps need none', () => {
  const err = fails('s-cli', ['plan'], plan([{ id: 'a', title: 'A', role: 'builder', wave: 1 }]))
  assert.match(err, /etapa a: toda etapa de subagente roda como um agente do time/)
  assert.match(cli('s-cli', ['plan'], plan([{ id: 'a', title: 'A', agentName: 'Dev', wave: 1 }, { id: 'b', title: 'B', mode: 'inline', inlineReason: 'sintese', role: 'builder', wave: 2 }])), /aguardando aprovação/)
})

test('a finished step whose agent kept quiet gets its handoff from the agenX, once; one that spoke gets none', () => {
  const sid = 's-hand'
  cli(sid, ['plan'], plan([{ id: 'api', title: 'API', agentName: 'Dev', wave: 1 }, { id: 'qa', title: 'Testar', agentName: 'QA', wave: 2, dependsOn: ['api'] }, { id: 'fim', title: 'Fechar', mode: 'inline', inlineReason: 'sintese', role: 'builder', wave: 3 }]))
  cli(sid, ['approve'])
  cli(sid, ['step', 'api', 'running'])
  const out = cli(sid, ['step', 'api', 'done', '--note', 'rota /health pronta'])
  assert.match(out, /Passagem no canal \(Dev não avisou\): Dev terminou "API": rota \/health pronta\. @QA, é a sua vez\./)
  assert.match(out, /Resumo na DM de Dev \(ele não escreveu lá\): Dev terminou "API" e não passou aqui pra contar, então conto eu: rota \/health pronta\./)
  assert.doesNotMatch(cli(sid, ['step', 'api', 'done']), /Passagem|Resumo na DM/)
  cli(sid, ['step', 'qa', 'running'])
  cli(sid, ['chat', 'send', '--as', 'QA', '--to', 'agenX', 'Terminei os testes. @agenX, tudo verde.'])
  cli(sid, ['chat', 'send', '--as', 'QA', '--dm', 'QA', 'Rodei a suíte toda e passou, até o /health sem token.'])
  assert.doesNotMatch(cli(sid, ['step', 'qa', 'done', '--note', 'ok']), /Passagem|Resumo na DM/)
  const chat = readFileSync(join(HOME, 'runs', sid, 'chat.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
  assert.deepEqual(chat.map(m => [m.from, m.thread ?? 'canal', m.to.join(','), m.handoff ?? m.recap ?? null]), [
    ['agenX', 'canal', 'QA', 'api'],
    ['agenX', 'Dev', 'Você', 'api'],
    ['QA', 'canal', 'agenX', null],
    ['QA', 'QA', 'Você', null],
  ])
})

// ---------------------------------------------------------------- the dashboard

test('the Fluxo tab lists the team, gives a step an agent by name and saves a tier as the agent’s default', async () => {
  const sid = 's-dash'
  cli(sid, ['plan'], plan([{ id: 'api', title: 'API', agentName: 'Dev', wave: 1 }]))
  const team = await (await fetch(`${BASE}/api/runs/${sid}/team`)).json()
  assert.deepEqual(team.agents.map(a => [a.name, a.role]), [['Dev', 'builder'], ['QA', 'checker']])

  let r = await post(sid, { type: 'edit-step', stepId: 'api', patch: { agentName: 'QA' } })
  assert.equal(r.ok, true, r.error)
  assert.deepEqual([r.run.steps[0].agent.name, r.run.steps[0].role, r.run.steps[0].model, r.run.steps[0].effort], ['QA', 'checker', 'sonnet', 'high'])
  r = await post(sid, { type: 'edit-step', stepId: 'api', patch: { agentName: 'Ninguém' } })
  assert.match(r.error, /não existe no cérebro/)

  r = await post(sid, { type: 'edit-step', stepId: 'api', patch: { model: 'opus', effort: 'xhigh' } })
  assert.equal(r.run.steps[0].isPinned, true)
  r = await post(sid, { type: 'save-agent-default', stepId: 'api' })
  assert.equal(r.ok, true, r.error)
  assert.match(r.text, /QA: opus\/xhigh é o padrão na faixa média; o papel checker limita as etapas a sonnet\/high, então esta fica fixada em opus\/xhigh/)
  assert.equal(r.run.steps[0].isPinned, true)
  const text = readFileSync(join(AGENTS, 'QA.md'), 'utf8')
  assert.match(text, /^media: opus\/xhigh$/m)
  assert.match(text, /^\| média \(4–6\) \| opus\/xhigh \|$/m)
  assert.match(text, /^simples: sonnet\/high$/m, 'the other bands stay')

  r = await post(sid, { type: 'add-step', step: { id: 'doc', title: 'Docs', wave: 2, agentName: 'Dev' } })
  assert.equal(r.ok, true, r.error)
  assert.equal(r.run.steps.at(-1).agent.name, 'Dev')
})

test('a plan can still be validated from the core with steps that have no agent (old runs keep working)', () => {
  assert.deepEqual(validatePlan({ goal: 'g', playbook: 'p', steps: [{ id: 'a', title: 'A', role: 'builder' }] }).errors, [])
})

test('the dashboard shows the terminal mirrored into the DMs, beside the chat the CLI keeps', async () => {
  const sid = 's-mirror'
  cli(sid, ['plan'], plan([{ id: 'api', title: 'API', agentName: 'Dev', wave: 1 }]))
  cli(sid, ['chat', 'send', '--as', 'agenX', 'Onda 1 aberta.'])
  const lines = [
    { at: 1, busy: true },
    { at: 2, act: 'rodando git status' },
    { at: 3, id: 'm-3-1', mirror: true, from: 'Você', to: ['agenX'], thread: 'agenX', text: 'segue com o merge' },
    { at: 4, id: 'm-4-2', mirror: true, from: 'agenX', to: ['Você'], thread: 'agenX', text: 'O hook está no **lint-staged**, volto quando terminar.' },
    'linha quebrada',
    { at: 5, busy: false },
  ]
  writeFileSync(join(HOME, 'runs', sid, 'mirror.jsonl'), lines.map(l => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n')
  const snap = await (await fetch(`${BASE}/api/runs/${sid}`)).json()
  assert.deepEqual(snap.run.agenxLog, [{ text: 'rodando git status', at: 2 }])
  assert.equal(snap.run.agenxBusy, false)
  assert.deepEqual(snap.chat.filter(m => m.mirror).map(m => [m.from, m.thread, m.text.slice(0, 12)]), [['Você', 'agenX', 'segue com o '], ['agenX', 'agenX', 'O hook está ']])
  assert.ok(snap.chat.some(m => !m.mirror && m.text === 'Onda 1 aberta.'))
  assert.doesNotMatch(cli(sid, ['chat', 'inbox', '--as', 'agenX']), /segue com o merge/, 'the mirror never reaches an inbox')
})

test('the gear in the icon bar reads and changes the defaults of the next tasks, from its own page only', async () => {
  const get = async () => (await fetch(`${BASE}/api/config`)).json()
  const set = (body, origin = BASE) => fetch(`${BASE}/api/config`, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) })
  const before = await get()
  assert.ok(['economia', 'equilibrado', 'qualidade'].includes(before.profile))
  let r = await (await set({ profile: 'qualidade', mode: 'pensativo' })).json()
  assert.deepEqual(r.config, { profile: 'qualidade', mode: 'pensativo', searchModel: 'haiku' })
  assert.deepEqual(await get(), { profile: 'qualidade', mode: 'pensativo', searchModel: 'haiku' })
  const saved = JSON.parse(readFileSync(join(HOME, 'config.json'), 'utf8'))
  assert.equal(saved.profile, 'qualidade')
  assert.equal(saved.mode, 'pensativo')
  r = await (await set({ mode: 'auto' })).json()
  assert.deepEqual(r.config, { profile: 'qualidade', mode: 'auto', searchModel: 'haiku' })
  r = await (await set({ searchModel: 'sonnet' })).json()
  assert.equal(r.config.searchModel, 'sonnet')
  assert.equal(JSON.parse(readFileSync(join(HOME, 'config.json'), 'utf8')).searchModel, 'sonnet')
  assert.equal((await set({ searchModel: 'gpt' })).status, 400)
  await set({ searchModel: 'haiku' })
  assert.equal((await set({ mode: 'turbo' })).status, 400)
  assert.equal((await set({ profile: 'máximo' })).status, 400)
  assert.equal((await set({ profile: 'economia' }, 'http://evil.test')).status, 403)
  assert.equal((await get()).profile, 'qualidade')
})

test('the search before the plan: the CLI opens it, the dashboard sees it and changes its model', async () => {
  const sid = 's-search'
  const out = cli(sid, ['search', 'start', '--task', 'Webhook duplicado'])
  assert.match(out, /SEARCH_MODEL: haiku/)
  assert.match(out, /description "agenx:busca Mapear o repositório", subagent_type Explore, model haiku, effort low/)
  assert.match(out, /chat send --as Scout/)
  cli(sid, ['chat', 'send', '--as', 'agenX', 'Comecei pela busca.'])
  let snap = await (await fetch(`${BASE}/api/runs/${sid}`)).json()
  assert.equal(snap.run.revision, 0)
  assert.equal(snap.run.search.status, 'running')
  assert.deepEqual(snap.participants.slice(0, 3), ['agenX', 'Você', 'Scout'])
  assert.equal(snap.chat.at(-1).text, 'Comecei pela busca.')
  const card = (await (await fetch(`${BASE}/api/sessions`)).json()).sessions
  assert.ok(Array.isArray(card))

  const r = await post(sid, { type: 'search-model', model: 'sonnet' })
  assert.equal(r.ok, true, r.error)
  assert.equal(r.run.search.status, 'cancelled')
  assert.equal(r.run.search.model, 'sonnet')
  assert.match(cli(sid, ['status']), /trocada pelo usuário[\s\S]*search start --model sonnet/)
  assert.match(fails(sid, ['search', 'done', '--note', 'x']), /trocada para sonnet/)

  assert.match(cli(sid, ['search', 'start', '--model', 'sonnet']), /SEARCH_MODEL: sonnet/)
  snap = await (await fetch(`${BASE}/api/runs/${sid}`)).json()
  assert.equal(snap.run.search.attempts.length, 1)
  assert.equal(snap.run.goal, 'Webhook duplicado', 'the redo keeps the task')
  const map = join(HOME, 'mapa.json')
  writeFileSync(map, JSON.stringify({ areas: [{ name: 'src/webhooks', files: 4 }], facts: [['Stack', 'Node 24']], brain: 'nada' }))
  cli(sid, ['search', 'done', '--note', 'Duas áreas, sem testes do webhook.', '--file', map])
  snap = await (await fetch(`${BASE}/api/runs/${sid}`)).json()
  assert.equal(snap.run.search.status, 'done')
  assert.deepEqual(snap.run.search.found.areas, [{ name: 'src/webhooks', files: 4 }])

  cli(sid, ['plan'], plan([{ id: 'api', title: 'API', agentName: 'Dev', wave: 1 }]))
  snap = await (await fetch(`${BASE}/api/runs/${sid}`)).json()
  assert.equal(snap.run.revision, 1)
  assert.equal(snap.run.search.status, 'done', 'the plan keeps the search for the history')
  assert.match(fails(sid, ['search', 'start']), /já tem plano/)
  assert.equal((await post(sid, { type: 'search-model', model: 'opus' })).ok, false)
})

test('the search panel goes away once the plan exists: its hidden attribute wins over its display', () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'dashboard', 'styles.css'), 'utf8')
  assert.match(css, /\.search-phase\[hidden\]\s*\{\s*display:\s*none;?\s*\}/)
})

test('an execution agent the brain lacks is proposed from the plugin when the plan names it', () => {
  const sid = 's-builtin'
  cli(sid, ['plan'], plan([{ id: 'fim', title: 'Commits e corpo da PR', agentName: 'Integrador', wave: 1 }]))
  const run = JSON.parse(cli(sid, ['status', '--json']))
  assert.deepEqual(run.newAgents.map(a => [a.name, a.scope, a.role]), [['Integrador', 'global', 'builder']])
  assert.equal(run.steps[0].agent.name, 'Integrador')
  assert.match(run.newAgents[0].instructions, /nunca faz: git push/)
})
