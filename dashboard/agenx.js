// agenX: the hologram mascot. A glassy sphere of light lines with a face screen and two eyes that follow
// the pointer, blink, and change with the state; a tilted orbit ring with a bead goes around it.
// Click it and it squishes, smiles and throws sparks. One rAF loop draws every instance.

const TAU = Math.PI * 2
const POINTS = (() => {
  const out = []
  const n = 70
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2
    const r = Math.sqrt(1 - y * y)
    const a = i * 2.399963
    out.push({ x: Math.cos(a) * r, y, z: Math.sin(a) * r, len: 0.05 + ((i * 37) % 11) / 110 })
  }
  return out
})()

export const STATES = {
  idle: 'Parado',
  work: 'Trabalhando',
  wait: 'Esperando você',
  done: 'Concluído',
  fail: 'Algo falhou',
  sleep: 'Sessão encerrada',
}

/** Default body colours; a repo's hologram passes its own gem colour. */
const PURPLE = '#9b6bff'

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
function mix(hex, other, k) {
  const a = hexToRgb(hex)
  const b = hexToRgb(other)
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * k)).join(',')})`
}
function rgba(hex, a) {
  const [r, g, b] = hexToRgb(hex)
  return `rgba(${r},${g},${b},${a})`
}

const pointer = { x: -1e4, y: -1e4, at: 0 }
addEventListener('pointermove', e => {
  pointer.x = e.clientX
  pointer.y = e.clientY
  pointer.at = performance.now()
})

const all = new Set()
/** Which mascots are on screen: the others are not drawn. */
const screen = new IntersectionObserver(entries => {
  for (const e of entries) {
    const me = mounted.get(e.target)
    if (me) me.isOnScreen = e.isIntersecting
  }
})
const reduced = matchMedia('(prefers-reduced-motion: reduce)')

/** Mounts a mascot on `canvas`. Options: state, color (hex), eyes (false for a plain hologram). */
export function agenx(canvas, { state = 'idle', color = PURPLE, eyes = true, still = false } = {}) {
  const me = {
    canvas,
    state,
    color,
    eyes,
    still,
    isOnScreen: true,
    nextBlink: performance.now() + 1500 + Math.random() * 3000,
    pokeAt: -1e4,
    sparks: [],
    look: { x: 0, y: 0 },
    setState(s) {
      me.state = s
    },
    poke() {
      me.pokeAt = performance.now()
      for (let i = 0; i < 9; i++) {
        const a = -Math.PI / 2 + (i - 4) * 0.33 + (Math.random() - 0.5) * 0.2
        me.sparks.push({ a, v: 0.9 + Math.random() * 0.7, born: me.pokeAt, hue: i % 3 })
      }
    },
  }
  canvas.addEventListener('click', () => me.poke())
  all.add(me)
  mounted.set(canvas, me)
  screen.observe(canvas)
  return me
}

const mounted = new WeakMap()

/** The mascot on `canvas`, mounted on first call; later calls only update its state and colour (safe in a render loop). */
export function agenxOn(canvas, { state = 'idle', color = PURPLE, eyes = true } = {}) {
  if (!canvas) return null
  const me = mounted.get(canvas)
  if (!me) return agenx(canvas, { state, color, eyes })
  me.state = state
  me.color = color
  me.eyes = eyes
  if (!all.has(me)) {
    all.add(me)
    me.seenAt = undefined
    me.isOnScreen = true
    screen.observe(canvas)
  }
  return me
}

/** A new canvas carrying a mascot (for faces built in JS). */
export function agenxCanvas(className = '', opts = {}) {
  const c = document.createElement('canvas')
  if (className) c.className = className
  c.setAttribute('aria-hidden', 'true')
  const me = agenx(c, opts)
  // A redraw keeps the canvas on the page and passes it this one's state (see patch in dom.js).
  c.__adopt = old => {
    forget(me)
    agenxOn(old, opts)
  }
  return c
}

function forget(me) {
  all.delete(me)
  screen.unobserve(me.canvas)
}

function draw(me, t) {
  const { canvas } = me
  if (!me.isOnScreen || !canvas.isConnected || canvas.offsetParent === null) return
  const size = canvas.clientWidth
  const ratio = Math.min(2, devicePixelRatio || 1)
  const px = Math.round(size * ratio)
  if (canvas.width !== px) {
    canvas.width = px
    canvas.height = px
  }
  const ctx = canvas.getContext('2d')
  const isDark = document.documentElement.dataset.resolved !== 'light'
  const motion = reduced.matches || me.still ? 0 : 1
  const st = me.state
  const color = st === 'fail' ? '#e0567a' : me.color
  const dim = st === 'sleep' ? 0.55 : 1
  ctx.clearRect(0, 0, px, px)

  const R = px * 0.3
  const cx = px / 2
  const since = t - me.pokeAt
  const poke = since < 700 ? Math.sin((since / 700) * Math.PI * 3) * Math.exp(-since / 260) : 0
  const bobSpeed = st === 'work' ? 420 : st === 'sleep' ? 1600 : 900
  const bob = motion * Math.sin(t / bobSpeed) * R * (st === 'sleep' ? 0.03 : 0.07)
  const shake = st === 'fail' && motion ? Math.sin(t / 45) * R * 0.03 * (Math.sin(t / 900) > 0.6 ? 1 : 0) : 0
  const cy = px * 0.46 + bob
  const sx = 1 + poke * 0.1
  const sy = 1 - poke * 0.12

  // Eyes follow the pointer (or scan the work, or sleep).
  const rect = canvas.getBoundingClientRect()
  let tx = 0
  let ty = 0
  if (st === 'work') {
    tx = Math.sin(t / 520) * 0.7
    ty = 0.45
  } else if (st !== 'sleep' && t - pointer.at < 6000) {
    const dx = pointer.x - (rect.left + rect.width / 2)
    const dy = pointer.y - (rect.top + rect.height / 2)
    const d = Math.max(140, Math.hypot(dx, dy))
    tx = dx / d
    ty = dy / d
  } else if (st !== 'sleep') {
    tx = Math.sin(t / 2300) * 0.35
  }
  me.look.x += (tx - me.look.x) * 0.12
  me.look.y += (ty - me.look.y) * 0.12
  const lx = me.look.x
  const ly = me.look.y

  // Ground shadow.
  ctx.fillStyle = isDark ? 'rgba(0,0,0,0.45)' : 'rgba(40,20,80,0.16)'
  ctx.beginPath()
  ctx.ellipse(cx, px * 0.86, R * (0.78 - bob / R), R * 0.13, 0, 0, TAU)
  ctx.fill()

  // Glow (dark theme only: on beige it would muddy).
  if (isDark) {
    const glow = ctx.createRadialGradient(cx, cy, R * 0.4, cx, cy, R * 1.7)
    glow.addColorStop(0, rgba(color, 0.32 * dim))
    glow.addColorStop(1, rgba(color, 0))
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, px, px)
  }

  const spin = (t / (st === 'work' ? 1400 : 4200)) * motion
  const tilt = -0.32
  const ringA = R * 1.42
  const ringB = R * 0.34
  const ring = (from, to, alpha) => {
    ctx.save()
    ctx.translate(cx, cy + R * 0.08)
    ctx.rotate(tilt)
    ctx.strokeStyle = rgba(color, alpha * dim)
    ctx.lineWidth = Math.max(1.5, px / 70)
    ctx.beginPath()
    ctx.ellipse(0, 0, ringA, ringB, 0, from, to)
    ctx.stroke()
    ctx.restore()
  }
  const bead = (front) => {
    const a = spin * 2.2
    const isFront = Math.sin(a) > 0
    if (isFront !== front) return
    ctx.save()
    ctx.translate(cx, cy + R * 0.08)
    ctx.rotate(tilt)
    const bx = Math.cos(a) * ringA
    const by = Math.sin(a) * ringB
    ctx.fillStyle = st === 'wait' ? '#ffc15e' : '#fff1dc'
    ctx.shadowColor = st === 'wait' ? '#ffc15e' : '#ffe2b8'
    ctx.shadowBlur = px / 18
    ctx.beginPath()
    ctx.arc(bx, by, Math.max(2, px / 34) * (front ? 1 : 0.7), 0, TAU)
    ctx.fill()
    ctx.restore()
  }
  ring(Math.PI, TAU, 0.35)
  bead(false)

  ctx.save()
  ctx.translate(cx + shake, cy)
  ctx.scale(sx, sy)

  // Body: a glass sphere lit from the top left.
  const body = ctx.createRadialGradient(-R * 0.38, -R * 0.45, R * 0.05, 0, 0, R * 1.05)
  body.addColorStop(0, mix(color, '#ffffff', 0.78))
  body.addColorStop(0.35, mix(color, '#ffffff', 0.15))
  body.addColorStop(0.78, mix(color, '#1a0f3a', 0.35))
  body.addColorStop(1, mix(color, '#0d0720', 0.6))
  ctx.globalAlpha = dim
  ctx.fillStyle = body
  ctx.beginPath()
  ctx.arc(0, 0, R, 0, TAU)
  ctx.fill()

  // Hologram lines inside the glass.
  ctx.save()
  ctx.beginPath()
  ctx.arc(0, 0, R * 0.985, 0, TAU)
  ctx.clip()
  ctx.lineWidth = Math.max(1, px / 110)
  for (let i = 0; i < 4; i++) {
    const a = spin + (i * Math.PI) / 4
    ctx.strokeStyle = `rgba(255,255,255,${0.1 + 0.16 * Math.abs(Math.sin(a))})`
    ctx.beginPath()
    ctx.ellipse(0, 0, Math.max(0.5, Math.abs(Math.cos(a)) * R), R, 0, 0, TAU)
    ctx.stroke()
  }
  for (const lat of [-0.62, -0.3, 0.3, 0.62]) {
    const w = Math.sqrt(1 - lat * lat) * R
    ctx.strokeStyle = 'rgba(255,255,255,0.14)'
    ctx.beginPath()
    ctx.ellipse(0, lat * R, w, w * 0.2, 0, 0, TAU)
    ctx.stroke()
  }
  const cos = Math.cos(spin * 1.6)
  const sin = Math.sin(spin * 1.6)
  for (const p of POINTS) {
    const x = p.x * cos - p.z * sin
    const z = p.x * sin + p.z * cos
    if (z < -0.1) continue
    const front = (z + 1) / 2
    ctx.strokeStyle = `rgba(255,248,236,${(st === 'work' ? 0.55 : 0.3) * front})`
    ctx.lineWidth = Math.max(1, (px / 90) * (0.5 + front))
    ctx.beginPath()
    ctx.moveTo(x * R, p.y * R)
    ctx.lineTo(x * R + p.len * R, p.y * R)
    ctx.stroke()
  }
  ctx.restore()

  // Rim light and gloss.
  const rim = ctx.createLinearGradient(0, -R, 0, R)
  rim.addColorStop(0, 'rgba(255,255,255,0.65)')
  rim.addColorStop(0.5, 'rgba(255,255,255,0.05)')
  rim.addColorStop(1, rgba(color, 0.5))
  ctx.strokeStyle = rim
  ctx.lineWidth = Math.max(1.2, px / 80)
  ctx.beginPath()
  ctx.arc(0, 0, R - ctx.lineWidth / 2, 0, TAU)
  ctx.stroke()
  ctx.fillStyle = 'rgba(255,255,255,0.32)'
  ctx.beginPath()
  ctx.ellipse(-R * 0.42, -R * 0.55, R * 0.26, R * 0.12, -0.6, 0, TAU)
  ctx.fill()

  if (me.eyes) {
    // Face screen.
    const fx = lx * R * 0.14
    const fy = R * 0.1 + ly * R * 0.1
    const screen = ctx.createLinearGradient(0, fy - R * 0.42, 0, fy + R * 0.42)
    screen.addColorStop(0, 'rgba(22,12,44,0.92)')
    screen.addColorStop(1, 'rgba(40,22,80,0.92)')
    ctx.fillStyle = screen
    ctx.beginPath()
    ctx.ellipse(fx, fy, R * 0.66, R * 0.44, 0, 0, TAU)
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,0.18)'
    ctx.lineWidth = Math.max(1, px / 140)
    ctx.stroke()

    // Eyes.
    const now = t
    if (now > me.nextBlink + 150) me.nextBlink = now + 2200 + Math.random() * 3800
    const blinkK = now > me.nextBlink && motion ? Math.abs(Math.cos(((now - me.nextBlink) / 150) * Math.PI)) : 1
    const happy = since < 1100 || st === 'done'
    const gap = R * 0.27
    const ex = fx + lx * R * 0.12
    const ey = fy + ly * R * 0.08
    ctx.fillStyle = '#fff3dd'
    ctx.strokeStyle = '#fff3dd'
    ctx.shadowColor = '#ffd9a0'
    ctx.shadowBlur = px / 16
    ctx.lineCap = 'round'
    ctx.lineWidth = Math.max(2, px / 26)
    for (const side of [-1, 1]) {
      const x = ex + side * gap
      if (st === 'sleep') {
        ctx.beginPath()
        ctx.moveTo(x - R * 0.09, ey + R * 0.03)
        ctx.lineTo(x + R * 0.09, ey + R * 0.03)
        ctx.stroke()
      } else if (st === 'fail') {
        ctx.beginPath()
        ctx.moveTo(x - side * R * 0.08, ey - R * 0.08)
        ctx.lineTo(x + side * R * 0.06, ey)
        ctx.lineTo(x - side * R * 0.08, ey + R * 0.08)
        ctx.stroke()
      } else if (happy) {
        ctx.beginPath()
        ctx.arc(x, ey + R * 0.06, R * 0.1, Math.PI * 1.1, Math.PI * 1.9)
        ctx.stroke()
      } else {
        const w = R * 0.15
        const h = R * (st === 'wait' ? 0.3 : st === 'work' ? 0.19 : 0.25) * blinkK
        const r = Math.min(w, h) / 2
        ctx.beginPath()
        ctx.roundRect(x - w / 2, ey - h / 2, w, Math.max(1, h), r)
        ctx.fill()
        if (blinkK > 0.6) {
          ctx.save()
          ctx.shadowBlur = 0
          ctx.fillStyle = 'rgba(255,255,255,0.95)'
          ctx.beginPath()
          ctx.arc(x - w * 0.18, ey - h * 0.22, w * 0.17, 0, TAU)
          ctx.fill()
          ctx.restore()
        }
      }
    }
    ctx.shadowBlur = 0
    // Cheeks when happy.
    if (happy && st !== 'fail') {
      ctx.fillStyle = 'rgba(255,140,190,0.45)'
      for (const side of [-1, 1]) {
        ctx.beginPath()
        ctx.ellipse(ex + side * R * 0.47, ey + R * 0.17, R * 0.09, R * 0.05, 0, 0, TAU)
        ctx.fill()
      }
    }
  }
  ctx.restore()
  ctx.globalAlpha = 1

  ring(0, Math.PI, 0.75)
  bead(true)

  // Sleep: little z's.
  if (st === 'sleep' && motion) {
    ctx.fillStyle = isDark ? 'rgba(243,237,226,0.7)' : 'rgba(60,40,110,0.6)'
    ctx.font = `600 ${Math.round(px / 9)}px Fredoka, system-ui`
    for (let i = 0; i < 2; i++) {
      const k = ((t / 2200 + i * 0.5) % 1)
      ctx.globalAlpha = Math.sin(k * Math.PI)
      ctx.fillText('z', cx + R * (0.7 + k * 0.4), cy - R * (0.6 + k * 0.7))
    }
    ctx.globalAlpha = 1
  }

  // Sparks from a poke.
  me.sparks = me.sparks.filter(s => t - s.born < 900)
  for (const s of me.sparks) {
    const k = (t - s.born) / 900
    const d = R * (1.05 + k * 0.9 * s.v)
    const x = cx + Math.cos(s.a) * d
    const y = cy + Math.sin(s.a) * d
    ctx.globalAlpha = 1 - k
    ctx.fillStyle = ['#fff1dc', mix(color, '#ffffff', 0.4), '#ff9ccf'][s.hue]
    const r = (px / 40) * (1 - k * 0.5)
    ctx.beginPath()
    for (let i = 0; i < 8; i++) {
      const rr = i % 2 ? r * 0.4 : r
      const aa = (i * Math.PI) / 4 + k * 2
      ctx.lineTo(x + Math.cos(aa) * rr, y + Math.sin(aa) * rr)
    }
    ctx.fill()
  }
  ctx.globalAlpha = 1
}

function loop(t) {
  for (const me of all) {
    // A canvas built in JS may be drawn before it is placed: forget it only after a while off the page.
    if (me.canvas.isConnected) {
      me.seenAt = t
      draw(me, t)
    } else if (t - (me.seenAt ?? t) > 3000) forget(me)
    else me.seenAt ??= t
  }
  requestAnimationFrame(loop)
}
requestAnimationFrame(loop)
