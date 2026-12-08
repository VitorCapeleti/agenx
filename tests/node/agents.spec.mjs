// node --test tests/node — the brain's agents (bands, plans, approval, native files) and the run's chat.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { activityOf, apply, bandOf, newRun, parseTier, shiftTier, stepDefaults, teamBlock, validatePlan, withBlocks } from '../../core/run-core.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const HOME = mkdtempSync(join(tmpdir(), 'agenx-agents-'))
const NATIVE = join(HOME, 'native-agents')
const B = join(HOME, 'cerebro')
const PORT = 46000 + Math.floor(Math.random() * 1000)
const BASE = `http://127.0.0.1:${PORT}`
const env = { ...process.env, AGENX_HOME: HOME, AGENX_PORT: String(PORT), AGENX_NATIVE_DIR: NATIVE, AGENX_CLI: '' }

const run = (sid, args, input) => execFileSync(process.execPath, [join(ROOT, 'bin', 'agenx.mjs'), ...args, '--session', sid], { env, cwd: HOME, encoding: 'utf8', stdio: 'pipe', input })
const fails = (sid, args, input) => {
  try {
    run(sid, args, input)
  } catch (err) {
    return String(err.stderr)
  }
  throw new Error(`expected ${args.join(' ')} to fail`)
}
const presence = (sid, startedAt) => {
  mkdirSync(join(HOME, 'sessions'), { recursive: true })
  writeFileSync(join(HOME, 'sessions', `${sid}.json`), JSON.stringify({ sessionId: sid, cwd: HOME, startedAt, at: startedAt }))
}
const put = (rel, text) => {
  mkdirSync(dirname(join(B, rel)), { recursive: true })
  writeFileSync(join(B, rel), text)
}

const DEV = `---
tipo: agente
nome: Dev
escopo: repo
repo: acme/loja
papel: builder
descricao: Implementa mudanças seguindo os padrões da loja.
simples: haiku/medium
media: sonnet/high
complexa: opus/high
---

# Dev

## Papel

Implementa.
`

