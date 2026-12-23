// node --test tests/node — the dashboard server and the CLI against a home of their own.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { request } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const HOME = mkdtempSync(join(tmpdir(), 'agenx-test-'))
const PORT = 45000 + Math.floor(Math.random() * 1000)
const BASE = `http://127.0.0.1:${PORT}`
const SID = 'sess-test'
const env = { ...process.env, AGENX_HOME: HOME, AGENX_PORT: String(PORT) }

const cli = (...args) => execFileSync(process.execPath, [join(ROOT, 'bin', 'agenx.mjs'), ...args, '--session', SID], { env, cwd: HOME, encoding: 'utf8', stdio: 'pipe' })

/** Every subagent step is a team agent: the test brain has two, banded like the scout and builder roles. */
function seedTeam() {
  const dir = join(HOME, 'cerebro', 'Agentes')
  mkdirSync(dir, { recursive: true })
  const note = (name, role, tier) => ['---', 'tipo: agente', `nome: ${name}`, 'escopo: global', `papel: ${role}`, `descricao: ${name} de teste`, `simples: ${tier}`, `media: ${tier}`, `complexa: ${tier}`, '---', '', `# ${name}`, ''].join('\n')
  writeFileSync(join(dir, 'Scout.md'), note('Scout', 'scout', 'haiku/low'))
  writeFileSync(join(dir, 'Dev.md'), note('Dev', 'builder', 'sonnet/medium'))
}

let server
before(async () => {
  seedTeam()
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

const post = (body, headers = {}) =>
  fetch(`${BASE}/api/runs/${SID}/commands`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE, ...headers },
    body: JSON.stringify(body),
  })

test('the CLI writes a plan the dashboard then serves', async () => {
  const plan = JSON.stringify({
    goal: 'Teste',
    playbook: 'scout-then-build',
    steps: [
      { id: 'map', title: 'Mapear', role: 'scout', agentName: 'Scout', wave: 1 },
      { id: 'build', title: 'Fazer', role: 'builder', agentName: 'Dev', wave: 2, dependsOn: ['map'] },
    ],
  })
  const out = execFileSync(process.execPath, [join(ROOT, 'bin', 'agenx.mjs'), 'plan', '--session', SID], { env, cwd: HOME, input: plan, encoding: 'utf8' })
  assert.match(out, /aguardando aprovação/)
  const r = await (await fetch(`${BASE}/api/runs/${SID}`)).json()
  assert.equal(r.run.steps.length, 2)
  assert.equal(r.isAlive, false)
  const list = await (await fetch(`${BASE}/api/runs`)).json()
  assert.equal(list.runs[0].sessionId, SID)
})

test('a post from another origin, or without JSON, is refused', async () => {
  assert.equal((await post({ type: 'approve' }, { origin: 'http://evil.example' })).status, 403)
  assert.equal((await post({ type: 'approve' }, { 'content-type': 'text/plain' })).status, 403)
  // fetch will not send another Host; a page reached by DNS rebinding would.
  const status = await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port: PORT, path: '/api/runs', headers: { host: 'evil.example' } }, res => resolve(res.statusCode)).on('error', reject).end()
  })
  assert.equal(status, 403)
})

test('the dashboard may not mark steps or write plans', async () => {
  const r = await post({ type: 'step', stepId: 'map', status: 'done' })
  assert.equal(r.status, 400)
})

test('an edit from the dashboard lands, bumps the revision and asks again', async () => {
  cli('approve')
  const r = await post({ type: 'edit-step', stepId: 'build', patch: { model: 'opus', effort: 'high' } })
  const body = await r.json()
  assert.equal(body.ok, true)
  assert.equal(body.run.revision, 2)
  assert.equal(body.run.status, 'awaiting_approval')
  assert.equal(body.run.steps[1].model, 'opus')
  const bad = await (await post({ type: 'edit-step', stepId: 'build', patch: { effort: 'ultra' } })).json()
  assert.equal(bad.ok, false)
  assert.match(bad.error, /effort inválido/)
})

test('approval from the dashboard, then the CLI moves through the steps', async () => {
  const ok = await (await post({ type: 'approve', revision: 2 })).json()
  assert.equal(ok.run.approval.by, 'dashboard')
  assert.match(cli('step', 'map', 'running'), /map → running/)
  cli('step', 'map', 'done', '--note', 'mapeado')
  cli('step', 'build', 'done')
  assert.match(cli('finish', '--summary', 'feito'), /concluído/)
  const run = JSON.parse(readFileSync(join(HOME, 'runs', SID, 'run.json'), 'utf8'))
  assert.equal(run.status, 'done')
  assert.ok(run.events.some(e => e.by === 'dashboard'))
})

test('the stream sends the run as it stands', async () => {
  const ctrl = new AbortController()
  const r = await fetch(`${BASE}/api/runs/${SID}/stream`, { signal: ctrl.signal })
  const reader = r.body.getReader()
  const { value } = await reader.read()
  ctrl.abort()
  const text = new TextDecoder().decode(value)
  assert.match(text, /^event: run/)
  assert.match(text, /"status":"done"/)
})

