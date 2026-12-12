import { gsap, ScrollTrigger, type Scene } from '../core'
import { getField } from '../gl/field'

// Scroll budget, in screen heights: each stage holds for HOLD, each sweep takes MOVE.
const HOLD = 0.7
const MOVE = 1.1
// The field's colour for each stage: pencil blue, a drafting green, a code violet, then home to
// the brand's own (null).
const HUES: (number | null)[] = [222, 160, 280, null]
// The sketch "boils" like hand-drawn animation: three takes of every line, swapped a few times a
// second while it's on screen.
const TAKES = 3
const BOIL_MS = 130
const SVG = 'http://www.w3.org/2000/svg'
const clamp01 = gsap.utils.clamp(0, 1)

type Box = { x: number; y: number; w: number; h: number }
type Pt = [number, number]

/** A small seeded random, so every take of the sketch is stable between redraws. */
function rng(seed: number) {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) / 4294967296
  }
}

/** A smooth path through points (Catmull-Rom as cubic Béziers). */
function smoothPath(pts: Pt[]) {
  if (pts.length < 2) return ''
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[i + 2] ?? p2
    const c1: Pt = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
    const c2: Pt = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    d += `C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`
  }
  return d
}

/** A hand-drawn line from a to b: wobbles a little, overshoots a little. */
function pencilLine(a: Pt, b: Pt, r: () => number, wobble = 1.6) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  const n = Math.max(2, Math.round(len / 26))
  const nx = -(b[1] - a[1]) / len
  const ny = (b[0] - a[0]) / len
  const over = 3 + r() * 6
  const pts: Pt[] = []
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const ext = (t === 0 ? -over : t === 1 ? over : 0) / len
    const j = (r() - 0.5) * 2 * wobble
    pts.push([a[0] + (b[0] - a[0]) * (t + ext) + nx * j, a[1] + (b[1] - a[1]) * (t + ext) + ny * j])
  }
  return smoothPath(pts)
}

/** A rough box: four lines, corners crossing. */
function pencilBox(b: Box, r: () => number) {
  const j = () => (r() - 0.5) * 4
  const tl: Pt = [b.x + j(), b.y + j()]
  const tr: Pt = [b.x + b.w + j(), b.y + j()]
  const br: Pt = [b.x + b.w + j(), b.y + b.h + j()]
  const bl: Pt = [b.x + j(), b.y + b.h + j()]
  return [pencilLine(tl, tr, r), pencilLine(tr, br, r), pencilLine(br, bl, r), pencilLine(bl, tl, r)]
}

/** Cursive loops along a line of big type: how a heading gets sketched. */
function pencilLoops(b: Box, r: () => number) {
  const rad = b.h * 0.24
  const step = rad * 0.42
  const cy = b.y + b.h * 0.52
  const pts: Pt[] = []
  const end = b.x + b.w - rad
  for (let th = 0, x = b.x + rad; x < end; th += 0.36) {
    x = b.x + rad + step * th - rad * Math.sin(th)
    const k = 1 + (r() - 0.5) * 0.18
    pts.push([x, cy - rad * k * Math.cos(th) + (r() - 0.5) * 1.5])
  }
  return smoothPath(pts)
}

/** A wavy line through a line of body text. */
function pencilWave(b: Box, r: () => number) {
  const cy = b.y + b.h * 0.55
  const pts: Pt[] = []
  const n = Math.max(3, Math.round(b.w / 18))
  const ph = r() * 6
  for (let i = 0; i <= n; i++) {
    const t = i / n
    pts.push([b.x + t * b.w, cy + Math.sin(t * b.w * 0.09 + ph) * b.h * 0.12 + (r() - 0.5) * 1.2])
  }
  return smoothPath(pts)
}

/** A rough ring around a small thing. */
function pencilRing(b: Box, r: () => number) {
  const cx = b.x + b.w / 2
  const cy = b.y + b.h / 2
  const rx = b.w / 2 + 6
  const ry = b.h / 2 + 5
  const pts: Pt[] = []
  const start = r() * Math.PI * 2
  for (let i = 0; i <= 14; i++) {
    const a = start + (i / 12) * Math.PI * 2
    const k = 1 + (r() - 0.5) * 0.12 + i * 0.008
    pts.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k])
  }
  return smoothPath(pts)
}

