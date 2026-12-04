// The AI of each repository: the agenX hologram in the colour of the repo's gem. Any
// <canvas data-holo="#rrggbb"> gets one; data-dim="1" (a closed or repo-less session) makes it doze,
// and a card whose run is working or waiting on you makes it work or look at you.
import { agenxOn } from './agenx.js'

function stateOf(canvas) {
  if (canvas.dataset.dim === '1') return 'sleep'
  if (canvas.closest('.run-running')) return 'work'
  if (canvas.closest('.run-awaiting_approval')) return 'wait'
  if (canvas.closest('.run-failed')) return 'fail'
  return 'idle'
}

/** Mounts or updates every hologram on the page; called from the animation loop (drawing is agenx.js's own). */
export function drawAllHolos() {
  for (const canvas of document.querySelectorAll('canvas[data-holo]')) {
    if (!canvas.isConnected || canvas.offsetParent === null) continue
    agenxOn(canvas, { color: canvas.dataset.holo, state: stateOf(canvas) })
  }
}
