import type { LoopView, Soundtrack, VoiceName } from './sound'

/**
 * The soundtrack's loops as an orrery. The score's loops get a ring each, ordered by length
 * (shortest inside): a dot laps the ring once per period and the note sounds as it crosses the
 * top. Each take the listener records is one ring outside those, dashed: its notes are marks
 * around it and a playhead sweeps them, sounding each as it passes. Rings resting at this point
 * of the page are faint. Hover a ring to name it; click it to move it to the next instrument.
 */
const VOICES: VoiceName[] = ['piano', 'glass', 'cello', 'choir']
const TAU = Math.PI * 2
const TOP = -Math.PI / 2

/** A ring: one score loop, or every note of one take. */
interface Ring {
  loops: number[]
  take: number
}

export function createOrrery(canvas: HTMLCanvasElement, readout: HTMLElement | null, music: Soundtrack) {
  const ctx = canvas.getContext('2d')
  const styles = getComputedStyle(canvas)
  const colour = (v: VoiceName) => styles.getPropertyValue(`--v-${v}`).trim() || '#fff'
  let views: LoopView[] = []
  let rings: Ring[] = []
  let ringOf: number[] = []
  let last: number[] = []
  let flare: number[] = []
  let key = ''
  const ripples: { x: number; y: number; c: string; age: number }[] = []
  let hover = -1
  let size = 0
  let dpr = 1

  // Rebuilt whenever the set of loops changes (a take lands, takes are cleared).
  const rebuild = (loops: LoopView[]) => {
    views = loops
    const score = loops.map((_, i) => i).filter((i) => !loops[i].user)
    score.sort((a, b) => loops[a].period - loops[b].period)
    const takes = new Map<number, number[]>()
    loops.forEach((l, i) => l.user && takes.set(l.take, [...(takes.get(l.take) ?? []), i]))
    rings = [
      ...score.map((i) => ({ loops: [i], take: -1 })),
      ...[...takes.entries()].sort((a, b) => a[0] - b[0]).map(([take, idx]) => ({ loops: idx, take })),
    ]
    ringOf = []
    rings.forEach((r, k) => r.loops.forEach((i) => (ringOf[i] = k)))
    last = loops.map((l) => l.progress)
    flare = loops.map(() => 0)
    hover = -1
  }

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
    const step = (outer - inner) / Math.max(1, rings.length - 1)
    return { half, inner, step }
  }
  const radius = (ring: number) => {
    const { inner, step } = geometry()
    return inner + ring * step
  }

  const cap = (v: string) => v[0].toUpperCase() + v.slice(1)
  const describe = (ring: Ring) => {
    const first = views[ring.loops[0]]
    if (ring.take < 0)
      return `${first.note} · ${cap(first.voice)} · every ${first.period.toFixed(1)} s${first.active ? '' : ' · resting'}`
    const voices = [...new Set(ring.loops.map((i) => cap(views[i].voice)))].join(' + ')
    return `Your loop · ${ring.loops.length} ${ring.loops.length === 1 ? 'note' : 'notes'} · ${voices} · every ${first.period.toFixed(1)} s`
  }
  const playing = () => rings.filter((r) => views[r.loops[0]]?.active).length
  const read = () => {
    if (!readout) return
    const text =
      hover >= 0 && rings[hover] ? describe(rings[hover]) : ''
    if (readout.textContent !== text) readout.textContent = text
  }

  const ringAt = (e: MouseEvent) => {
    const box = canvas.getBoundingClientRect()
    const { half, inner, step } = geometry()
    const d = Math.hypot(e.clientX - box.left - half, e.clientY - box.top - half)
    const ring = Math.round((d - inner) / step)
    return ring >= 0 && ring < rings.length && Math.abs(d - radius(ring)) < Math.max(4, step * 0.6) ? ring : -1
  }
  canvas.addEventListener('pointermove', (e) => {
    hover = ringAt(e)
    canvas.style.cursor = hover >= 0 ? 'pointer' : ''
  })
  canvas.addEventListener('pointerleave', () => (hover = -1))
  canvas.addEventListener('click', (e) => {
    // From the click itself: on touch there was no hover before the tap.
    hover = ringAt(e)
    const ring = rings[hover]
    if (!ring) return
    const next = VOICES[(VOICES.indexOf(views[ring.loops[0]].voice) + 1) % VOICES.length]
    for (const i of ring.loops) {
      music.setVoice(i, next)
      flare[i] = 1
    }
  })

  const draw = (dt: number) => {
    if (!ctx) return
    if (canvas.clientWidth !== size) resize()
    const loops = music.loops()
    const sig = loops.map((l) => `${l.take}:${l.period}`).join(',')
    if (sig !== key) {
      key = sig
      rebuild(loops)
    }
    views = loops
    const { half } = geometry()
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, size, size)
    ctx.lineCap = 'round'

    // The line where the score's notes sound, with a marker at its head.
    ctx.strokeStyle = '#e9e7e122'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(half, half - radius(0) + 6)
    ctx.lineTo(half, 6)
    ctx.stroke()
    ctx.fillStyle = '#d4ff3a'
    ctx.beginPath()
    ctx.moveTo(half - 4, 0)
    ctx.lineTo(half + 4, 0)
    ctx.lineTo(half, 6)
    ctx.closePath()
    ctx.fill()

    // In the middle: how many loops are playing now.
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    ctx.fillStyle = '#f2efe8'
    ctx.font = `700 ${Math.round(radius(0) * 0.8)}px 'Bricolage Grotesque', system-ui, sans-serif`
    ctx.fillText(String(playing()), half, half + radius(0) * 0.12)
    ctx.fillStyle = '#f2efe880'
    ctx.font = `${Math.max(9, Math.round(radius(0) * 0.2))}px 'JetBrains Mono', monospace`
    ctx.fillText(`of ${rings.length} playing`, half, half + radius(0) * 0.5)

    // Notes that just sounded (a loop finished a lap): flare, and a ripple where it sounded.
    loops.forEach((v, i) => {
      if (music.playing && v.active && v.progress < last[i] - 0.5) {
        flare[i] = 1
        const r = radius(ringOf[i])
        const a = TOP + v.phase * TAU
        ripples.push({ x: half + Math.cos(a) * r, y: half + Math.sin(a) * r, c: colour(v.voice), age: 0 })
      }
      last[i] = v.progress
      flare[i] = Math.max(0, flare[i] - dt * 0.9)
    })

    rings.forEach((ring, k) => {
      const r = radius(k)
      const first = loops[ring.loops[0]]
      if (!first) return
      const glow = Math.max(...ring.loops.map((i) => flare[i]))
      const lit = hover === k ? 1 : 0
      const c = colour(first.voice)
      ctx.globalAlpha = Math.min(1, (first.active ? 0.35 : 0.035) + glow * 0.5 + lit * 0.5)
      ctx.strokeStyle = c
      ctx.lineWidth = (first.active ? 1.25 : 0.5) + glow * 1.5
      ctx.setLineDash(ring.take >= 0 ? [2, 4] : [])
      ctx.beginPath()
      ctx.arc(half, half, r, 0, TAU)
      ctx.stroke()
      ctx.setLineDash([])

      if (ring.take >= 0) {
        // A take: its notes as marks, and one playhead sweeping them.
        for (const i of ring.loops) {
          const v = loops[i]
          const a = TOP + v.phase * TAU
          ctx.globalAlpha = 0.55 + flare[i] * 0.45
          ctx.fillStyle = colour(v.voice)
          ctx.beginPath()
          ctx.arc(half + Math.cos(a) * r, half + Math.sin(a) * r, 2 + flare[i] * 2.5, 0, TAU)
          ctx.fill()
        }
        const head = TOP + ((first.phase + first.progress) % 1) * TAU
        ctx.globalAlpha = 0.9
        ctx.strokeStyle = '#e9e7e1'
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.moveTo(half + Math.cos(head) * (r - 5), half + Math.sin(head) * (r - 5))
        ctx.lineTo(half + Math.cos(head) * (r + 5), half + Math.sin(head) * (r + 5))
        ctx.stroke()
        return
      }

      const angle = TOP + first.progress * TAU
      if (first.active) {
        // A short tail behind the dot, so its speed reads.
        ctx.globalAlpha = 0.55
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.arc(half, half, r, angle - Math.min(0.9, 6 / first.period), angle)
        ctx.stroke()
      }
      ctx.globalAlpha = first.active ? 1 : 0.25
      ctx.fillStyle = c
      ctx.shadowColor = c
      ctx.shadowBlur = first.active ? 6 + glow * 14 : 0
      ctx.beginPath()
      ctx.arc(half + Math.cos(angle) * r, half + Math.sin(angle) * r, first.active ? 2.6 + glow * 2 : 1.6, 0, TAU)
      ctx.fill()
      ctx.shadowBlur = 0
      if (lit) {
        // The hovered ring names its note beside the dot.
        ctx.globalAlpha = 1
        ctx.fillStyle = '#f2efe8'
        ctx.font = `11px 'JetBrains Mono', monospace`
        ctx.textAlign = Math.cos(angle) < 0 ? 'right' : 'left'
        ctx.textBaseline = 'middle'
        const off = Math.cos(angle) < 0 ? -9 : 9
        ctx.fillText(first.note, half + Math.cos(angle) * r + off, half + Math.sin(angle) * r)
      }
    })

    for (let k = ripples.length - 1; k >= 0; k--) {
      const p = ripples[k]
      p.age += dt
      if (p.age > 1.6) {
        ripples.splice(k, 1)
        continue
      }
      // A short radial tick that flashes where the note sounded (circles read as more rings).
      const t = p.age / 1.6
      const dx = p.x - half
      const dy = p.y - half
      const len = Math.hypot(dx, dy) || 1
      ctx.globalAlpha = (1 - t) * 0.85
      ctx.strokeStyle = p.c
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(p.x + (dx / len) * 4, p.y + (dy / len) * 4)
      ctx.lineTo(p.x + (dx / len) * (10 + t * 8), p.y + (dy / len) * (10 + t * 8))
      ctx.stroke()
    }
    ctx.globalAlpha = 1
    read()
  }

  return { draw }
}
