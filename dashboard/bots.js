// One mascot per agent, built from its name: body, face screen, eyes, mouth, something on top, something on
// the sides and a colour all come from a hash of the name, so the same name always gives the same bot.
// Returns inline SVG (gradients carry a unique id) with classes the page animates: float, blink, wobble,
// propeller, wave on hover.

export const COLORS = [
  { name: 'menta', hex: '#3ed6a5' },
  { name: 'céu', hex: '#4fb3ff' },
  { name: 'coral', hex: '#ff7a6b' },
  { name: 'âmbar', hex: '#ffb547' },
  { name: 'rosa', hex: '#ff6fb5' },
  { name: 'turquesa', hex: '#2ec4c4' },
  { name: 'lima', hex: '#a6d94a' },
  { name: 'pervinca', hex: '#7f8cff' },
  { name: 'tangerina', hex: '#ff9248' },
  { name: 'areia', hex: '#e2c08d' },
]
const BODIES = ['round', 'box', 'capsule', 'tv', 'dome', 'egg']
const SCREENS = ['visor', 'oval', 'none']
const EYES = ['dots', 'ovals', 'pixel', 'bar', 'cyclops', 'tall']
const MOUTHS = ['smile', 'grill', 'none', 'o', 'wave']
const TOPS = ['bulb', 'twin', 'propeller', 'dish', 'spring', 'leds', 'ears', 'none']
const SIDES = ['headphones', 'bolts', 'arms', 'fins', 'none']

function hash(s) {
  let h = 2166136261
  for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619)
  // Final mix, so names that differ only a little still land far apart.
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}
const pick = (list, name, salt) => list[hash(`${name}:${salt}`) % list.length]

function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16)
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  const to = k > 0 ? 255 : 0
  return `#${ch.map(v => Math.round(v + (to - v) * Math.abs(k)).toString(16).padStart(2, '0')).join('')}`
}

/** The parts a name gives, for the page to describe the bot. */
export function partsOf(name, colorIndex) {
  return {
    body: pick(BODIES, name, 'body'),
    screen: pick(SCREENS, name, 'screen'),
    eyes: pick(EYES, name, 'eyes'),
    mouth: pick(MOUTHS, name, 'mouth'),
    top: pick(TOPS, name, 'top'),
    side: pick(SIDES, name, 'side'),
    color: COLORS[colorIndex ?? hash(`${name}:color`) % COLORS.length],
  }
}

/** Colour indexes for a team, so no two agents of one session share a colour. */
export function teamColors(names) {
  const taken = new Set()
  const out = {}
  for (const n of names) {
    let i = hash(`${n}:color`) % COLORS.length
    for (let k = 0; k < COLORS.length && taken.has(i); k++) i = (i + 1) % COLORS.length
    taken.add(i)
    out[n] = i
  }
  return out
}

let serial = 0

