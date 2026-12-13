import type { LoopView, Soundtrack, VoiceName } from './sound'

/**
 * The soundtrack's loops as an orrery: one ring per loop, ordered by length (shortest inside).
 * A dot laps each ring once per period and the note sounds as it crosses the top, where a ring
 * flares and throws a ripple. Rings of loops that aren't playing at this point of the page are
 * faint. Loops the listener adds take the outer rings. Hovering a ring names it; clicking one
 * moves it to the next instrument.
 */
const VOICES: VoiceName[] = ['piano', 'glass', 'cello', 'choir']

export function createOrrery(canvas: HTMLCanvasElement, readout: HTMLElement | null, music: Soundtrack) {
  const ctx = canvas.getContext('2d')
  const styles = getComputedStyle(canvas)
  const colour = (v: VoiceName) => styles.getPropertyValue(`--v-${v}`).trim() || '#fff'
  let views = music.loops()
  // Ring order: the score by period (slow loops travel the outer, longer paths), then the
  // listener's loops outside it, newest outermost.
  let order: number[] = []
  let ringOf = new Map<number, number>()
  let last: number[] = []
  let flare: number[] = []
  const ripples: { loop: number; age: number }[] = []
  const rebuild = () => {
    const score = views.map((_, i) => i).filter((i) => !views[i].user)
    score.sort((a, b) => views[a].period - views[b].period)
    order = [...score, ...views.map((_, i) => i).filter((i) => views[i].user)]
    ringOf = new Map(order.map((loop, ring) => [loop, ring]))
    last = views.map((v) => v.progress)
    flare = views.map((_, i) => flare[i] ?? 0)
    ripples.length = 0
  }
  rebuild()
  let hover = -1
  let size = 0
  let dpr = 1

  const resize = () => {
    dpr = Math.min(2, window.devicePixelRatio || 1)
    size = canvas.clientWidth
    canvas.width = Math.round(size * dpr)
    canvas.height = Math.round(size * dpr)
  }
  const geometry = () => {
    const half = size / 2
    const inner = half * 0.3
    const outer = half * 0.94
    const step = (outer - inner) / Math.max(1, views.length - 1)
    return { half, inner, step }
  }
  const radiusOf = (loop: number) => {
    const { inner, step } = geometry()
    return inner + (ringOf.get(loop) ?? 0) * step
  }

  const describe = (v: LoopView) =>
    `${v.user ? 'yours · ' : ''}${v.note} · ${v.voice[0].toUpperCase()}${v.voice.slice(1)} · every ${v.period.toFixed(1)} s${v.active ? '' : ' · resting'}`
  const read = (loops: LoopView[]) => {
    if (!readout) return
    const text =
      hover >= 0 ? describe(loops[hover]) : `${loops.filter((l) => l.active).length} of ${loops.length} playing`
    if (readout.textContent !== text) readout.textContent = text
  }

  canvas.addEventListener('pointermove', (e) => {
    const box = canvas.getBoundingClientRect()
    const { half, inner, step } = geometry()
    const d = Math.hypot(e.clientX - box.left - half, e.clientY - box.top - half)
    const ring = Math.round((d - inner) / step)
    hover = ring >= 0 && ring < views.length && d > inner - step ? order[ring] : -1
  })
  canvas.addEventListener('pointerleave', () => (hover = -1))
  canvas.addEventListener('click', () => {
    if (hover < 0) return
    const v = views[hover]
    music.setVoice(hover, VOICES[(VOICES.indexOf(v.voice) + 1) % VOICES.length])
    flare[hover] = 1
  })

  const draw = (dt: number) => {
    if (!ctx) return
    if (canvas.clientWidth !== size) resize()
    const loops = music.loops()
    if (loops.length !== views.length) {
      views = loops
      rebuild()
      hover = -1
    }
    views = loops
    const { half } = geometry()
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, size, size)
    ctx.lineCap = 'round'

    // The line where notes sound.
    ctx.strokeStyle = '#e9e7e122'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(half, half - radiusOf(order[0]) + 6)
    ctx.lineTo(half, 2)
    ctx.stroke()

    loops.forEach((v, i) => {
      const r = radiusOf(i)
      const c = colour(v.voice)
      // A lap completed: the note just sounded.
      if (music.playing && v.active && v.progress < last[i] - 0.5) {
        flare[i] = 1
        ripples.push({ loop: i, age: 0 })
      }
      last[i] = v.progress
      flare[i] = Math.max(0, flare[i] - dt * 0.9)
      const lit = hover === i ? 1 : 0
      const base = v.active ? 0.2 : 0.06
      ctx.globalAlpha = Math.min(1, base + flare[i] * 0.6 + lit * 0.5)
      ctx.strokeStyle = c
      ctx.lineWidth = 1 + flare[i] * 1.5
      ctx.setLineDash(v.user ? [2, 4] : [])
      ctx.beginPath()
      ctx.arc(half, half, r, 0, Math.PI * 2)
      ctx.stroke()
      ctx.setLineDash([])

      const angle = -Math.PI / 2 + v.progress * Math.PI * 2
      if (v.active) {
        // A short tail behind the dot, so the speed reads.
        ctx.globalAlpha = 0.55
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.arc(half, half, r, angle - Math.min(0.9, 6 / v.period), angle)
        ctx.stroke()
      }
      ctx.globalAlpha = v.active ? 1 : 0.25
      ctx.fillStyle = c
      ctx.shadowColor = c
      ctx.shadowBlur = v.active ? 6 + flare[i] * 14 : 0
      ctx.beginPath()
      ctx.arc(half + Math.cos(angle) * r, half + Math.sin(angle) * r, v.active ? 2.6 + flare[i] * 2 : 1.6, 0, Math.PI * 2)
      ctx.fill()
      ctx.shadowBlur = 0
    })

    // Ripples from the top of each ring as its note sounds.
    for (let k = ripples.length - 1; k >= 0; k--) {
      const p = ripples[k]
      p.age += dt
      if (p.age > 1.6) {
        ripples.splice(k, 1)
        continue
      }
      const r = radiusOf(p.loop)
      ctx.globalAlpha = (1 - p.age / 1.6) * 0.7
      ctx.strokeStyle = colour(loops[p.loop].voice)
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.arc(half, half - r, 3 + p.age * 26, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
    read(loops)
  }

  return { draw }
}
