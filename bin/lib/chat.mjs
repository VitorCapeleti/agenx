// The run's chat: the agenX, the person and the run's agents talk by name in runs/<session>/chat.jsonl.
// Append-only, one message per line; each participant keeps where it stopped reading in chat-read/.
// A message's `thread` says where it was said: missing or `canal` is the run's channel; an agent's
// name (or `agenX`) is the person's direct conversation (DM) with it.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

import { CHAT_PERSON, CHAT_AGENX, agentSlugOf, chatLine, chatReaches, inboxLines, nextOfStep } from '../../core/run-core.ts'
import { paths, readJson } from './store.mjs'

const MAX_TEXT = 4000
export const CANAL = 'canal'
const MAX_OPTIONS = 6
/** How long a question waits for the person, in seconds: 5 min unless asked, never over 9 (the Bash tool's limit is 10). */
export const ASK_DEFAULT_S = 300
export const ASK_MAX_S = 540
const KEYS = 'ABCDEF'

export const chatFile = sessionId => join(paths(sessionId).dir, 'chat.jsonl')
const cursorFile = (sessionId, name) => join(paths(sessionId).dir, 'chat-read', `${agentSlugOf(name)}.json`)

/** The run's brain agents, in plan order. */
export const agentsOf = run => [...new Set((run?.steps ?? []).map(s => s.agent?.name).filter(Boolean))]

/** The run's participants: the agenX, the person, and every brain agent its steps run as. */
export function participants(run) {
  return [CHAT_AGENX, CHAT_PERSON, ...(run?.search ? ['Scout'] : []), ...agentsOf(run).filter(n => !(run?.search && n === 'Scout'))]
}

/** A name as the run knows it (`dev` → `Dev`), or null. */
export function canonical(run, name) {
  const want = String(name ?? '').trim().replace(/^@/, '').toLowerCase()
  return participants(run).find(p => p.toLowerCase() === want) ?? null
}

/** Whether an agent has a step running now: a DM to it waits in its inbox; else the agenX answers. */
export const isWorking = (run, name) => (name === 'Scout' && run?.search?.status === 'running' && Boolean(run.search.agentId)) || (run?.steps ?? []).some(s => s.agent?.name === name && s.status === 'running')

export const threadOf = m => (typeof m.thread === 'string' && m.thread ? m.thread : CANAL)

export function readChat(sessionId) {
  const file = chatFile(sessionId)
  if (!existsSync(file)) return []
  const out = []
  for (const line of inboxLines(readFileSync(file, 'utf8'))) {
    try {
      const m = JSON.parse(line)
      if (m && typeof m.text === 'string' && typeof m.from === 'string') out.push({ ...m, to: Array.isArray(m.to) ? m.to : [] })
    } catch {}
  }
  return out
}

/** Cleans a message's text: no control characters but line breaks, at most 4,000 characters. */
export function cleanText(text) {
  return String(text ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, MAX_TEXT)
}

/** Appends a message. `to` empty: everyone in its thread. Returns it. */
export function postChat(sessionId, { from, to = [], text, thread, ask, answer, handoff, recap }, now = Date.now()) {
  const body = cleanText(text)
  if (!body) return { error: 'mensagem vazia' }
  const msg = { id: randomUUID(), at: now, from, to: [...new Set(to)], text: body }
  if (thread && thread !== CANAL) msg.thread = thread
  if (ask) msg.ask = ask
  if (answer) msg.answer = answer
  if (handoff) msg.handoff = handoff
  if (recap) msg.recap = recap
  mkdirSync(paths(sessionId).dir, { recursive: true })
  appendFileSync(chatFile(sessionId), `${JSON.stringify(msg)}\n`)
  return { ok: true, message: msg }
}

/**
 * The terminal mirrored into the DMs (written by the mod alone): the messages, the agenX's actions and
 * whether it is mid-turn. The chat rules never see these messages: they only show.
 */
export function readMirror(sessionId) {
  let text = ''
  try {
    text = readFileSync(join(paths(sessionId).dir, 'mirror.jsonl'), 'utf8')
  } catch {
    return { messages: [], acts: [], isBusy: false }
  }
  const messages = []
  const acts = []
  let isBusy = false
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let e
    try {
      e = JSON.parse(line)
    } catch {
      continue
    }
    if (typeof e?.at !== 'number') continue
    if (typeof e.act === 'string') acts.push({ text: e.act, at: e.at })
    else if (typeof e.busy === 'boolean') isBusy = e.busy
    else if (e.mirror && typeof e.text === 'string' && typeof e.from === 'string') messages.push(e)
  }
  return { messages, acts, isBusy }
}

export const mirrorFile = sessionId => join(paths(sessionId).dir, 'mirror.jsonl')

/** Whether a message reaches `name` (the rule lives in the core, which the mod shares). */
export const reaches = chatReaches

/** The messages for `name` it has not read yet; marks them read. */
export function inbox(sessionId, name) {
  const all = readChat(sessionId)
  const file = cursorFile(sessionId, name)
  const seen = Math.max(0, Number(readJson(file, {}).seen) || 0)
  const fresh = all.slice(seen).filter(m => reaches(m, name))
  mkdirSync(join(paths(sessionId).dir, 'chat-read'), { recursive: true })
  writeFileSync(file, JSON.stringify({ seen: all.length, at: Date.now() }))
  return fresh
}

/**
 * Who a message from the person in the channel goes to: the participants it mentions (`@Dev`,
 * `@Revisor QA`, longest names first), else the agenX.
 */