export function botSvg(name, colorIndex) {
  const p = partsOf(name, colorIndex)
  const id = `b${(serial++).toString(36)}`
  const c = p.color.hex
  const light = shade(c, 0.55)
  const dark = shade(c, -0.45)
  const deep = shade(c, -0.7)
  const delay = -((hash(`${name}:delay`) % 3000) / 1000).toFixed(2)

  // Body geometry: [svg for the body, face centre y, face half-width, body top y, body half-width at the sides].
  const B = {
    round: [`<circle cx="50" cy="60" r="27"/>`, 60, 18, 33, 27],
    box: [`<rect x="24" y="35" width="52" height="49" rx="15"/>`, 58, 19, 35, 26],
    capsule: [`<rect x="30" y="28" width="40" height="58" rx="20"/>`, 50, 15, 28, 20],
    tv: [`<rect x="20" y="36" width="60" height="44" rx="13"/><rect x="30" y="80" width="9" height="7" rx="3"/><rect x="61" y="80" width="9" height="7" rx="3"/>`, 57, 22, 36, 30],
    dome: [`<path d="M22 84V63a28 28 0 0 1 56 0v21q0 4-4 4H26q-4 0-4-4z"/>`, 64, 19, 35, 28],
    egg: [`<ellipse cx="50" cy="60" rx="24" ry="29"/>`, 58, 16, 31, 24],
  }[p.body]
  const [shape, fy, fw, top, half] = B

  const onScreen = p.screen !== 'none'
  const eyeFill = onScreen ? '#fff3dd' : '#1d1430'
  const glow = onScreen ? `filter="url(#${id}-glow)"` : ''
  const ex = Math.min(9, fw * 0.5)
  let eyes = ''
  const shine = (x, y) => (onScreen ? '' : `<circle cx="${x - 1.3}" cy="${y - 1.6}" r="1.3" fill="#fff"/>`)
  switch (p.eyes) {
    case 'dots':
      eyes = [-1, 1].map(s => `<circle cx="${50 + s * ex}" cy="${fy - 1}" r="4.4" fill="${eyeFill}"/>${shine(50 + s * ex, fy - 1)}`).join('')
      break
    case 'ovals':
      eyes = [-1, 1].map(s => `<ellipse cx="${50 + s * ex}" cy="${fy - 1}" rx="3.6" ry="5.6" fill="${eyeFill}"/>${shine(50 + s * ex, fy - 2)}`).join('')
      break
    case 'pixel':
      eyes = [-1, 1].map(s => `<rect x="${50 + s * ex - 3.6}" y="${fy - 4.6}" width="7.2" height="7.2" rx="1.6" fill="${eyeFill}"/>`).join('')
      break
    case 'bar':
      eyes = `<rect x="${50 - ex - 5}" y="${fy - 3.2}" width="${2 * ex + 10}" height="6.4" rx="3.2" fill="${onScreen ? light : '#1d1430'}" opacity="${onScreen ? 0.45 : 1}"/>` +
        [-1, 1].map(s => `<circle cx="${50 + s * ex}" cy="${fy}" r="2.9" fill="${onScreen ? '#fff3dd' : light}"/>`).join('')
      break
    case 'cyclops':
      eyes = `<circle cx="50" cy="${fy - 1}" r="7.5" fill="${eyeFill}"/><circle cx="50" cy="${fy - 1}" r="3.6" fill="${onScreen ? c : '#fff'}"/><circle cx="48" cy="${fy - 3.4}" r="1.5" fill="#fff"/>`
      break
    case 'tall':
      eyes = [-1, 1].map(s => `<rect x="${50 + s * ex - 2.4}" y="${fy - 7}" width="4.8" height="11" rx="2.4" fill="${eyeFill}"/>`).join('')
      break
  }
  const my = fy + 8.5
  const ink = onScreen ? '#fff3dd' : deep
  const mouth = {
    smile: `<path d="M44 ${my}q6 5 12 0" fill="none" stroke="${ink}" stroke-width="2.2" stroke-linecap="round"/>`,
    grill: [-4, 0, 4].map(d => `<line x1="${50 + d}" y1="${my - 1.5}" x2="${50 + d}" y2="${my + 2}" stroke="${ink}" stroke-width="1.8" stroke-linecap="round"/>`).join(''),
    none: '',
    o: `<ellipse cx="50" cy="${my + 0.5}" rx="2.4" ry="2" fill="${ink}"/>`,
    wave: `<path d="M43 ${my}q2.3 2.6 4.6 0t4.6 0 4.6 0" fill="none" stroke="${ink}" stroke-width="1.9" stroke-linecap="round"/>`,
  }[p.mouth]

  const screen = {
    visor: `<rect x="${50 - fw}" y="${fy - 10}" width="${2 * fw}" height="${p.mouth === 'none' ? 18 : 23}" rx="9" fill="url(#${id}-screen)"/>`,
    oval: `<ellipse cx="50" cy="${fy + 2}" rx="${fw}" ry="${p.mouth === 'none' ? 10 : 13}" fill="url(#${id}-screen)"/>`,
    none: '',
  }[p.screen]

  const tops = {
    bulb: `<g class="wob"><line x1="50" y1="${top + 1}" x2="50" y2="${top - 11}" stroke="${dark}" stroke-width="2.4" stroke-linecap="round"/><circle cx="50" cy="${top - 13}" r="4.2" fill="${light}" filter="url(#${id}-glow)"/></g>`,
    twin: [-1, 1].map(s => `<g class="wob" style="animation-delay:${s * 0.3}s"><line x1="${50 + s * 7}" y1="${top + 2}" x2="${50 + s * 12}" y2="${top - 9}" stroke="${dark}" stroke-width="2.2" stroke-linecap="round"/><circle cx="${50 + s * 12}" cy="${top - 10.5}" r="3" fill="${light}"/></g>`).join(''),
    propeller: `<line x1="50" y1="${top + 1}" x2="50" y2="${top - 6}" stroke="${dark}" stroke-width="2.4"/><g class="prop" style="transform-origin:50px ${top - 7}px"><ellipse cx="50" cy="${top - 7}" rx="13" ry="2.6" fill="${light}"/></g><circle cx="50" cy="${top - 7}" r="2.4" fill="${dark}"/>`,
    dish: `<g class="wob"><line x1="50" y1="${top + 1}" x2="54" y2="${top - 7}" stroke="${dark}" stroke-width="2.2"/><path d="M47 ${top - 14}a9 9 0 0 0 15 6z" fill="${light}" stroke="${dark}" stroke-width="1.4"/><circle cx="55" cy="${top - 11}" r="1.6" fill="${dark}"/></g>`,
    spring: `<g class="wob"><path d="M50 ${top + 1}l-3-2.5 6-2.5-6-2.5 6-2.5-3-2.5" fill="none" stroke="${dark}" stroke-width="1.9" stroke-linejoin="round"/><circle cx="50" cy="${top - 13.5}" r="3.6" fill="${light}"/></g>`,
    leds: [-1, 0, 1].map(s => `<circle class="led" style="animation-delay:${s * 0.25 + 0.25}s" cx="${50 + s * 8}" cy="${top + 4.5}" r="2.2" fill="#fff3dd"/>`).join(''),
    ears: [-1, 1].map(s => `<path d="M${50 + s * 8} ${top + 4}L${50 + s * 16} ${top - 8}L${50 + s * 20} ${top + 7}z" fill="${c}" stroke="${dark}" stroke-width="1.4" stroke-linejoin="round"/>`).join(''),
    none: '',
  }[p.top]

  const sides = {
    headphones: `<path d="M${50 - half - 2} ${fy}a${half + 2} ${half + 4} 0 0 1 ${2 * half + 4} 0" fill="none" stroke="${deep}" stroke-width="3" stroke-linecap="round"/>` +
      [-1, 1].map(s => `<rect x="${50 + s * (half + 2) - 4.5}" y="${fy - 7}" width="9" height="15" rx="4.5" fill="${dark}"/>`).join(''),
    bolts: [-1, 1].map(s => `<circle cx="${50 + s * (half + 1)}" cy="${fy}" r="4.6" fill="${dark}"/><circle cx="${50 + s * (half + 1)}" cy="${fy}" r="1.8" fill="${light}"/>`).join(''),
    arms: `<rect x="${50 - half - 7}" y="${fy + 6}" width="9" height="15" rx="4.5" fill="${dark}" transform="rotate(18 ${50 - half - 2.5} ${fy + 7})"/>` +
      `<g class="arm" style="transform-origin:${50 + half + 2}px ${fy + 7}px"><rect x="${50 + half - 2}" y="${fy + 6}" width="9" height="15" rx="4.5" fill="${dark}" transform="rotate(-18 ${50 + half + 2.5} ${fy + 7})"/></g>`,
    fins: [-1, 1].map(s => `<path d="M${50 + s * (half - 2)} ${fy - 6}q${s * 13} 4 ${s * 9} 16q${-s * 4} 1 ${-s * 9} -4z" fill="${dark}"/>`).join(''),
    none: '',
  }[p.side]

  const front = p.side === 'headphones' ? '' : sides
  const back = p.side === 'headphones' ? sides : ''

  return `<svg class="bot" viewBox="0 0 100 100" role="img" aria-label="${name.replace(/[<&"]/g, '')}" style="--d:${delay}s">
<defs>
<radialGradient id="${id}-body" cx="36%" cy="30%" r="75%"><stop offset="0" stop-color="${light}"/><stop offset=".5" stop-color="${c}"/><stop offset="1" stop-color="${dark}"/></radialGradient>
<linearGradient id="${id}-screen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#180f2c"/><stop offset="1" stop-color="#2b1a52"/></linearGradient>
<filter id="${id}-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1.4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
</defs>
<ellipse class="shadow" cx="50" cy="92" rx="22" ry="3.6" fill="currentColor" opacity=".18"/>
<g class="float">
${back}${tops}
<g fill="url(#${id}-body)" stroke="${dark}" stroke-width="1.2">${shape}</g>
<ellipse cx="${50 - half * 0.45}" cy="${top + 8}" rx="${half * 0.3}" ry="3.2" fill="#fff" opacity=".38" transform="rotate(-20 ${50 - half * 0.45} ${top + 8})"/>
${front}${screen}
<g class="eyes" ${glow}>${eyes}</g>${mouth}
</g>
</svg>`
}