let server
before(async () => {
  put('loja/Agentes/Dev.md', DEV)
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

// ------------------------------------------------------------ core

test('a complexity score picks a band, and the profile and the mode move it one level', () => {
  assert.deepEqual([0, 3, 4, 6, 7, 10].map(bandOf), ['simples', 'simples', 'media', 'media', 'complexa', 'complexa'])
  assert.deepEqual(parseTier(' Sonnet / HIGH '), { model: 'sonnet', effort: 'high' })
  assert.equal(parseTier('gpt/high'), null)
  const base = { model: 'sonnet', effort: 'high' }
  assert.deepEqual(shiftTier(base, 'qualidade', 'pensativo'), { model: 'opus', effort: 'xhigh' })
  assert.deepEqual(shiftTier(base, 'economia', 'rapido'), { model: 'haiku', effort: 'medium' })
  const agent = { name: 'Dev', file: 'C:/b/Dev.md', base }
  const d = stepDefaults('builder', agent, 'equilibrado', 'padrao')
  assert.equal(d.agentType, 'general-purpose')
  assert.deepEqual([d.model, d.effort], ['sonnet', 'medium'], 'the builder role caps the band')
  assert.equal(stepDefaults('builder', { ...agent, native: 'agenx-loja-dev' }, 'equilibrado').agentType, 'agenx-loja-dev')
})

test('a plan step that runs as an agent takes its band, and a profile change moves it like a role', () => {
  const agent = { name: 'Dev', file: 'C:/b/Dev.md', base: { model: 'sonnet', effort: 'high' } }
  const plan = { goal: 'x', playbook: 'direct', complexity: 5, steps: [{ id: 'build', title: 'Fazer', role: 'builder', agent }] }
  const r = newRun('s', 1)
  assert.equal(apply(r, { type: 'plan', plan }, 2).ok, true)
  assert.deepEqual([r.steps[0].model, r.steps[0].effort, r.steps[0].isPinned], ['sonnet', 'medium', undefined])
  assert.equal(apply(r, { type: 'set-profile', profile: 'qualidade' }, 3).ok, true)
  assert.equal(r.steps[0].model, 'opus', 'qualidade moves the agent one tier up')
  assert.equal(apply(r, { type: 'set-flow-mode', flowMode: 'rapido' }, 4).ok, true)
  assert.equal(r.steps[0].effort, 'low', 'rápido moves the effort one level down (the role, lower than the band, decides)')
  const bad = validatePlan({ ...plan, steps: [{ id: 'a', title: 'A', agent: { name: '../x', file: 'x.txt', base: { model: 'gpt', effort: 'high' } } }] })
  assert.equal(bad.errors.length, 3)
})

test('new agents in a plan are checked and kept on the run until the approval', () => {
  const good = { name: 'Auditor de segurança', scope: 'global', role: 'checker-critical', description: 'Audita.', instructions: 'Você audita.', bands: { simples: 'sonnet/high', media: 'opus/high', complexa: 'opus/xhigh' } }
  const r = newRun('s', 1)
  assert.equal(apply(r, { type: 'plan', plan: { goal: 'x', playbook: 'direct', newAgents: [good], steps: [{ id: 'a', title: 'A' }] } }, 2).ok, true)
  assert.equal(r.newAgents[0].bands.complexa.effort, 'xhigh')
  const errors = validatePlan({ goal: 'x', playbook: 'direct', newAgents: [{ ...good, name: 'agenX', scope: 'x', role: 'chefe', bands: { simples: 'opus' } }], steps: [{ id: 'a', title: 'A' }] }).errors
  assert.ok(errors.some(e => /nome "agenX"/.test(e)))
  assert.ok(errors.some(e => /scope/.test(e)))
  assert.ok(errors.some(e => /role "chefe"/.test(e)))
  assert.ok(errors.some(e => /bands.simples/.test(e)))
})

test('the blocks go in front once, in order, and an old block is replaced', () => {
  const team = teamBlock({ name: 'Dev', file: 'C:\\b\\Dev.md', cli: 'C:\\p\\agenx.mjs', sessionId: 's1', team: ['Dev', 'QA'] })
  assert.match(team, /^<agente-agenx nome="Dev" arquivo="C:\/b\/Dev.md">/)
  assert.match(team, /chat inbox --as "Dev" --session s1/)
  assert.match(team, /com agenX, Você \(o usuário\), QA\)/)
  assert.doesNotMatch(team.trimEnd(), /\n/, 'one line, to be copied as it is')
  const repo = '<agente-do-repo repo="a/b" arquivo="C:/r.md">leia</agente-do-repo>\n\n'
  const p = withBlocks('faça X', [repo, team])
  assert.ok(p.startsWith(repo + team))
  assert.equal(withBlocks(p, [repo, team]), p)
  assert.equal(withBlocks(`${team}faça X`, [repo, team]), p)
})

test('a message from the person to the agenX tells the session', () => {
  const r = newRun('s', 1)
  const out = apply(r, { type: 'chat-note', text: 'troque o Dev por opus', by: 'dashboard' }, 2)
  assert.equal(out.ok, true)
  assert.match(out.notify, /^\[agenx\] Mensagem do usuário no chat da run: "troque o Dev por opus"/)
  assert.equal(apply(r, { type: 'chat-note', text: '  ' }, 3).ok, false)
})

// ------------------------------------------------------------ CLI, brain and native agents

test('a plan names a brain agent: its band for the complexity, general-purpose until the session knows the native file', () => {
  presence('s-old', Date.now() - 60_000)
  run('s-old', ['session'])
  assert.ok(existsSync(join(NATIVE, 'agenx-loja-dev.md')), 'the session syncs the native agents')
  const native = readFileSync(join(NATIVE, 'agenx-loja-dev.md'), 'utf8')
  assert.match(native, /^---\nname: agenx-loja-dev\n/)
  assert.match(native, /\nmodel: sonnet\neffort: high\n/, 'the native file takes the média band')
  assert.match(native, /<!-- agenx:agente -->/)
  const plan = JSON.stringify({ goal: 'Fazer', playbook: 'direct', complexity: 8, steps: [{ id: 'build', title: 'Fazer', agentName: 'dev', wave: 1 }] })
  run('s-old', ['plan', '--repo', 'acme/loja'], plan)
  const step = JSON.parse(run('s-old', ['status', '--json'])).steps[0]
  assert.deepEqual([step.agent.name, step.model, step.effort, step.role, step.agentType], ['Dev', 'sonnet', 'medium', 'builder', 'general-purpose'], 'the complexa band opus/high, capped by the builder role')
  const status = run('s-old', ['status'])
  assert.match(status, /agente Dev \(builder\)/)
  assert.match(status, /TEAM_BLOCK Dev .*<agente-agenx nome="Dev" arquivo="[^"]*cerebro\/loja\/Agentes\/Dev\.md">/)

  presence('s-new', Date.now() + 5_000)
  run('s-new', ['plan', '--repo', 'acme/loja'], plan)
  assert.equal(JSON.parse(run('s-new', ['status', '--json'])).steps[0].agentType, 'agenx-loja-dev', 'a session started after the file calls the native agent')

  assert.match(fails('s-old', ['plan', '--repo', 'acme/loja'], plan.replace('dev', 'Ninguém')), /agente "Ninguém" não existe/)
})

test('a proposed agent goes to the brain only after the approval, with its native file', () => {
  const sid = 's-new-agent'
  presence(sid, Date.now() - 60_000)
  const plan = {
    goal: 'Auditar',
    playbook: 'audit',
    complexity: 2,
    newAgents: [{ name: 'Auditor', scope: 'repo', role: 'checker-critical', description: 'Audita a loja.', instructions: 'Você audita.', bands: { simples: 'sonnet/high', media: 'opus/high', complexa: 'opus/xhigh' } }],
    steps: [{ id: 'sec', title: 'Auditar', agentName: 'Auditor', wave: 1 }],
  }
  run(sid, ['plan', '--repo', 'acme/loja'], JSON.stringify(plan))
  const note = join(B, 'loja', 'Agentes', 'Auditor.md')
  assert.match(run(sid, ['status']), /Agentes novos \(gravados no cérebro depois da aprovação\): Auditor \(repo, checker-critical, sonnet\/high · opus\/high · opus\/xhigh\)/)
  assert.equal(existsSync(note), false, 'not before the approval')
  assert.match(fails(sid, ['agents', 'create']), /ainda não foi aprovado/)
  const step = JSON.parse(run(sid, ['status', '--json'])).steps[0]
  assert.deepEqual([step.model, step.effort], ['sonnet', 'high'], 'the simples band for complexity 2')
  const out = run(sid, ['approve'])
  assert.match(out, /Agentes gravados no cérebro: loja\/Agentes\/Auditor\.md/)
  const text = readFileSync(note, 'utf8')
  assert.match(text, /^---\ntipo: agente\nnome: Auditor\nescopo: repo\nrepo: acme\/loja\npapel: checker-critical\n/)
  assert.match(text, /\ncomplexa: opus\/xhigh\n/)
  assert.match(text, /## Papel\n\nVocê audita\./)
  assert.match(readFileSync(join(B, 'loja', 'Projetos', 'loja.md'), 'utf8'), /## Agentes\n\n- \[\[loja\/Agentes\/Auditor\|Auditor\]\]/)
  assert.ok(existsSync(join(NATIVE, 'agenx-loja-auditor.md')))
  assert.match(fails(sid, ['plan', '--repo', 'acme/loja'], JSON.stringify(plan)), /já existe no cérebro/)
  assert.match(run(sid, ['agents', '--repo', 'acme/loja']), /Auditor · acme\/loja · papel checker-critical · simples sonnet\/high/)
})

test('native files: rewritten from the notes, someone else’s left alone, the agenX’s without a note removed', () => {
  mkdirSync(NATIVE, { recursive: true })
  writeFileSync(join(NATIVE, 'agenx-velho.md'), '---\nname: agenx-velho\n---\n<!-- agenx:agente -->\n')
  writeFileSync(join(NATIVE, 'agenx-meu.md'), '---\nname: agenx-meu\n---\nmeu\n')
  const out = run('s-old', ['agents', 'sync'])
  assert.match(out, /removidos: agenx-velho/)
  assert.ok(existsSync(join(NATIVE, 'agenx-meu.md')))
  assert.ok(!existsSync(join(NATIVE, 'agenx-velho.md')))
})

test('the old reviewer note moves into Agentes/ with its links', () => {
  put('vitrine/Agente revisor.md', '---\ntipo: agente\nname: revisor-vitrine\nrepo: acme/vitrine\n---\n## Papel\nx\n')
  put('vitrine/Projetos/vitrine.md', '---\ntipo: hub\n---\n# vitrine\n\nAgente revisor de PRs: [[vitrine/Agente revisor]]\n')
  run('s-old', ['agents'])
  assert.ok(!existsSync(join(B, 'vitrine', 'Agente revisor.md')))
  const note = readFileSync(join(B, 'vitrine', 'Agentes', 'Revisor QA.md'), 'utf8')
  assert.match(note, /^---\ntipo: agente\nname: revisor-vitrine\nrepo: acme\/vitrine\nnome: Revisor QA\n/)
  assert.match(readFileSync(join(B, 'vitrine', 'Projetos', 'vitrine.md'), 'utf8'), /\[\[vitrine\/Agentes\/Revisor QA\]\]/)
})

// ------------------------------------------------------------ chat

test('the chat: agents talk by name, each inbox once, the person only from the dashboard', () => {
  const sid = 's-chat'
  presence(sid, Date.now() - 60_000)
  put('Agentes/QA.md', '---\nnome: QA\npapel: checker\ndescricao: Testa.\n---\n# QA\n')
  const plan = { goal: 'Time', playbook: 'scout-then-build', complexity: 4, steps: [{ id: 'build', title: 'Fazer', agentName: 'Dev', wave: 1 }, { id: 'qa', title: 'Testar', agentName: 'QA', wave: 2, dependsOn: ['build'] }] }
  run(sid, ['plan', '--repo', 'acme/loja'], JSON.stringify(plan))
  assert.match(run(sid, ['chat', 'send', '--as', 'dev', '--to', 'qa', 'mudei', 'o', 'contrato']), /enviado para QA/)
  run(sid, ['chat', 'send', '--as', 'agenX', 'onda 1: Dev implementa'])
  assert.match(run(sid, ['chat', 'inbox', '--as', 'QA']), /Dev → QA: mudei o contrato\n.*agenX → todos: onda 1: Dev implementa/)
  assert.equal(run(sid, ['chat', 'inbox', '--as', 'QA']).trim(), 'nada novo para você')
  assert.match(run(sid, ['chat', 'inbox', '--as', 'Dev']), /agenX → todos/)
  assert.doesNotMatch(run(sid, ['chat', 'inbox', '--as', 'agenX']), /mudei o contrato/, 'a message to QA is not the agenX’s')
  assert.match(fails(sid, ['chat', 'send', '--as', 'Você', 'oi']), /só o usuário fala como Você/)
  assert.match(fails(sid, ['chat', 'send', '--as', 'Ninguém', 'oi']), /--as precisa ser um participante/)
  assert.match(fails(sid, ['chat', 'send', '--as', 'Dev', '--to', 'Fulano', 'oi']), /não está na run: Fulano/)
  assert.match(run(sid, ['chat', 'log']), /Dev → QA: mudei o contrato/)
})

test('the dashboard: the person writes to an agent by @name, else to the agenX, who is told', async () => {
  const sid = 's-chat'
  const send = text => fetch(`${BASE}/api/runs/${sid}/chat`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify({ text }) })
  const toQa = await (await send('@QA rode a suíte de novo')).json()
  assert.deepEqual(toQa.message.to, ['QA'])
  assert.equal(toQa.message.from, 'Você')
  const toAgenx = await (await send('pode trocar o Dev por opus?')).json()
  assert.deepEqual(toAgenx.message.to, ['agenX'])
  const inboxFile = join(HOME, 'runs', sid, 'inbox.jsonl')
  assert.match(readFileSync(inboxFile, 'utf8'), /"type":"chat-note","text":"pode trocar o Dev por opus\?"/)
  assert.doesNotMatch(readFileSync(inboxFile, 'utf8'), /rode a suíte/, 'a message to an agent does not reach the session')
  const both = await (await send('@Dev e @agenX: olhem isto')).json()
  assert.deepEqual(both.message.to.sort(), ['Dev', 'agenX'])
  const snap = await (await fetch(`${BASE}/api/runs/${sid}`)).json()
  assert.deepEqual(snap.participants, ['agenX', 'Você', 'Dev', 'QA'])
  assert.equal(snap.chat.at(-1).text, '@Dev e @agenX: olhem isto')
  const foreign = await fetch(`${BASE}/api/runs/${sid}/chat`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://evil.test' }, body: '{"text":"x"}' })
  assert.equal(foreign.status, 403)
  assert.equal((await send('   ')).status, 400)
})

// ------------------------------------------------------------ the team: DMs, questions, activity

test('an agent’s tool call becomes its activity line while its step runs', () => {
  assert.equal(activityOf('Read', { file_path: 'C:\\Users\\x\\loja\\src\\routes\\index.ts' }), 'lendo routes/index.ts')
  assert.equal(activityOf('Edit', { file_path: '/home/x/app.ts' }), 'editando x/app.ts')
  assert.equal(activityOf('Bash', { command: 'npm test -- --run' }), 'rodando npm test -- --run')
  assert.equal(activityOf('Bash', { command: 'node "C:/p/bin/agenx.mjs" chat inbox --as "Dev" --session s1' }), 'lendo a caixa do chat')
  assert.equal(activityOf('Bash', { command: 'node "C:/p/bin/agenx.mjs" chat ask --as "Dev" --options "a|b" "x"' }), 'perguntando ao usuário')
  assert.equal(activityOf('WebFetch', { url: 'https://docs.example.com/a?b=1' }), 'lendo docs.example.com')
  assert.equal(activityOf('mcp__github__get_issue', {}), 'usando github · get_issue')
  const r = newRun('s', 1)
  apply(r, { type: 'plan', plan: { goal: 'x', playbook: 'direct', steps: [{ id: 'a', title: 'A' }] } }, 2)
  apply(r, { type: 'approve', revision: r.revision }, 3)
  apply(r, { type: 'agent-start', stepId: 'a', toolUseId: 't1' }, 4)
  apply(r, { type: 'agent-bind', toolUseId: 't1', agentId: 'ag1' }, 5)
  const events = r.events.length
  assert.equal(apply(r, { type: 'agent-activity', agentId: 'ag1', text: 'lendo a.ts' }, 6).ok, true)
  assert.deepEqual(r.steps[0].activity, { text: 'lendo a.ts', at: 6 })
  assert.equal(r.events.length, events, 'an activity line is no log line')
  apply(r, { type: 'agent-end', agentId: 'ag1', isOk: true }, 7)
  assert.equal(r.steps[0].activity, undefined, 'cleared when the agent ends')
  assert.equal(apply(r, { type: 'agent-activity', agentId: 'ag1', text: 'lendo b.ts' }, 8).ok, true)
  assert.equal(r.steps[0].activity, undefined, 'a step that is not running takes no line')
})

test('a DM to the agenX, or to an agent that is not working, tells the session how to answer', () => {
  const r = newRun('s', 1)
  assert.match(apply(r, { type: 'chat-note', text: 'oi', thread: 'agenX' }, 2).notify, /DM do usuário para você.*Responda normalmente: o que você escreve aqui aparece sozinho na DM/)
  assert.match(apply(r, { type: 'chat-note', text: 'e o teste?', thread: 'QA' }, 3).notify, /DM do usuário para QA, que não está trabalhando agora: "e o teste\?".*--dm "QA"/)
  const team = teamBlock({ name: 'Dev', file: 'C:/b/Dev.md', cli: 'C:/p/agenx.mjs', sessionId: 's1', team: ['Dev'] })
  assert.match(team, /chat send --as "Dev" --dm "Dev" --session s1/)
  assert.match(team, /chat ask --as "Dev" --session s1 --options/)
  assert.doesNotMatch(team.trimEnd(), /\n/)
})

test('DMs from the CLI: an agent answers in its own, the agenX in its own or for a stopped agent', () => {
  const sid = 's-chat'
  assert.match(run(sid, ['chat', 'send', '--as', 'Dev', '--dm', 'Dev', 'feito']), /enviado na DM de Dev/)
  assert.match(run(sid, ['chat', 'send', '--as', 'agenX', '--dm', 'qa', 'ele roda na onda 2']), /enviado na DM com QA/)
  assert.match(fails(sid, ['chat', 'send', '--as', 'Dev', '--dm', 'QA', 'x']), /Dev só responde na própria DM/)
  assert.match(fails(sid, ['chat', 'send', '--as', 'agenX', '--dm', 'Você', 'x']), /--dm precisa ser agenX ou um agente/)
  const qa = run(sid, ['chat', 'inbox', '--as', 'QA'])
  assert.match(qa, /\[DM com QA\] agenX → Você: ele roda na onda 2/, 'the agenX’s words in QA’s DM reach QA')
  assert.doesNotMatch(qa, /feito/, 'someone else’s DM does not')
  assert.doesNotMatch(run(sid, ['chat', 'inbox', '--as', 'agenX']), /feito/)
})

test('the dashboard: a DM to a working agent waits in its inbox; to a stopped one, the agenX is told', async () => {
  const sid = 's-chat'
  run(sid, ['approve'])
  run(sid, ['step', 'build', 'running'])
  const dm = (thread, text) => fetch(`${BASE}/api/runs/${sid}/chat`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify({ text, thread }) })
  const inboxFile = join(HOME, 'runs', sid, 'inbox.jsonl')
  const toDev = await (await dm('Dev', 'use o padrão de rotas')).json()
  assert.deepEqual([toDev.message.thread, toDev.message.to, toDev.relayed], ['Dev', ['Dev'], false])
  assert.doesNotMatch(readFileSync(inboxFile, 'utf8'), /use o padrão de rotas/, 'Dev is working: it reads the DM at its next stop')
  assert.match(run(sid, ['chat', 'inbox', '--as', 'Dev']), /\[DM com Dev\] Você → Dev: use o padrão de rotas/)
  const toQa = await (await dm('QA', 'vai cobrir o 503?')).json()
  assert.equal(toQa.relayed, true)
  assert.match(readFileSync(inboxFile, 'utf8'), /"type":"chat-note","text":"vai cobrir o 503\?","thread":"QA"/)
  const toAgenx = await (await dm('agenX', 'como está?')).json()
  assert.equal(toAgenx.message.thread, 'agenX')
  assert.match(readFileSync(inboxFile, 'utf8'), /"text":"como está\?","thread":"agenX"/)
  assert.equal((await dm('Fulano', 'oi')).status, 400)
})

test('a question with options: the agent waits for the answer, which comes once, before the deadline', async () => {
  const sid = 's-chat'
  const child = spawn(process.execPath, [join(ROOT, 'bin', 'agenx.mjs'), 'chat', 'ask', '--as', 'Dev', '--options', 'Fora do auth|Atrás do auth', '--default', 'A', '--timeout', '60', 'Onde fica o /health?', '--session', sid], { env, cwd: HOME, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  child.stdout.on('data', d => (out += d))
  const done = new Promise(res => child.on('exit', res))
  let ask
  for (let i = 0; i < 50 && !ask; i++) {
    await new Promise(r => setTimeout(r, 100))
    ask = (await (await fetch(`${BASE}/api/runs/${sid}`)).json()).chat.find(m => m.ask)
  }
  assert.ok(ask, 'the question is in the chat')
  assert.deepEqual(ask.to, ['Você'])
  assert.deepEqual(ask.ask.options.map(o => o.key), ['A', 'B'])
  const answer = key => fetch(`${BASE}/api/runs/${sid}/chat`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify({ answer: { id: ask.id, key } }) })
  assert.equal((await answer('Z')).status, 400)
  const ok = await (await answer('b')).json()
  assert.equal(ok.message.text, 'B — Atrás do auth')
  assert.deepEqual(ok.message.answer, { ref: ask.id, key: 'B' })
  assert.equal((await answer('A')).status, 400, 'answered once')
  assert.equal(await done, 0)
  assert.match(out, /RESPOSTA de Você: B — Atrás do auth/)
  assert.match(fails(sid, ['chat', 'answer', '--as', 'agenX', ask.id.slice(0, 8), 'A']), /já foi respondida/)
  assert.match(fails(sid, ['chat', 'ask', '--as', 'Dev', '--options', 'só uma', 'x']), /pelo menos 2 opções/)
  assert.match(fails(sid, ['chat', 'ask', '--as', 'Dev', '--options', 'a|b', '--default', 'C', 'x']), /a opção padrão C não existe/)
})

test('a question past its deadline takes no answer: the agent went on with the default', async () => {
  process.env.AGENX_HOME = HOME
  const chat = await import('../../bin/lib/chat.mjs')
  const sid = 's-chat'
  const { options } = chat.parseOptions('sim|não|talvez')
  const t0 = Date.now()
  const ask = chat.askChat(sid, { from: 'QA', question: 'Rodo de novo?', options, defaultKey: 'c', seconds: 30 }, t0).message
  assert.equal(ask.ask.default, 'C')
  assert.equal(ask.ask.deadline, t0 + 30_000)
  assert.match(chat.answerAsk(sid, { ref: ask.id, key: 'A', by: 'Você' }, t0 + 31_000).error, /o prazo acabou: QA seguiu com a opção C/)
  assert.equal(chat.askChat(sid, { from: 'QA', question: 'x', options, seconds: 9999 }, t0).message.ask.deadline, t0 + 540_000, 'never past 9 minutes')
  assert.match(chat.chatText([ask]), /PERGUNTA .{8} — Rodo de novo\?  A\) sim  B\) não  C\) talvez  \(padrão C/)
})

test('the role caps the agent: model and effort each at the lower of band and role', () => {
  const strong = { name: 'Revisor QA', file: '/b/Revisor QA.md', base: { model: 'opus', effort: 'high' } }
  const tier = (role, profile = 'equilibrado', mode = 'padrao') => { const d = stepDefaults(role, strong, profile, mode); return `${d.model}/${d.effort}` }
  assert.equal(tier('researcher'), 'sonnet/medium')
  assert.equal(tier('checker'), 'sonnet/high')
  assert.equal(tier('checker-critical'), 'opus/high')
  assert.equal(tier('checker-critical', 'economia'), 'sonnet/high')
  const light = { name: 'Testador', file: '/b/Testador.md', base: { model: 'haiku', effort: 'medium' } }
  const d = stepDefaults('checker', light, 'equilibrado')
  assert.equal(`${d.model}/${d.effort}`, 'haiku/medium', 'a light band stays light')
})