test('a plan over the finished run starts with every step pending', () => {
  const plan = JSON.stringify({ goal: 'De novo', playbook: 'direct', steps: [{ id: 'map', title: 'Mapear', role: 'scout', agentName: 'Scout', wave: 1 }, { id: 'build', title: 'Fazer', role: 'builder', agentName: 'Dev', wave: 2 }] })
  execFileSync(process.execPath, [join(ROOT, 'bin', 'agenx.mjs'), 'plan', '--session', SID], { env, cwd: HOME, input: plan, encoding: 'utf8' })
  const run = JSON.parse(readFileSync(join(HOME, 'runs', SID, 'run.json'), 'utf8'))
  assert.equal(run.status, 'awaiting_approval')
  assert.deepEqual(run.steps.map(s => [s.id, s.status, s.note]), [['map', 'pending', undefined], ['build', 'pending', undefined]])
})

test('agent and agents: path in the brain, state, --init from the template, never over a file', () => {
  const agents = join(HOME, 'agents')
  // Only the test team (every repo's agents) before any repo agent exists.
  assert.doesNotMatch(cli('agents'), /meu-app/)
  assert.throws(() => cli('agent', 'sem-barra'), /agent <owner\/repo>/)
  const file = join(HOME, 'cerebro', 'meu-app', 'Agentes', 'Revisor QA.md')
  const look = cli('agent', 'acme/meu-app')
  assert.match(look, new RegExp(`AGENT_FILE: ${file.replace(/[\\.]/g, '\\$&')}`))
  assert.match(look, /AGENT_STATE: novo/)
  assert.equal(existsSync(file), false, 'without --init nothing is written')
  assert.match(cli('agent', 'acme/meu-app', '--init'), /AGENT_STATE: novo/)
  const text = readFileSync(file, 'utf8')
  assert.match(text, /acme\/meu-app/)
  assert.match(text, /revisor-meu-app/)
  assert.doesNotMatch(text, /\{\{/)
  writeFileSync(file, '---\nname: revisor-cf\nrepo: acme/meu-app\ncriado: 2026-10-01\natualizado: 2026-10-20\nultima_revisao: 2026-10-20\nprs_revisadas:\n  - 101\n  - 102\n---\n\nnotas\n')
  assert.match(cli('agent', 'acme/meu-app', '--init'), /AGENT_STATE: existente/)
  assert.match(readFileSync(file, 'utf8'), /notas/, 'an existing file is left alone')
  assert.match(text, /^---\ntipo: agente\n/)
  // An agent from before the brain is moved in when the agents are listed.
  mkdirSync(agents, { recursive: true })
  writeFileSync(join(agents, 'acme__api.md'),'---\nname: revisor-api\nrepo: acme/api\nultima_revisao:\nprs_revisadas: [7]\n---\n')
  const list = cli('agents')
  assert.match(list, /revisor-api · acme\/api · última revisão — · 1 PR/)
  assert.match(list, /revisor-cf · acme\/meu-app · última revisão 2026-10-20 · 2 PR/)
})

test('status and the dashboard name the run’s repo agent', async () => {
  const sid = 'sess-agent'
  const plan = JSON.stringify({ goal: 'Revisar', playbook: 'audit', agent: 'acme/meu-app', steps: [{ id: 'ctx', title: 'Contexto', role: 'scout', agentName: 'Scout', wave: 1 }] })
  const run = args => execFileSync(process.execPath, [join(ROOT, 'bin', 'agenx.mjs'), ...args, '--session', sid], { env, cwd: HOME, input: plan, encoding: 'utf8' })
  assert.match(run(['plan']), /Agente: revisor-cf \(acme\/meu-app\)/)
  assert.match(run(['status']), /Agente: revisor-cf \(acme\/meu-app\)/)
  assert.equal(JSON.parse(readFileSync(join(HOME, 'runs', sid, 'run.json'), 'utf8')).agent, 'acme/meu-app')
  const snap = await (await fetch(`${BASE}/api/runs/${sid}`)).json()
  assert.deepEqual(snap.agent, { name: 'revisor-cf', repo: 'acme/meu-app' })
  const bad = JSON.stringify({ goal: 'x', playbook: 'audit', agent: 'meu-app', steps: [{ id: 'a', title: 'A', role: 'scout', agentName: 'Scout' }] })
  assert.throws(() => execFileSync(process.execPath, [join(ROOT, 'bin', 'agenx.mjs'), 'plan', '--session', sid], { env, cwd: HOME, input: bad, encoding: 'utf8', stdio: 'pipe' }), /agent "meu-app" inválido/)
})

test('the page and its files are served', async () => {
  for (const path of ['/', '/app.js', '/styles.css', '/agenx.js', '/bots.js', '/dom.js', '/fonts/fonts.css', '/fonts/fredoka-latin.woff2', '/holo.js', '/quotes.js', '/brain.js', '/markdown.js', '/brain-holo.js', '/team.js']) assert.equal((await fetch(`${BASE}${path}`)).status, 200, path)
})