/** The boxes of an element's lines of text, merged per line, relative to `origin`. */
function lineBoxes(node: Element, origin: DOMRect): Box[] {
  const range = document.createRange()
  range.selectNodeContents(node)
  const out: Box[] = []
  for (const rc of Array.from(range.getClientRects())) {
    if (rc.width < 2 || rc.height < 2) continue
    const y = rc.top - origin.top
    const line = out.find((b) => Math.abs(b.y - y) < rc.height * 0.5)
    if (line) {
      const x2 = Math.max(line.x + line.w, rc.right - origin.left)
      line.x = Math.min(line.x, rc.left - origin.left)
      line.w = x2 - line.x
    } else out.push({ x: rc.left - origin.left, y, w: rc.width, h: rc.height })
  }
  return out
}
const boxOf = (node: Element, origin: DOMRect): Box => {
  const rc = node.getBoundingClientRect()
  return { x: rc.left - origin.left, y: rc.top - origin.top, w: rc.width, h: rc.height }
}
const svgEl = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) => {
  const node = document.createElementNS(SVG, tag)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
  return node
}

/**
 * Idea → Launch, told by the section building itself. Four layers of the same section sit in one
 * place: a pencil sketch of it, its measured layout, its source code, and the real thing. With
 * the section pinned, each step holds, then a build line sweeps across and leaves the next layer
 * behind it. The sketch and the layout are drawn from the real section's own measurements (the
 * numbers on the layout are the real ones), so they redraw whenever it resizes.
 */
