import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

const HOME = 'C:/Users/tester'
const SID = 'sess-1'
const RUN = `${HOME}/.claude/agenx/runs/${SID}/run.json`

const PANE = {
  plugin: 'agenx',
  component: 'Pane',
  requestId: 'agenx',
  props: {
    title: '🤖 agenX',
    isFocused: false,
    bodyColumns: 44,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const step = (id: string, wave: number, extra = {}) => ({
  id,
  title: `Etapa ${id}`,
  role: 'builder',
  mode: 'agent',
  agentType: 'general-purpose',
  model: 'sonnet',
  effort: 'medium',
  wave,
  dependsOn: [],
  status: 'pending',
  ...extra,
})

function run(extra = {}) {
  return {
    version: 1,
    sessionId: SID,
    goal: 'Adicionar endpoint /health',
    playbook: 'scout-then-build',
    profile: 'equilibrado',
    rationale: '',
    complexity: 4,
    status: 'approved',
    revision: 2,
    approval: { by: 'chat', at: 1, revision: 2 },
    steps: [step('map', 1, { role: 'scout', agentType: 'Explore', model: 'haiku', effort: 'low' }), step('build', 2, { model: 'opus', effort: 'high' })],
    events: [],
    consumed: 0,
    acks: {},
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  }
}

/** The world beneath the mod: a file system in memory, the session, the pane. */
function world(on: On, seed: Record<string, string>, opts: { unreadable?: string } = {}) {
  // The engine hands the mod's paths over in the platform's spelling.
  const key = (p: string) => p.replace(/\\/g, '/')
  const files: Record<string, string> = {}
  for (const [k, v] of Object.entries(seed)) files[key(k)] = v
  const clock = mock.clock(on, { now: 1_000 })
  mock.env(on, { USERPROFILE: HOME })
  on('session.id', () => ({ value: SID }))
  on('env.set', () => ({ value: {} }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('fs.exists', (_, e) => ({ value: key(e.path) in files }))
  on('fs.read', (_, e) => (key(e.path) === opts.unreadable ? { deny: 'EACCES' } : { value: files[key(e.path)] ?? '' }))
  on('fs.write', (_, e) => {
    files[key(e.path)] = e.text
    return { value: undefined }
  })
  const told: string[] = []
  on('prompt.submit', (_, e) => {
    told.push(e.text)
    return { text: e.text }
  })
  const agents: { model?: string; effort?: string; subagent_type?: string }[] = []
  const prompts: string[] = []
  on('tool.call', (_, e) => {
    if (e.tool === 'Agent') {
      agents.push({ model: e.model, effort: e.effort, subagent_type: e.subagent_type })
      prompts.push(e.prompt)
    }
    return { result: {} }
  })
  return { agents, prompts, files, clock, told }
}

const denial = (r: { deny?: string; text?: string }) => String(r.deny ?? r.text ?? '')

const activate = ($: Engine) => $.tool.call({ tool: 'Bash', command: 'node "C:/x/agenx/bin/agenx.mjs" --session sess-1 session' })

test('before /agenx, an Agent call tagged for a step passes untouched', async ($, on) => {
  const { agents } = world(on, { [RUN]: JSON.stringify(run()) })
  await $.tool.call({ tool: 'Agent', description: 'agenx:build Fazer', prompt: 'x', model: 'haiku', effort: 'low' })
  expect(agents).toEqual([{ model: 'haiku', effort: 'low', subagent_type: undefined }])
})

test('once active, a tagged Agent runs on the plan’s model, effort and agent', async ($, on) => {
  const { agents, files } = world(on, { [RUN]: JSON.stringify(run({ steps: [step('build', 1, { model: 'opus', effort: 'high' })] })) })
  await activate($)
  await $.tool.call({ tool: 'Agent', description: 'agenx:build Fazer', prompt: 'x', model: 'haiku', effort: 'low', subagent_type: 'Explore' })
  expect(agents).toEqual([{ model: 'opus', effort: 'high', subagent_type: 'general-purpose' }])
  const saved = JSON.parse(files[RUN]!)
  expect(saved.steps[0].status).toBe('running')
  expect(saved.status).toBe('running')
})

test('a plan not yet approved denies the tagged Agent', async ($, on) => {
  const { agents } = world(on, { [RUN]: JSON.stringify(run({ status: 'awaiting_approval', revision: 3 })) })
  await activate($)
  const r = await $.tool.call({ tool: 'Agent', description: 'agenx:map Mapear', prompt: 'x' })
  expect(agents).toEqual([])
  expect(denial(r)).toMatch(/não foi aprovado/)
})

test('a step waiting on another is denied until it is done', async ($, on) => {
  const { agents } = world(on, { [RUN]: JSON.stringify(run({ steps: [step('map', 1), step('build', 2, { dependsOn: ['map'] })] })) })
  await activate($)
  const r = await $.tool.call({ tool: 'Agent', description: 'agenx:build Fazer', prompt: 'x' })
  expect(agents).toEqual([])
  expect(denial(r)).toMatch(/espera map/)
})

test('an Agent without the tag passes untouched while active', async ($, on) => {
  const { agents } = world(on, { [RUN]: JSON.stringify(run({ status: 'awaiting_approval', revision: 3 })) })
  await activate($)
  await $.tool.call({ tool: 'Agent', description: 'explorar o repo', prompt: 'x', model: 'haiku' })
  expect(agents).toEqual([{ model: 'haiku', effort: undefined, subagent_type: undefined }])
})

test('the pane draws agenX, the trail and the flow', async ($, on) => {
  world(on, { [RUN]: JSON.stringify(run({ status: 'awaiting_approval', revision: 3 })) })
  await activate($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /Aprova o fluxo/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /aguardando aprovação/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /▀/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /⚑/ })).toBeTruthy()
    await ui.unmount()
  }
})

test('an approval sent from the dashboard is applied and told to the session', async ($, on) => {
  const inbox = `${HOME}/.claude/agenx/runs/${SID}/inbox.jsonl`
  const line = JSON.stringify({ id: 'c1', by: 'dashboard', type: 'approve', revision: 3 })
  const { files, clock, told } = world(on, { [RUN]: JSON.stringify(run({ status: 'awaiting_approval', revision: 3 })), [inbox]: `${line}\n` })
  on('fs.stat', () => ({ value: { kind: 'file', size: line.length + 1, mtimeMs: 5, isLink: false } }))
  await activate($)
  await clock.advance(1100)
  const saved = JSON.parse(files[RUN]!)
  expect(saved.status).toBe('approved')
  expect(saved.approval.by).toBe('dashboard')
  expect(saved.acks.c1.ok).toBe(true)
  expect(told.join(' ')).toMatch(/APROVOU o plano no dashboard/)
})

test('an approval in the chat needs a word from the person after the plan was made', async ($, on) => {
  const inbox = `${HOME}/.claude/agenx/runs/${SID}/inbox.jsonl`
  const line = (id: string) => `${JSON.stringify({ id, by: 'chat', type: 'approve', revision: 3 })}\n`
  const { files, clock } = world(on, { [RUN]: JSON.stringify(run({ status: 'awaiting_approval', revision: 3, approval: null, revisedAt: 900 })), [inbox]: line('c1') })
  on('fs.stat', (_, e) => ({ value: { kind: 'file', size: (files[e.path.replace(/\\/g, '/')] ?? '').length, mtimeMs: (files[e.path.replace(/\\/g, '/')] ?? '').length, isLink: false } }))
  await activate($)
  await clock.advance(1100)
  let saved = JSON.parse(files[RUN]!)
  expect(saved.acks.c1.ok).toBe(false)
  expect(saved.acks.c1.error).toMatch(/ninguém aprovou a rev 3/)
  expect(saved.status).toBe('awaiting_approval')

  await $.prompt.submit({ text: 'aprovar', wait: false, origin: { kind: 'composer' } })
  files[inbox] += line('c2')
  await clock.advance(1100)
  saved = JSON.parse(files[RUN]!)
  expect(saved.acks.c2.ok).toBe(true)
  expect(saved.status).toBe('approved')
  expect(saved.approval.by).toBe('chat')
})

test('a note the agenX writes in its brain during a flow goes into the journey’s log', async ($, on) => {
  const { files } = world(on, { [RUN]: JSON.stringify(run()) })
  await activate($)
  await $.tool.call({ tool: 'Write', file_path: 'C:\\Users\\tester\\.claude\\agenx\\cerebro\\app\\Bug\\Bug o login cai.md', content: '# Bug' })
  await $.tool.call({ tool: 'Edit', file_path: `${HOME}/.claude/agenx/cerebro/Conceitos/Cache.md`, old_string: 'a', new_string: 'b' })
  await $.tool.call({ tool: 'Write', file_path: 'C:/proj/app/README.md', content: 'x' })
  const texts = JSON.parse(files[RUN]!).events.map((e: { text: string }) => e.text)
  expect(texts).toContain('cérebro: escreveu app/Bug/Bug o login cai.md')
  expect(texts).toContain('cérebro: escreveu Conceitos/Cache.md')
  expect(texts.some((t: string) => t.includes('README'))).toBe(false)
})

const AGENT_FILE = `${HOME}/.claude/agenx/cerebro/meu-app/Agentes/Revisor QA.md`

const BLOCK = `<agente-do-repo repo="acme/meu-app" arquivo="${AGENT_FILE}">Antes de tudo, leia este arquivo inteiro: ele traz o seu papel e o contexto do repo, e vale como instrução desta etapa. Se ele não existir, diga isso no relatório e siga com o prompt abaixo.</agente-do-repo>`
const withAgent = (steps = [step('build', 1)]) => JSON.stringify(run({ agent: 'acme/meu-app', steps }))

test('a run with a repo agent puts the block that points at the agent file before the step’s prompt', async ($, on) => {
  const { prompts, files } = world(on, { [RUN]: withAgent(), [AGENT_FILE]: '---\nname: revisor-meu-app\n---\nOlhe o módulo fiscal.\n' })
  await activate($)
  await $.tool.call({ tool: 'Agent', description: 'agenx:build Revisar', prompt: 'Revise a PR 42.' })
  expect(prompts).toEqual([`${BLOCK}\n\nRevise a PR 42.`])
  const saved = JSON.parse(files[RUN]!)
  expect(saved.events.some((e: { text: string }) => e.text === 'build → agente do repo acme/meu-app')).toBe(true)
})

test('the block never carries the file, so edits from another session and CRLF leave the call as it is', async ($, on) => {
  const { prompts, files } = world(on, { [RUN]: withAgent([step('a', 1), step('b', 1)]), [AGENT_FILE]: '---\nname: x\n---\n' })
  await activate($)
  await $.tool.call({ tool: 'Agent', description: 'agenx:a A', prompt: `${BLOCK}\n\nFaça A.`, model: 'sonnet', effort: 'medium', subagent_type: 'general-purpose' })
  files[AGENT_FILE] = '---\r\nname: x\r\natualizado: 2026-11-09\r\n---\r\noutro contexto\r\n'
  await $.tool.call({ tool: 'Agent', description: 'agenx:b B', prompt: `${BLOCK}\n\nFaça B.`, model: 'sonnet', effort: 'medium', subagent_type: 'general-purpose' })
  expect(prompts).toEqual([`${BLOCK}\n\nFaça A.`, `${BLOCK}\n\nFaça B.`])
})

test('a call that already starts with the block is not changed, whatever blank space follows it', async ($, on) => {
  const { prompts } = world(on, { [RUN]: withAgent(), [AGENT_FILE]: 'x' })
  await activate($)
  await $.tool.call({ tool: 'Agent', description: 'agenx:build Revisar', prompt: `${BLOCK}\nRevise.` })
  expect(prompts).toEqual([`${BLOCK}\nRevise.`])
})

test('a resent call keeps one block: an old or repeated block is replaced', async ($, on) => {
  const { prompts } = world(on, { [RUN]: withAgent(), [AGENT_FILE]: 'x' })
  await activate($)
  const old = '<agente-do-repo repo="acme/meu-app" arquivo="C:/x.md">\r\n---\r\nconteúdo antigo\r\n</agente-do-repo>\r\n\r\n'
  await $.tool.call({ tool: 'Agent', description: 'agenx:build Revisar', prompt: `${old}${BLOCK}\n\n${BLOCK}\n\nRevise.` })
  expect(prompts).toEqual([`${BLOCK}\n\nRevise.`])
})

test('a repo with no agent file yet still gets the block, and the event says so', async ($, on) => {
  const { prompts, files } = world(on, { [RUN]: withAgent() })
  await activate($)
  await $.tool.call({ tool: 'Agent', description: 'agenx:build Contexto', prompt: 'Monte o contexto.' })
  expect(prompts).toEqual([`${BLOCK}\n\nMonte o contexto.`])
  expect(JSON.parse(files[RUN]!).events.some((e: { text: string }) => /ainda sem arquivo/.test(e.text))).toBe(true)
})

test('a step marked running by hand, with no agent yet, can still be launched', async ($, on) => {
  const { agents } = world(on, { [RUN]: JSON.stringify(run({ steps: [step('build', 1, { status: 'running' })] })) })
  await activate($)
  const r = await $.tool.call({ tool: 'Agent', description: 'agenx:build Fazer', prompt: 'x' })
  expect(denial(r)).toBe('')
  expect(agents).toHaveLength(1)
})

test('a step whose agent is already out is not launched twice', async ($, on) => {
  const { agents } = world(on, { [RUN]: JSON.stringify(run({ steps: [step('build', 1, { status: 'running', toolUseId: 't1' })] })) })
  await activate($)
  const r = await $.tool.call({ tool: 'Agent', description: 'agenx:build Fazer', prompt: 'x' })
  expect(agents).toEqual([])
  expect(denial(r)).toMatch(/já está running/)
})

test('every action of a step agent becomes a line of its thoughts, the same one twice in a row once', async ($, on) => {
  const { files, clock } = world(on, { [RUN]: JSON.stringify(run({ status: 'running', steps: [step('build', 1, { status: 'running', toolUseId: 't1', agentId: 'ag-1' })] })) })
  await activate($)
  const settle = () => clock.advance(0)
  const built = () => JSON.parse(files[RUN]!).steps[0]
  await $.tool.call({ tool: 'Read', file_path: 'C:/r/loja/src/routes/index.ts', agentId: 'ag-1' })
  await settle()
  expect(built().activity?.text).toBe('lendo routes/index.ts')
  await $.tool.call({ tool: 'Grep', pattern: 'health', agentId: 'ag-1' })
  await $.tool.call({ tool: 'Grep', pattern: 'health', agentId: 'ag-1' })
  await settle()
  expect(built().activity?.text).toBe('buscando "health"')
  await $.tool.call({ tool: 'Read', file_path: 'C:/r/x.ts' })
  await $.tool.call({ tool: 'Read', file_path: 'C:/r/y.ts', agentId: 'someone-else' })
  await settle()
  expect(built().log.map((l: { text: string }) => l.text)).toEqual(['lendo routes/index.ts', 'buscando "health"'])
})

const CHAT = `${HOME}/.claude/agenx/runs/${SID}/chat.jsonl`
const CURSOR = `${HOME}/.claude/agenx/runs/${SID}/chat-read/dev.json`
const DEV = { name: 'Dev', file: 'C:/b/Dev.md', base: { model: 'sonnet', effort: 'medium' } }
const msg = (id: string, from: string, to: string[], text: string, thread?: string) => JSON.stringify({ id, at: 5, from, to, text, ...(thread ? { thread } : {}) })

test('what the chat has for a working agent rides along after its next action, once', async ($, on) => {
  const { files, clock } = world(on, {
    [RUN]: JSON.stringify(run({ status: 'running', steps: [step('build', 1, { status: 'running', toolUseId: 't1', agentId: 'ag-1', agent: DEV })] })),
    [CHAT]: [msg('m1', 'Você', ['Dev'], 'use o middleware novo', 'Dev'), msg('m2', 'QA', ['agenX'], 'não é para o Dev'), msg('m3', 'agenX', [], 'onda 1 aberta')].join('\n') + '\n',
  })
  await activate($)
  const r = await $.tool.call({ tool: 'Read', file_path: 'C:/r/a.ts', agentId: 'ag-1' })
  await clock.advance(0)
  const ctx = (r as { context?: string[] }).context ?? []
  expect(ctx.length).toBe(1)
  expect(ctx[0]).toMatch(/Mensagens novas para Dev/)
  expect(ctx[0]).toMatch(/\[DM com Dev\] Você → Dev: use o middleware novo/)
  expect(ctx[0]).toMatch(/agenX → todos: onda 1 aberta/)
  expect(ctx[0]).not.toMatch(/não é para o Dev/)
  expect(JSON.parse(files[CURSOR]!).seen).toBe(3)
  const again = await $.tool.call({ tool: 'Read', file_path: 'C:/r/b.ts', agentId: 'ag-1' })
  expect((again as { context?: string[] }).context ?? []).toEqual([])
  // The session's own calls and an agent without a brain agent get nothing.
  const own = await $.tool.call({ tool: 'Read', file_path: 'C:/r/c.ts' })
  expect((own as { context?: string[] }).context ?? []).toEqual([])
})

const MIRROR = `${HOME}/.claude/agenx/runs/${SID}/mirror.jsonl`

test('the terminal shows in the agenX’s DM: its actions as thoughts, what the person types as theirs, the mod’s notes left out', async ($, on) => {
  const { files, clock } = world(on, { [RUN]: JSON.stringify(run({ status: 'running', steps: [step('build', 1, { status: 'running', toolUseId: 't1', agentId: 'ag-1' })] })) })
  await activate($)
  await $.tool.call({ tool: 'Read', file_path: 'C:/r/loja/src/app.ts' })
  await $.tool.call({ tool: 'Read', file_path: 'C:/r/loja/src/app.ts' })
  await $.tool.call({ tool: 'Read', file_path: 'C:/r/x.ts', agentId: 'ag-1' })
  await $.prompt.submit({ text: 'segue com o merge', wait: false, origin: { kind: 'composer' } })
  await $.prompt.submit({ text: '[agenx] O usuário APROVOU o plano', wait: false, origin: { kind: 'composer' } })
  await clock.advance(0)
  const lines = files[MIRROR]!.trim().split('\n').map(l => JSON.parse(l))
  // activate() itself ran the CLI: that is an action of the agenX too. The same read twice in a row is one line; the agent's is its own.
  expect(lines.filter(l => l.act).map(l => l.act).slice(-1)).toEqual(['lendo src/app.ts'])
  expect(lines.filter(l => l.act === 'lendo src/app.ts').length).toBe(1)
  expect(lines.some(l => l.act === 'lendo x.ts')).toBe(false)
  const said = lines.filter(l => l.mirror)
  expect(said.map(l => [l.from, l.thread, l.to.join(), l.text])).toEqual([['Você', 'agenX', 'agenX', 'segue com o merge']])
})

test('a run without a repo agent leaves the prompt alone', async ($, on) => {
  const { prompts } = world(on, { [RUN]: JSON.stringify(run({ steps: [step('build', 1)] })), [AGENT_FILE]: 'x' })
  await activate($)
  await $.tool.call({ tool: 'Agent', description: 'agenx:build Fazer', prompt: 'Faça.' })
  expect(prompts).toEqual(['Faça.'])
})

const SEARCHING = (extra = {}) => run({ status: 'awaiting_approval', revision: 0, approval: null, steps: [], search: { status: 'running', model: 'sonnet', effort: 'low', startedAt: 1, log: [], ...extra } })

test('the search goes out before any plan, on the dashboard’s model, and its actions feed the Scout', async ($, on) => {
  const { agents, files, clock } = world(on, { [RUN]: JSON.stringify(SEARCHING()) })
  await activate($)
  const r = await $.tool.call({ tool: 'Agent', description: 'agenx:busca Mapear o repositório', prompt: 'mapeie', model: 'haiku', effort: 'low', subagent_type: 'Explore', tool_use_id: 'tu-s' })
  expect(denial(r)).toBe('')
  expect(agents).toEqual([{ model: 'sonnet', effort: 'low', subagent_type: 'Explore' }])
  await clock.advance(0)
  const saved = () => JSON.parse(files[RUN]!).search
  expect(saved().toolUseId).toBe('tu-s')
  const again = await $.tool.call({ tool: 'Agent', description: 'agenx:busca De novo', prompt: 'x' })
  expect(denial(again)).toMatch(/já foi lançado/)
})

test('a model change on the dashboard stops the scout at its next action', async ($, on) => {
  const inbox = `${HOME}/.claude/agenx/runs/${SID}/inbox.jsonl`
  const { files, clock, told } = world(on, { [RUN]: JSON.stringify(SEARCHING({ model: 'haiku', agentId: 'ag-s', toolUseId: 'tu-s' })) })
  let size = 0
  on('fs.stat', () => ({ value: { kind: 'file', size, mtimeMs: size, isLink: false } }))
  await activate($)
  await $.tool.call({ tool: 'Read', file_path: 'C:/r/loja/src/a.ts', agentId: 'ag-s' })
  await clock.advance(0)
  expect(JSON.parse(files[RUN]!).search.log.map((l: { text: string }) => l.text)).toEqual(['lendo src/a.ts'])
  const line = JSON.stringify({ id: 'c1', by: 'dashboard', type: 'search-model', model: 'sonnet' })
  files[inbox] = `${line}
`
  size = line.length + 1
  await clock.advance(1100)
  expect(told.join(' ')).toMatch(/trocou o modelo da busca para sonnet/)
  const r = await $.tool.call({ tool: 'Read', file_path: 'C:/r/loja/src/b.ts', agentId: 'ag-s' })
  expect(denial(r)).toMatch(/trocou o modelo da busca para sonnet/)
  const relaunch = await $.tool.call({ tool: 'Agent', description: 'agenx:busca Mapear', prompt: 'x' })
  expect(denial(relaunch)).toMatch(/search start/)
})
