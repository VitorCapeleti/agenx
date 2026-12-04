// A gem's name and hologram colour for each repository with an open
// session: the repo's AI, an agenX in that gem's colour. The name holds while the repo has a session open; when its last
// session closes the name goes back to the pool, and next time the repo gets
// another one (never the one it just had). Written only by the dashboard
// server, in names.json; the mod reads it to show the name in its pane.
import { join } from 'node:path'

import { HOME, readJson, writeJsonAtomic } from './store.mjs'

export const GEMS = [
  { name: 'Ametista', color: '#b98cff' },
  { name: 'Ônix', color: '#a6a2b1' },
  { name: 'Opala', color: '#7fe3d6' },
  { name: 'Safira', color: '#4f8bff' },
  { name: 'Topázio', color: '#ffb547' },
  { name: 'Jade', color: '#3ed6a5' },
  { name: 'Rubi', color: '#ff5d7a' },
  { name: 'Citrino', color: '#f2d04b' },
  { name: 'Turmalina', color: '#ff7fc8' },
  { name: 'Quartzo', color: '#e8dccb' },
]

/** An open session outside any repository: no AI name, this colour. */
export const NO_REPO_COLOR = '#a6a2b1'

const ROMAN = ['', ' II', ' III', ' IV', ' V', ' VI', ' VII', ' VIII', ' IX', ' X']

export const NAMES_FILE = join(HOME, 'names.json')

/** The repository a session runs in, as the mod registered it; null outside one. */
export function repoOf(info) {
  const r = info?.repo
  return r && typeof r.key === 'string' && r.key ? { key: r.key, name: String(r.name || r.key), root: r.root ?? null } : null
}

function pick(list, random) {
  return list[Math.floor(random() * list.length)]
}

/**
 * Gives every repo with an open session its AI, frees the names of repos
 * with none, and returns the assignments. `random` is injectable for tests.
 */
export function assign(openRepoKeys, { file = NAMES_FILE, random = Math.random } = {}) {
  const held = readJson(file, { repos: {}, last: {} })
  const repos = { ...(held.repos ?? {}) }
  const last = { ...(held.last ?? {}) }
  let isChanged = false
  const open = new Set(openRepoKeys)
  for (const key of Object.keys(repos)) {
    if (open.has(key)) continue
    last[key] = repos[key].name
    delete repos[key]
    isChanged = true
  }
  for (const key of open) {
    if (repos[key]) continue
    const taken = new Set(Object.values(repos).map(a => a.name))
    const free = GEMS.filter(ai => !taken.has(ai.name) && ai.name !== last[key])
    let chosen
    if (free.length) chosen = { ...pick(free, random) }
    else {
      // Every name is out: the same gem again, with a numeral (Ametista II).
      const base = pick(GEMS.filter(ai => ai.name !== last[key]), random)
      const suffix = ROMAN.slice(1).find(s => !taken.has(base.name + s)) ?? ` ${taken.size}`
      chosen = { name: base.name + suffix, color: base.color }
    }
    repos[key] = { ...chosen, since: Date.now() }
    isChanged = true
  }
  if (isChanged) writeJsonAtomic(file, { repos, last })
  return repos
}

/**
 * Adds `repo` and `ai` to each session card: open sessions in a repo carry
 * its AI (with a number when the repo has several open), the rest none.
 */
export function nameSessions(cards, readInfo, options) {
  const withRepo = cards.map(c => ({ card: c, repo: repoOf(readInfo(c.sessionId)) }))
  const openKeys = [...new Set(withRepo.filter(x => x.card.isAlive && x.repo).map(x => x.repo.key))]
  const repos = assign(openKeys, options)
  const byRepo = new Map()
  for (const x of withRepo) {
    if (!x.card.isAlive || !x.repo) continue
    const list = byRepo.get(x.repo.key) ?? []
    list.push(x.card)
    byRepo.set(x.repo.key, list)
  }
  for (const list of byRepo.values()) list.sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0))
  return withRepo.map(({ card, repo }) => {
    const a = repo && card.isAlive ? repos[repo.key] : null
    const siblings = repo ? byRepo.get(repo.key) ?? [] : []
    const index = siblings.indexOf(card) + 1
    return {
      ...card,
      repo,
      ai: a ? { name: a.name, color: a.color, index, count: siblings.length, label: siblings.length > 1 ? `${a.name} · ${index}` : a.name } : null,
      color: a ? a.color : NO_REPO_COLOR,
    }
  })
}
