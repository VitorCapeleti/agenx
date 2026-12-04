// The brain's idle hologram: the interface an AI shows while it talks, in agenX red. Segmented rings
// turning in opposite directions, ticks around the edge, and a voice wave pulsing in the core.

const RED = [155, 107, 255]
const rgba = a => `rgba(${RED[0]},${RED[1]},${RED[2]},${a})`

/** One ring of arcs: `parts` segments with gaps, turned by `turn`, at radius `r`. */
function ring(ctx, c, r, width, parts, gap, turn, alpha) {
  ctx.lineWidth = width
  ctx.strokeStyle = rgba(alpha)
  const step = (Math.PI * 2) / parts
  for (let i = 0; i < parts; i++) {
    ctx.beginPath()
    ctx.arc(c, c, r, turn + i * step, turn + (i + 1) * step - gap)
    ctx.stroke()
  }
}

/** Draws the hologram at time `t` (ms) on a square canvas; `level` (0–1) is how loud the voice is. */
export function drawBrainHolo(canvas, t, level = 0.6) {
  const size = canvas.clientWidth || canvas.width
  const ratio = Math.min(2, window.devicePixelRatio || 1)
  const px = Math.round(size * ratio)
  if (canvas.width !== px) {
    canvas.width = px
    canvas.height = px
  }
  const ctx = canvas.getContext('2d')
  const c = px / 2
  const R = px * 0.46
  ctx.clearRect(0, 0, px, px)
  ctx.globalCompositeOperation = 'lighter'
  ctx.lineCap = 'butt'

  // Glow behind everything.
  const glow = ctx.createRadialGradient(c, c, R * 0.05, c, c, R * 1.05)
  glow.addColorStop(0, rgba(0.32))
  glow.addColorStop(0.45, rgba(0.1))
  glow.addColorStop(1, rgba(0))
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, px, px)

  const s = t / 1000
  // Outer ticks, like a dial.
  ctx.lineWidth = Math.max(1, px / 300)
  for (let i = 0; i < 120; i++) {
    const a = (i / 120) * Math.PI * 2 + s * 0.05
    const long = i % 10 === 0
    const r1 = R * (long ? 0.9 : 0.94)
    ctx.strokeStyle = rgba(long ? 0.75 : 0.3)
    ctx.beginPath()
    ctx.moveTo(c + Math.cos(a) * r1, c + Math.sin(a) * r1)
    ctx.lineTo(c + Math.cos(a) * R * 0.98, c + Math.sin(a) * R * 0.98)
    ctx.stroke()
  }
  // Rings, each its own speed and way.
  ring(ctx, c, R * 0.84, px / 90, 3, 0.35, s * 0.35, 0.85)
  ring(ctx, c, R * 0.77, px / 260, 24, 0.06, -s * 0.22, 0.5)
  ring(ctx, c, R * 0.7, px / 55, 7, 0.22, -s * 0.5, 0.35)
  ring(ctx, c, R * 0.6, px / 240, 60, 0.04, s * 0.15, 0.45)
  ring(ctx, c, R * 0.52, px / 120, 2, 1.1, s * 0.8, 0.9)

  // A sweep that goes round.
  const sweep = s * 1.3
  const grad = ctx.createConicGradient ? ctx.createConicGradient(sweep, c, c) : null
  if (grad) {
    grad.addColorStop(0, rgba(0.28))
    grad.addColorStop(0.12, rgba(0))
    grad.addColorStop(1, rgba(0))
    ctx.fillStyle = grad
    ctx.beginPath()
    ctx.arc(c, c, R * 0.82, 0, Math.PI * 2)
    ctx.arc(c, c, R * 0.46, 0, Math.PI * 2, true)
    ctx.fill()
  }

  // The core: a voice wave, mirrored, across the inner circle.
  const inner = R * 0.42
  ctx.save()
  ctx.beginPath()
  ctx.arc(c, c, inner, 0, Math.PI * 2)
  ctx.clip()
  const bars = 38
  const w = (inner * 2) / bars
  for (let i = 0; i < bars; i++) {
    const x = c - inner + i * w + w / 2
    const edge = 1 - Math.abs((i - bars / 2 + 0.5) / (bars / 2))
    const wave = Math.abs(Math.sin(s * 3.1 + i * 0.55) * 0.6 + Math.sin(s * 5.3 + i * 1.7) * 0.4)
    const hgt = inner * (0.08 + edge * level * wave * 0.95)
    ctx.fillStyle = rgba(0.35 + 0.55 * edge)
    ctx.fillRect(x - w * 0.3, c - hgt, w * 0.6, hgt * 2)
  }
  ctx.restore()
  ctx.lineWidth = Math.max(1, px / 200)
  ctx.strokeStyle = rgba(0.7)
  ctx.beginPath()
  ctx.arc(c, c, inner, 0, Math.PI * 2)
  ctx.stroke()

  // Scan lines over the whole hologram.
  ctx.globalCompositeOperation = 'destination-out'
  ctx.fillStyle = 'rgba(0,0,0,0.18)'
  const line = Math.max(2, Math.round(px / 160))
  for (let y = (Math.floor(s * 30) % (line * 2)); y < px; y += line * 2) ctx.fillRect(0, y, px, line)
  ctx.globalCompositeOperation = 'source-over'
}
