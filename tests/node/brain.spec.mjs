// node --test tests/node — the brain: the vault's rules, search, links, the CLI and the dashboard's API.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const HOME = mkdtempSync(join(tmpdir(), 'agenx-brain-'))
process.env.AGENX_HOME = HOME
const brain = await import('../../bin/lib/brain.mjs')
const B = join(HOME, 'cerebro')
const PORT = 46000 + Math.floor(Math.random() * 1000)
const BASE = `http://127.0.0.1:${PORT}`
const env = { ...process.env, AGENX_HOME: HOME, AGENX_PORT: String(PORT) }
const cli = (...args) => execFileSync(process.execPath, [join(ROOT, 'bin', 'agenx.mjs'), ...args], { env, cwd: HOME, encoding: 'utf8', stdio: 'pipe' })

const put = (rel, text) => {
  const file = join(B, ...rel.split('/'))
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}

let server
before(async () => {
  brain.ensureBrain()
  brain.ensureRepo('acme/api-pagamentos')
  brain.ensureRepo('acme/portal-web')
  put('api-pagamentos/Bug/Bug o webhook duplica cobrança.md', '---\ntipo: bug\nstatus: resolvido\ntags: [modulo/webhooks]\n---\n# Bug o webhook duplica cobrança\n\nHub: [[api-pagamentos]]\n\n## Causa raiz\nO gateway repete o envio do webhook.\n\n## Correção\nIdempotência pela chave.\n')
  put('api-pagamentos/Conceitos/Fila.md', '# Fila\n\nA fila da api-pagamentos.\n')
  put('portal-web/Conceitos/Fila.md', '# Fila\n\nA fila do portal: webhook de outro sistema.\n')
  put('Conceitos/HMAC.md', '---\ntipo: conceito\n---\n# HMAC\n\nAssinatura do webhook com chave compartilhada.\n')
  put('api-pagamentos/Decisões/Decisão a fila usa a chave.md', '# Decisão a fila usa a chave\n\nVer [[Fila]], [[HMAC]] e [[Bug o webhook duplica cobrança#Causa raiz]].\n')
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

test('the vault starts with its rules, index and templates, and a repo gets its folder and hub, once', () => {
  for (const f of ['Regras do cérebro.md', 'Cérebro.md', 'Templates/Template Bug.md', 'Templates/Template Hub.md', '.obsidian/templates.json']) assert.ok(existsSync(join(B, f)), f)
  for (const d of ['Projetos', 'Bug', 'Conceitos', 'Decisões']) assert.ok(existsSync(join(B, 'api-pagamentos', d)), d)
  const hub = readFileSync(join(B, 'api-pagamentos/Projetos/api-pagamentos.md'), 'utf8')
  assert.match(hub, /^---\ntipo: hub\n/)
  assert.match(hub, /repo: acme\/api-pagamentos/)
  assert.match(hub, /Índice: \[\[Cérebro\]\]/)
  assert.doesNotMatch(hub, /\{\{/)
  const again = brain.ensureRepo('acme/api-pagamentos')
  assert.equal(again.hub, 'api-pagamentos/Projetos/api-pagamentos.md')
  const index = readFileSync(join(B, 'Cérebro.md'), 'utf8')
  assert.equal(index.split('[[api-pagamentos]]').length - 1, 1)
  assert.match(index, /\[\[portal-web\]\]/)
  assert.equal(brain.repoHub('api-pagamentos'), 'api-pagamentos/Projetos/api-pagamentos.md')
})

test('a path stays inside the vault: no climbing out, no hidden folders, notes only', () => {
  for (const bad of ['../x.md', 'a/../../x.md', 'C:/Windows/x.md', String.raw`C:\x.md`, '.obsidian/app.md', '.trash/x.md', 'a/.b/x.md', 'x.txt', '', 'a|b.md']) assert.ok(brain.inBrain(bad).error, bad)
  assert.equal(brain.inBrain('api-pagamentos/Bug/x.md').rel, 'api-pagamentos/Bug/x.md')
  assert.equal(brain.inBrain('a\\b.md').rel, 'a/b.md')
  assert.ok(brain.inBrain('api-pagamentos', { isNote: false }).abs)
})

test('search is short and pointed: every word beats one word, the repo first, two lines per note', () => {
  const hits = brain.search('webhook gateway', { scope: 'acme/api-pagamentos' })
  assert.equal(hits[0].path, 'api-pagamentos/Bug/Bug o webhook duplica cobrança.md')
  assert.ok(hits.every(h => h.lines.length <= 2))
  assert.ok(hits.every(h => !h.path.startsWith('portal-web/')), 'another repo stays out of a repo search')
  assert.ok(brain.search('webhook', { scope: 'all' }).some(h => h.path.startsWith('portal-web/')))
  assert.ok(brain.search('assinatura', { scope: 'acme/api-pagamentos' }).some(h => h.path === 'Conceitos/HMAC.md'), 'the root comes along')
  assert.deepEqual(brain.search('x', {}), [], 'one-letter words are not searched')
  assert.ok(!brain.search('Template', {}).some(h => h.path.startsWith('Templates/')))
})

test('a link goes to the note of the same repo first, then the root', () => {
  const from = 'api-pagamentos/Decisões/Decisão a fila usa a chave.md'
  assert.equal(brain.resolveLink('Fila', from), 'api-pagamentos/Conceitos/Fila.md')
  assert.equal(brain.resolveLink('Fila', 'portal-web/Projetos/portal-web.md'), 'portal-web/Conceitos/Fila.md')
  assert.equal(brain.resolveLink('HMAC', from), 'Conceitos/HMAC.md')
  assert.equal(brain.resolveLink('portal-web/Conceitos/Fila', from), 'portal-web/Conceitos/Fila.md')
  assert.equal(brain.resolveLink('não existe', from), null)
  put('api-pagamentos/Regras do cérebro.md', '# Regras do cérebro\n\nAs do repositório.\n')
  assert.equal(brain.resolveLink('Regras do cérebro', from), 'api-pagamentos/Regras do cérebro.md', 'a bare name never jumps to the root when the repo has it')
  assert.equal(brain.resolveLink('Regras do cérebro', 'Cérebro.md'), 'Regras do cérebro.md')
  assert.equal(brain.findNote('Regras do cérebro', from), 'api-pagamentos/Regras do cérebro.md')
  assert.equal(brain.findNote('Regras do cérebro.md'), 'Regras do cérebro.md')
  const note = brain.readNote(from)
  assert.deepEqual(note.links.map(l => l.path), ['api-pagamentos/Conceitos/Fila.md', 'Conceitos/HMAC.md', 'api-pagamentos/Bug/Bug o webhook duplica cobrança.md'])
  assert.equal(note.links[2].section, 'Causa raiz')
  assert.ok(brain.readNote('Conceitos/HMAC.md').backlinks.includes(from))
})

test('a section is read on its own', () => {
  const text = readFileSync(join(B, 'api-pagamentos/Bug/Bug o webhook duplica cobrança.md'), 'utf8')
  assert.equal(brain.section(text, 'Causa raiz'), '## Causa raiz\nO gateway repete o envio do webhook.')
  assert.equal(brain.section(text, 'causa RAIZ'), '## Causa raiz\nO gateway repete o envio do webhook.')
  assert.equal(brain.section(text, 'Nada'), null)
})

test('a note comes from its template; a rename carries the links; the trash keeps what was deleted', () => {
  const r = brain.createNote('api-pagamentos/Bug/Bug a fila trava.md', 'Bug')
  assert.equal(r.ok, true)
  const text = readFileSync(join(B, r.path), 'utf8')
  assert.match(text, /^---\ntipo: bug\nstatus: investigando\n/)
  assert.match(text, /# Bug a fila trava/)
  assert.match(text, /Hub: \[\[api-pagamentos\]\]/)
  assert.match(text, /repo: acme\/api-pagamentos/)
  assert.ok(brain.createNote('api-pagamentos/Bug/Bug a fila trava.md').error, 'never over an existing note')
  assert.ok(brain.createNote('api-pagamentos/Bug/Bug a#b.md').error)

  const moved = brain.renamePath('Conceitos/HMAC.md', 'Conceitos/HMAC SHA-256.md')
  assert.equal(moved.ok, true)
  assert.equal(moved.relinked, 1)
  assert.match(readFileSync(join(B, 'api-pagamentos/Decisões/Decisão a fila usa a chave.md'), 'utf8'), /\[\[HMAC SHA-256\]\]/)

  const gone = brain.trashPath('api-pagamentos/Bug/Bug a fila trava.md')
  assert.equal(gone.ok, true)
  assert.ok(existsSync(join(B, '.trash', 'api-pagamentos', 'Bug', 'Bug a fila trava.md')))
  assert.ok(!existsSync(join(B, 'api-pagamentos/Bug/Bug a fila trava.md')))
  assert.ok(!brain.allNotes().some(p => p.startsWith('.trash')))
})

test('saving over a note that changed since it was opened is a conflict, not an overwrite', () => {
  const path = 'api-pagamentos/Conceitos/Fila.md'
  const opened = brain.readNote(path)
  put(path, '# Fila\n\nO agenX escreveu aqui.\n')
  const stale = brain.writeNote(path, '# Fila\n\nminha versão\n', opened.mtime - 5000)
  assert.equal(stale.conflict, true)
  assert.match(readFileSync(join(B, path), 'utf8'), /O agenX escreveu aqui/)
  const fresh = brain.writeNote(path, '# Fila\n\nminha versão\n', statSync(join(B, path)).mtimeMs)
  assert.equal(fresh.ok, true)
})

test('the dashboard reads the vault and writes only through its own page', async () => {
  const tree = await (await fetch(`${BASE}/api/brain/tree`)).json()
  assert.ok(tree.tree.some(n => n.kind === 'folder' && n.name === 'api-pagamentos'))
  assert.ok(!JSON.stringify(tree.tree).includes('.obsidian'))
  assert.equal(tree.hubs['api-pagamentos'], 'api-pagamentos/Projetos/api-pagamentos.md')
  assert.ok(tree.templates.some(t => t.name === 'Decisão'))

  const note = await (await fetch(`${BASE}/api/brain/note?path=${encodeURIComponent('Cérebro.md')}`)).json()
  assert.match(note.text, /# Cérebro/)
  assert.equal((await fetch(`${BASE}/api/brain/note?path=${encodeURIComponent('../config.json')}`)).status, 400)
  assert.equal((await fetch(`${BASE}/api/brain/note?path=nada.md`)).status, 404)
  const hits = await (await fetch(`${BASE}/api/brain/search?q=gateway`)).json()
  assert.ok(hits.hits.length >= 1)
  const g = await (await fetch(`${BASE}/api/brain/graph?scope=api-pagamentos`)).json()
  assert.ok(g.nodes.length > 2 && g.edges.length > 0)
  assert.ok(!g.nodes.some(n => n.id.startsWith('portal-web/')))

  const send = (path, body, headers = {}) => fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE, ...headers }, body: JSON.stringify(body) })
  assert.equal((await send('/api/brain/note', { path: 'x.md', text: 'x' }, { origin: 'http://evil.example' })).status, 403)
  assert.equal((await send('/api/brain/note', { path: '../escape.md', text: 'x' })).status, 400)
  assert.ok(!existsSync(join(HOME, 'escape.md')))
  const made = await (await send('/api/brain/create', { kind: 'note', path: 'Insights/Insight teste.md', template: 'Insight' })).json()
  assert.equal(made.ok, true)
  const saved = await send('/api/brain/note', { path: made.path, text: '# Insight teste\n\nnovo\n', mtime: made.mtime })
  assert.equal(saved.status, 200)
  assert.equal((await send('/api/brain/note', { path: made.path, text: 'velho', mtime: made.mtime - 9999 })).status, 409)
  assert.equal((await send('/api/brain/create', { kind: 'folder', path: 'novo-repo' })).status, 200)
  assert.equal((await send('/api/brain/rename', { from: made.path, to: 'Insights/Insight renomeado.md' })).status, 200)
  assert.equal((await send('/api/brain/trash', { path: 'Insights/Insight renomeado.md' })).status, 200)
  assert.ok(existsSync(join(B, '.trash', 'Insights', 'Insight renomeado.md')))
})

test('the CLI finds the repo, searches, reads a section and moves the old agents into the brain', () => {
  const where = cli('brain', 'where', '--repo', 'acme/api-pagamentos')
  assert.match(where, /REPO: acme\/api-pagamentos/)
  assert.match(where, /HUB: .*api-pagamentos[\\/]Projetos[\\/]api-pagamentos\.md/)
  const found = cli('brain', 'search', 'webhook', 'repete', '--repo', 'acme/api-pagamentos')
  assert.match(found, /^api-pagamentos\/Bug\/Bug o webhook duplica cobrança\.md {2}\[bug · resolvido\]/m)
  const read = cli('brain', 'read', 'Bug o webhook duplica cobrança', '--section', 'Correção', '--repo', 'acme/api-pagamentos')
  assert.match(read, /## Correção\nIdempotência pela chave\./)
  assert.doesNotMatch(read, /Causa raiz/)

  mkdirSync(join(HOME, 'agents'), { recursive: true })
  writeFileSync(join(HOME, 'agents', 'acme__loja.md'), '---\nname: revisor-loja\nrepo: acme/loja\nprs_revisadas: [7]\n---\n## Papel\nx\n')
  const agents = cli('agents')
  assert.match(agents, /revisor-loja · acme\/loja .* 1 PR\(s\)/)
  const note = readFileSync(join(B, 'loja', 'Agentes', 'Revisor QA.md'), 'utf8')
  assert.match(note, /^---\ntipo: agente\nname: revisor-loja/)
  assert.ok(existsSync(join(HOME, 'agents', 'acme__loja.md.migrado')))
  assert.match(note, /\npapel: checker-critical\n/, 'the reviewer gets the agent fields')
  assert.match(note, /\nmedia: opus\/high\n/)
  assert.match(readFileSync(join(B, 'loja/Projetos/loja.md'), 'utf8'), /\[\[loja\/Agentes\/Revisor QA\]\]/)
  assert.match(cli('agent', 'acme/loja'), /AGENT_FILE: .*cerebro[\\/]loja[\\/]Agentes[\\/]Revisor QA\.md/)
})
