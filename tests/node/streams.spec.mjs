// node --test tests/node — what the dashboard's streams push: a long chat goes whole once, then only
// its new messages, and a session's heartbeat alone pushes nothing (each push redraws the page).
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const HOME = mkdtempSync(join(tmpdir(), 'agenx-streams-'))
const PORT = 46000 + Math.floor(Math.random() * 1000)
const BASE = `http://127.0.0.1:${PORT}`
const SID = 'sess-long'
const DIR = join(HOME, 'runs', SID)
const CHAT = join(DIR, 'chat.jsonl')

const line = (n, text = `mensagem ${n}`) => `${JSON.stringify({ id: `m${n}`, at: 1000 + n, from: 'agenX', to: [], text })}\n`
const beat = (extra = {}) => writeFileSync(join(HOME, 'sessions', `${SID}.json`), JSON.stringify({ sessionId: SID, cwd: HOME, branch: 'main', startedAt: 1, at: Date.now(), ...extra }))
const wait = ms => new Promise(r => setTimeout(r, ms))

let server
before(async () => {
  mkdirSync(DIR, { recursive: true })
  mkdirSync(join(HOME, 'sessions'), { recursive: true })
  beat()
  const run = { version: 1, sessionId: SID, goal: 'Longa', playbook: 'direct', profile: 'equilibrado', status: 'running', revision: 1, approval: { revision: 1 }, steps: [], events: [], consumed: 0, acks: [], createdAt: 1, updatedAt: 2 }
  writeFileSync(join(DIR, 'run.json'), JSON.stringify(run))
  writeFileSync(CHAT, Array.from({ length: 300 }, (_, i) => line(i)).join(''))
  server = spawn(process.execPath, [join(ROOT, 'dashboard', 'server.mjs')], { env: { ...process.env, AGENX_HOME: HOME, AGENX_PORT: String(PORT) }, stdio: 'ignore' })
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return
    } catch {}
    await wait(100)
  }
  throw new Error('server did not start')
})

after(() => {
  server?.kill()
  rmSync(HOME, { recursive: true, force: true })
})

/** Opens a stream; `events` fills with each push's data. */
async function listen(path) {
  const ctrl = new AbortController()
  const res = await fetch(`${BASE}${path}`, { signal: ctrl.signal })
  const events = []
  void (async () => {
    let text = ''
    const decoder = new TextDecoder()
    try {
      for await (const chunk of res.body) {
        text += decoder.decode(chunk, { stream: true })
        for (let i; (i = text.indexOf('\n\n')) >= 0; text = text.slice(i + 2)) {
          const data = /^data: (.*)$/m.exec(text.slice(0, i))
          if (data) events.push(JSON.parse(data[1]))
        }
      }
    } catch {}
  })()
  const until = async n => {
    for (let i = 0; i < 60 && events.length < n; i++) await wait(100)
    assert.ok(events.length >= n, `expected ${n} pushes, got ${events.length}`)
  }
  return { events, until, close: () => ctrl.abort() }
}

test('the chat goes whole once, then only what is new, and whole again when it is another chat', async () => {
  const s = await listen(`/api/runs/${SID}/stream`)
  await s.until(1)
  assert.equal(s.events[0].chat.length, 300)

  appendFileSync(CHAT, line(300, 'a nova'))
  await s.until(2)
  assert.equal(s.events[1].chat, undefined)
  assert.deepEqual(s.events[1].chatNew.map(m => m.text), ['a nova'])

  writeFileSync(CHAT, line(900, 'outra run'))
  await s.until(3)
  assert.deepEqual(s.events[2].chat.map(m => m.text), ['outra run'])
  s.close()
})

test("an open session's heartbeat pushes nothing; a real change does", async () => {
  beat()
  const s = await listen('/api/sessions/stream')
  await s.until(1)
  for (let i = 0; i < 8; i++) {
    beat()
    await wait(500)
  }
  assert.equal(s.events.length, 1, 'only the first push')
  beat({ branch: 'outra' })
  await s.until(2)
  assert.equal(s.events[1].find(c => c.sessionId === SID).branch, 'outra')
  s.close()
})