export const process: Scene = (root, c) => {
  const pin = root.querySelector<HTMLElement>('[data-process-pin]')
  const build = root.querySelector<HTMLElement>('[data-build]')
  const real = root.querySelector<HTMLElement>('.process-real')
  const sketch = root.querySelector<SVGSVGElement>('[data-sketch]')
  const structure = root.querySelector<SVGSVGElement>('[data-structure]')
  const tags = root.querySelector<HTMLElement>('[data-tags]')
  const sweep = root.querySelector<HTMLElement>('[data-sweep]')
  const sweepLabel = root.querySelector<HTMLElement>('[data-sweep-label]')
  const layers = gsap.utils.toArray<HTMLElement>('[data-layer]', root)
  const panels = gsap.utils.toArray<HTMLElement>('.process-real [data-step]', root)
  if (!pin || !build || !real || !sketch || !structure || !tags || !panels.length) return

  // Reduced motion and no-JS get the finished section (CSS).
  if (c.reduce) return

  const last = panels.length - 1
  const titles = panels.map((p) => p.querySelector('h3')?.textContent?.trim() ?? '')
  const view = { phase: 0, draw: 0 }

  // ── Drawing the sketch and the layout from the real section ──
  let strokes: SVGPathElement[][] = [] // per take, in drawing order
  let takes: SVGGElement[] = []
  let width = 0
  let height = 0
  let lastDraw = -1
  let lastTake = -1

  const draw = () => {
    const origin = build.getBoundingClientRect()
    width = origin.width
    height = origin.height
    if (!width || !height) return
    for (const svg of [sketch, structure]) {
      svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
      svg.replaceChildren()
    }
    tags.replaceChildren()

    const eyebrow = real.querySelector('.eyebrow')
    const title = real.querySelector('.process-title')
    const track = real.querySelector('.process-track')
    if (!eyebrow || !title || !track) return
    const tb = boxOf(title, origin)
    const kb = boxOf(track, origin)

    // The sketch, three takes.
    strokes = []
    takes = []
    for (let t = 0; t < TAKES; t++) {
      const r = rng(7 + t * 101)
      const g = svgEl('g', { class: 'process-take' })
      const paths: string[] = []
      const eb = lineBoxes(eyebrow, origin)[0]
      if (eb) {
        paths.push(pencilRing({ x: eb.x, y: eb.y + eb.h * 0.3, w: eb.h * 0.4, h: eb.h * 0.4 }, r))
        paths.push(pencilWave({ x: eb.x + eb.h, y: eb.y, w: eb.w - eb.h, h: eb.h }, r))
      }
      for (const line of lineBoxes(title, origin)) paths.push(pencilLoops(line, r))
      // A margin note: an arrow from the heading down to the steps.
      const ax = Math.min(width - 40, tb.x + tb.w + 40)
      if (kb.y - (tb.y + tb.h) > 60 && ax > tb.x + tb.w) {
        const a: Pt = [ax, tb.y + tb.h * 0.5]
        const b: Pt = [ax - 30, kb.y - 22]
        paths.push(smoothPath([a, [a[0] + 26, (a[1] + b[1]) / 2], b]))
        paths.push(pencilLine([b[0] - 9, b[1] - 12], b, r, 0.6), pencilLine([b[0] + 12, b[1] - 6], b, r, 0.6))
      }
      for (const panel of panels) {
        const pb = boxOf(panel, origin)
        paths.push(...pencilBox({ x: pb.x - 4, y: pb.y - 4, w: pb.w + 8, h: pb.h + 12 }, r))
        const idx = panel.querySelector('.process-index')
        const ib = idx && lineBoxes(idx, origin)[0]
        if (ib) paths.push(pencilRing({ x: ib.x, y: ib.y, w: ib.h * 1.6, h: ib.h }, r))
        const h3 = panel.querySelector('h3')
        for (const line of h3 ? lineBoxes(h3, origin) : []) paths.push(pencilLoops(line, r))
        const body = panel.querySelector('.process-body')
        for (const line of body ? lineBoxes(body, origin) : []) paths.push(pencilWave(line, r))
      }
      const list = paths.map((d) => {
        const path = svgEl('path', { d, pathLength: 1 })
        g.append(path)
        return path
      })
      strokes.push(list)
      takes.push(g)
      sketch.append(g)
    }
    lastDraw = -1
    lastTake = -1

    // The layout: a 12-column grid, the text as grey bars, every part boxed and labelled with
    // its real size, and redlines for the spaces between.
    const layer = real.getBoundingClientRect()
    const style = getComputedStyle(real)
    const left = layer.left - origin.left + parseFloat(style.paddingLeft)
    const inner = layer.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    const gap = parseFloat(getComputedStyle(track).columnGap) || 24
    const col = (inner - gap * 11) / 12
    const grid = svgEl('g', { class: 'process-grid' })
    for (let i = 0; i < 12; i++) grid.append(svgEl('rect', { x: left + i * (col + gap), y: 0, width: col, height }))
    structure.append(grid)

    const bars = svgEl('g', { class: 'process-bars' })
    const textEls = [eyebrow, title, ...panels.flatMap((p) => Array.from(p.querySelectorAll('.process-index, h3, .process-body')))]
    for (const node of textEls) {
      for (const line of lineBoxes(node, origin)) {
        const h = line.h * 0.56
        bars.append(svgEl('rect', { x: line.x, y: line.y + (line.h - h) / 2, width: line.w, height: h, rx: Math.min(h / 2, 6) }))
      }
    }
    structure.append(bars)

    const boxes = svgEl('g', { class: 'process-boxes' })
    const label = (b: Box, text: string) => {
      boxes.append(svgEl('rect', { x: b.x, y: b.y, width: b.w, height: b.h }))
      const tag = document.createElement('span')
      tag.className = 'process-tag mono'
      tag.textContent = text
      tag.style.transform = `translate(${b.x}px, ${b.y}px) translateY(-100%)`
      tags.append(tag)
    }
    const type = (node: Element) => {
      const cs = getComputedStyle(node)
      const size = parseFloat(cs.fontSize)
      const lh = parseFloat(cs.lineHeight)
      return `${Math.round(size)}px${Number.isFinite(lh) ? ` / ${+(lh / size).toFixed(2)}` : ''}`
    }
    label(tb, `h2 · ${type(title)}`)
    panels.forEach((panel, i) => {
      const pb = boxOf(panel, origin)
      label(pb, `li ${i + 1} · ${Math.round(pb.w)} × ${Math.round(pb.h)}`)
    })
    structure.append(boxes)

    const red = svgEl('g', { class: 'process-redlines' })
    const measure = (a: Pt, b: Pt, text: string) => {
      red.append(svgEl('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1] }))
      const vertical = a[0] === b[0]
      for (const p of [a, b]) {
        red.append(
          vertical
            ? svgEl('line', { x1: p[0] - 5, y1: p[1], x2: p[0] + 5, y2: p[1] })
            : svgEl('line', { x1: p[0], y1: p[1] - 5, x2: p[0], y2: p[1] + 5 }),
        )
      }
      const tag = document.createElement('span')
      tag.className = 'process-tag process-measure mono'
      tag.textContent = text
      const mx = (a[0] + b[0]) / 2
      const my = (a[1] + b[1]) / 2
      tag.style.transform = vertical
        ? `translate(${mx + 8}px, ${my}px) translateY(-50%)`
        : `translate(${mx}px, ${my - 6}px) translate(-50%, -100%)`
      tags.append(tag)
    }
    const p0 = boxOf(panels[0], origin)
    const p1 = panels[1] ? boxOf(panels[1], origin) : null
    const space = Math.round(kb.y - (tb.y + tb.h))
    if (space > 24) measure([tb.x + 24, tb.y + tb.h], [tb.x + 24, kb.y], `${space}`)
    if (p1 && Math.abs(p1.y - p0.y) < 2) measure([p0.x + p0.w, p0.y + 40], [p1.x, p0.y + 40], `${Math.round(p1.x - (p0.x + p0.w))}`)
    if (left > 24) measure([0, tb.y + tb.h * 0.5], [left, tb.y + tb.h * 0.5], `${Math.round(left)}`)
    structure.append(red)
  }

  // ── The scroll: hold, sweep, hold, sweep, … hold ──
  const units = HOLD * (last + 1) + MOVE * last
  const tl = gsap.timeline({
    defaults: { ease: 'none' },
    scrollTrigger: {
      trigger: pin,
      start: 'top top',
      end: () => `+=${units * window.innerHeight}`,
      scrub: 0.9,
      pin: true,
      anticipatePin: 1,
      invalidateOnRefresh: true,
    },
  })
  for (let i = 0; i < last; i++) {
    tl.to(view, { phase: i + 1, duration: MOVE, ease: 'power1.inOut' }, HOLD * (i + 1) + MOVE * i)
  }
  tl.to({}, { duration: HOLD }, units - HOLD)

  // Created after the pinned timeline so their positions include the pin's scroll distance.
  // The sketch draws itself while the section scrolls up into place.
  const arrive = ScrollTrigger.create({
    trigger: root,
    start: 'top 75%',
    end: 'top top',
    scrub: true,
    onUpdate: (self) => (view.draw = self.progress),
  })
  let tinted: number | null | undefined
  const tintField = (hue: number | null) => {
    if (hue === tinted) return
    tinted = hue
    getField()?.tint(hue)
  }

  // Redraw on every layout change (fonts, resizes, the pin's own refresh).
  let queued = 0
  const redraw = () => {
    cancelAnimationFrame(queued)
    queued = requestAnimationFrame(draw)
  }
  const ro = new ResizeObserver(redraw)
  ro.observe(build)
  ScrollTrigger.addEventListener('refresh', redraw)
  document.fonts?.ready.then(redraw)
  draw()

  let shown = -1
  const tick = (time: number) => {
    // Where the section is, read directly: triggers made beside a pin can miss its spacing after
    // a reload that restores the scroll part-way down.
    const box = root.getBoundingClientRect()
    const vh = window.innerHeight
    const present = box.top < vh * 0.4 && box.bottom > vh * 0.6
    if (!present) tintField(null)
    if (box.bottom < 0 || box.top > vh) return
    const p = view.phase

    // Each layer shows between the sweep that brings it and the sweep that takes it away.
    layers.forEach((layer) => {
      const k = Number(layer.dataset.layer)
      const from = k === 0 ? 1 : clamp01(p - k + 1) // how far its left edge has been revealed
      const to = k === last ? 0 : clamp01(p - k) // how far the next one has covered it
      layer.style.visibility = from - to > 0.0005 ? 'visible' : 'hidden'
      layer.style.clipPath = `inset(-40px ${((1 - from) * 100).toFixed(3)}% -40px ${(to * 100).toFixed(3)}%)`
    })

    // The build line, on a sweep: it carries the name of what it leaves behind.
    const i = Math.min(last - 1, Math.floor(p))
    const s = p - i
    const moving = s > 0.001 && s < 0.999 && p < last
    if (sweep) {
      sweep.style.opacity = moving ? String(Math.min(1, s * 12, (1 - s) * 12)) : '0'
      if (moving) sweep.style.transform = `translateX(${(s * width).toFixed(1)}px)`
      sweep.classList.toggle('is-flip', s > 0.75)
    }
    if (sweepLabel && moving) {
      const text = `${String(i + 2).padStart(2, '0')} ${titles[i + 1]}`
      if (sweepLabel.textContent !== text) sweepLabel.textContent = text
    }

    // The sketch draws on as it arrives, and boils while it's showing.
    if (p < 1 && strokes.length) {
      const d = view.draw
      if (Math.abs(d - lastDraw) > 0.001) {
        lastDraw = d
        for (const list of strokes) {
          const n = list.length
          list.forEach((path, j) => {
            const k = clamp01((d * 1.25 - (j / n) * 0.75) * 3)
            path.style.strokeDashoffset = String(1 - k)
          })
        }
      }
      const take = Math.floor((time * 1000) / BOIL_MS) % TAKES
      if (take !== lastTake) {
        lastTake = take
        takes.forEach((g, n) => g.classList.toggle('is-on', n === take))
      }
    }

    const step = Math.round(p)
    if (present) tintField(HUES[step])
    if (step !== shown) {
      shown = step
      panels.forEach((panel, n) => panel.toggleAttribute('aria-current', n === step))
    }
  }
  gsap.ticker.add(tick)

  return () => {
    gsap.ticker.remove(tick)
    cancelAnimationFrame(queued)
    ro.disconnect()
    ScrollTrigger.removeEventListener('refresh', redraw)
    arrive.kill()
    tintField(null)
    sketch.replaceChildren()
    structure.replaceChildren()
    tags.replaceChildren()
    layers.forEach((layer) => {
      layer.style.clipPath = ''
      layer.style.visibility = ''
    })
    panels.forEach((panel) => panel.removeAttribute('aria-current'))
  }
}