export function mentions(run, text) {
  const names = participants(run)
    .filter(n => n !== CHAT_PERSON)
    .sort((a, b) => b.length - a.length)
  const found = []
  let rest = ` ${text}`
  for (const n of names) {
    const re = new RegExp(`(^|[\\s(,;])@${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[\\s.,;:!?)])`, 'giu')
    if (re.test(rest)) {
      found.push(n)
      rest = rest.replace(re, '$1')
    }
  }
  return found.length ? found : [CHAT_AGENX]
}

/**
 * When a brain agent's step is done and the agent did not say so in the channel, the agenX says it for
 * it, from the step's note, and calls whoever comes next. Once per step. Returns the message, or null.
 */
export function handoffIfSilent(sessionId, run, step, now = Date.now()) {
  if (!step?.agent || step.status !== 'done') return null
  const name = step.agent.name
  const all = readChat(sessionId)
  const since = step.startedAt ?? 0
  if (all.some(m => m.handoff === step.id || (m.from === name && threadOf(m) === CANAL && m.at >= since))) return null
  const next = nextOfStep(run, step)
  const call = next.length ? ` ${next.map(n => `@${n}`).join(' ')}, ${next.length === 1 ? 'é a sua vez' : 'é a vez de vocês'}.` : ''
  const note = step.note ? `: ${step.note.trim()}${/[.!?…]$/.test(step.note.trim()) ? '' : '.'}` : '.'
  const r = postChat(sessionId, { from: CHAT_AGENX, to: next, text: `${name} terminou "${step.title}"${note}${call}`, handoff: step.id }, now)
  return r.ok ? r.message : null
}

/**
 * The agent's word in its own DM when it finishes. When it wrote nothing there during the step, the
 * agenX tells the person what it did from the step's note, once.
 */
export function recapIfSilent(sessionId, step, now = Date.now()) {
  const note = String(step?.note ?? '').trim()
  if (!step?.agent || step.status !== 'done' || !note) return null
  const name = step.agent.name
  const since = step.startedAt ?? 0
  if (readChat(sessionId).some(m => m.recap === step.id || (m.from === name && threadOf(m) === name && m.at >= since))) return null
  const text = `${name} terminou "${step.title}" e não passou aqui pra contar, então conto eu: ${note}${/[.!?…]$/.test(note) ? '' : '.'}`
  const r = postChat(sessionId, { from: CHAT_AGENX, to: [CHAT_PERSON], text, thread: name, recap: step.id }, now)
  return r.ok ? r.message : null
}

// ---------------------------------------------------------------- questions with options

/** `"Fora do auth|Atrás do auth"` → `[{ key: 'A', text: 'Fora do auth' }, …]`; an error for fewer than 2 or more than 6. */
export function parseOptions(text) {
  const items = String(text ?? '')
    .split('|')
    .map(s => cleanText(s).replace(/\n+/g, ' ').slice(0, 200))
    .filter(Boolean)
  if (items.length < 2) return { error: 'a pergunta precisa de pelo menos 2 opções, separadas por |' }
  if (items.length > MAX_OPTIONS) return { error: `no máximo ${MAX_OPTIONS} opções` }
  return { options: items.map((t, i) => ({ key: KEYS[i], text: t })) }
}

/** Posts a question in the channel, to the person; it waits `seconds` (10 to 540) for an answer. */
export function askChat(sessionId, { from, question, options, defaultKey = 'A', seconds = ASK_DEFAULT_S }, now = Date.now()) {
  const def = String(defaultKey ?? 'A').trim().toUpperCase()
  if (!options.some(o => o.key === def)) return { error: `a opção padrão ${def} não existe (opções: ${options.map(o => o.key).join(', ')})` }
  const s = Math.round(Number(seconds))
  const wait = Number.isFinite(s) && s > 0 ? Math.min(ASK_MAX_S, Math.max(10, s)) : ASK_DEFAULT_S
  return postChat(sessionId, { from, to: [CHAT_PERSON], text: question, ask: { options, default: def, deadline: now + wait * 1000 } }, now)
}

/** The answer a question got, if any: the first one counts. */
export const answerOf = (messages, askId) => messages.find(m => m.answer?.ref === askId) ?? null

/** A question by its id or the id's first characters (8 or more), with its answer. */
export function findAsk(messages, ref) {
  const want = String(ref ?? '').trim().toLowerCase()
  if (want.length < 8) return null
  const ask = messages.find(m => m.ask && m.id.toLowerCase().startsWith(want))
  return ask ? { ask, answer: answerOf(messages, ask.id) } : null
}

/** Answers a question still open: who answers (the person, or the agenX for them) and the option's key. */
export function answerAsk(sessionId, { ref, key, by }, now = Date.now()) {
  const found = findAsk(readChat(sessionId), ref)
  if (!found) return { error: 'pergunta não encontrada' }
  const { ask, answer } = found
  if (answer) return { error: `essa pergunta já foi respondida (${answer.answer.key}, por ${answer.from})` }
  if (now > ask.ask.deadline) return { error: `o prazo acabou: ${ask.from} seguiu com a opção ${ask.ask.default}` }
  const k = String(key ?? '').trim().toUpperCase()
  const option = ask.ask.options.find(o => o.key === k)
  if (!option) return { error: `opção inválida: ${key} (opções: ${ask.ask.options.map(o => o.key).join(', ')})` }
  return postChat(sessionId, { from: by, to: [ask.from], text: `${option.key} — ${option.text}`, thread: threadOf(ask), answer: { ref: ask.id, key: option.key } }, now)
}

// ---------------------------------------------------------------- text for the CLI

/** Messages as the CLI prints them for an agent or the agenX. */
export function chatText(messages) {
  return messages.map(chatLine).join('\n')
}
