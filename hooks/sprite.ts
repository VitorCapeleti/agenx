// The agenX for the terminal: the same glass hologram as the dashboard, drawn in half blocks
// ('▀': top pixel in the foreground, bottom in the background). A purple sphere lit from the top
// left, a dark face screen with two beige eyes, and a tilted orbit ring with a bead that goes round.
// Each pose changes the eyes (scan, look, smile, frown), the bead's speed and a small bob.
export type Pose = 'idle' | 'walk' | 'work' | 'win' | 'fail' | 'wait'

/** Sprite size in pixels: SPRITE_W columns, SPRITE_H / 2 text rows. */
export const SPRITE_W = 18
export const SPRITE_H = 16

const BODY = { light: '#e3d3ff', mid: '#b48cff', base: '#8a5cf0', deep: '#5a33b8' }
const FAIL = { light: '#ffd3e0', mid: '#f07aa0', base: '#d24a7a', deep: '#8f2550' }
const SCREEN = '#1d1233'
const EYE = '#fff3dd'
const RING_FRONT = '#cdb6ff'
const RING_BACK = '#7d62c9'
const BEAD = '#fff1dc'
const BEAD_WAIT = '#ffc15e'
const CHEEK = '#ff9cc8'

const CX = 8.5
const CY = 7.6
const R = 5.7
const TILT = 0.22
const RING_A = 8.7
const RING_B = 1.9
const BLINK_EVERY = 9

type Px = (string | null)[][]

/** Where the ring passes through pixel (x, y), in the ring's own frame. */
function ringAt(x: number, y: number): { on: boolean; front: boolean; angle: number } {
  const dx = x + 0.5 - CX
  const dy = y + 0.5 - CY
  const rx = dx * Math.cos(TILT) + dy * Math.sin(TILT)
  const ry = -dx * Math.sin(TILT) + dy * Math.cos(TILT) - 2.1
  const e = (rx / RING_A) ** 2 + (ry / RING_B) ** 2
  return { on: Math.abs(e - 1) < 0.3, front: ry > 0, angle: Math.atan2(ry / RING_B, rx / RING_A) }
}

/** The pose's pixels at this frame, null where the pane shows through. */
export function pixels(pose: Pose, frame: number): Px {
  const tone = pose === 'fail' ? FAIL : BODY
  const blink = pose !== 'fail' && pose !== 'win' && frame % BLINK_EVERY === BLINK_EVERY - 1
  // The bead goes round faster while the team works.
  const speed = pose === 'work' || pose === 'walk' ? 0.9 : 0.45
  const bead = (frame * speed) % (Math.PI * 2)
  const scan = pose === 'work' ? (frame % 4 < 2 ? -0.5 : 0.5) : 0
  const px: Px = []
  for (let y = 0; y < SPRITE_H; y++) {
    const row: (string | null)[] = []
    for (let x = 0; x < SPRITE_W; x++) {
      const dx = x + 0.5 - CX
      const dy = y + 0.5 - CY
      const d = Math.hypot(dx, dy)
      const ring = ringAt(x, y)
      let c: string | null = null
      if (d < R) {
        const k = (dx + dy) / (R * 1.6)
        c = k < -0.5 ? tone.light : k < -0.05 ? tone.mid : k < 0.45 ? tone.base : tone.deep
        if ((dx / 4.1) ** 2 + ((dy - 0.8) / 2.6) ** 2 < 1) c = SCREEN
        const ey = dy - 0.6
        for (const side of [-1, 1]) {
          const ex = dx - side * 1.7 - scan
          if (Math.abs(ex) > 0.75) continue
          if (pose === 'win') {
            if (ey > -1.1 && ey < -0.1 && !(Math.abs(ex) < 0.3 && ey > -0.6)) c = EYE
          } else if (pose === 'fail') {
            if (Math.abs(ey) < 1 && Math.abs(ex + side * ey * 0.7) < 0.45) c = EYE
          } else if (blink) {
            if (Math.abs(ey - 0.3) < 0.45) c = EYE
          } else if (Math.abs(ey) < (pose === 'wait' ? 1.6 : 1.15)) c = EYE
        }
        if (pose === 'win' && Math.abs(dy - 1.9) < 0.5 && Math.abs(Math.abs(dx) - 3.3) < 0.5) c = CHEEK
        if (ring.on && ring.front) c = RING_FRONT
      } else if (ring.on) c = ring.front ? RING_FRONT : RING_BACK
      if (ring.on && Math.abs(((ring.angle - bead + Math.PI * 3) % (Math.PI * 2)) - Math.PI) < 0.35 && (ring.front || d >= R)) c = pose === 'wait' ? BEAD_WAIT : BEAD
      row.push(c)
    }
    px.push(row)
  }
  // A small bob: walking and working lift the whole sprite every other frame.
  if ((pose === 'walk' || pose === 'work' || pose === 'win') && frame % 2 === 1) return [...px.slice(1), px[0]!.map(() => null)]
  return px
}

export type Cell = { ch: string; fg?: string; bg?: string }

/** Pixel rows folded into text rows of half-block cells, runs of one style merged. */
export function cells(pose: Pose, frame: number): Cell[][] {
  const px = pixels(pose, frame)
  const out: Cell[][] = []
  for (let y = 0; y < px.length; y += 2) {
    const top = px[y]!
    const bottom = px[y + 1] ?? []
    const row: Cell[] = []
    for (let x = 0; x < top.length; x++) {
      const t = top[x] ?? null
      const b = bottom[x] ?? null
      const cell: Cell = t && b ? { ch: '▀', fg: t, bg: b } : t ? { ch: '▀', fg: t } : b ? { ch: '▄', fg: b } : { ch: ' ' }
      const last = row[row.length - 1]
      if (last && last.fg === cell.fg && last.bg === cell.bg && last.ch[0] === cell.ch) last.ch += cell.ch
      else row.push(cell)
    }
    out.push(row)
  }
  return out
}

/** A small effect beside the sprite, per pose. */
export function spark(pose: Pose, frame: number): string {
  switch (pose) {
    case 'work':
      return ['✦', ' ·', '✧', ' ·'][frame % 4]!
    case 'win':
      return ['✦ ', ' ✧', '✦ ', ' ·'][frame % 4]!
    case 'fail':
      return ['~', ' ~', '  ~'][frame % 3]!
    case 'wait':
      return frame % 2 ? ' ?' : '? '
    default:
      return '  '
  }
}
