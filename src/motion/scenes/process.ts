import { gsap, ScrollTrigger, ScrollSmoother, SplitText, type Scene } from '../core'
import { getField } from '../gl/field'
import { soundtrack } from '../audio'

// Scroll budget, in screen heights: each stage holds for HOLD, each sweep takes MOVE.
const HOLD = 0.7
const MOVE = 1.1
// The field's colour for each stage: pencil blue, a drafting green, a code violet, then home to
// the brand's own (null).
const HUES: (number | null)[] = [222, 160, 280, null]
// The payoff on Ship: the four layers lift apart into a tilted stack, every stage at once (OPEN),
// and hold there (SPREAD). Then the pin lets go with the stack held on screen: the real Work
// section comes down onto it as a fifth sheet, and the stack folds flat into Work as it lands
// (over LAND screens of Work's rise).
const OPEN = 1.2
const SPREAD = 0.8
const STACK = ['All four at once', 'Sketch, layout, code, shipped: one page']
const LAND = 1
// The stack's camera: every sheet, and Work landing on them, is seen through the same lens.
const LENS_3D = 2400
// What each stage is, for the caption that stays up through all of them.
const NOTES = [
  "Drawn before it's built",
  'Measured: grid, type and spacing',
  'Written: its own markup',
  "Shipped: what you're reading",
]
// The sketch "boils" like hand-drawn animation: three takes of every line, swapped a few times a
// second while it's on screen.
const TAKES = 3
const BOIL_MS = 130
// The lens's radius, in px.
const LENS = 150
// How far ahead of the build line the outgoing stage gets pushed, in px.
const PUSH = 140
const SVG = 'http://www.w3.org/2000/svg'
const clamp01 = gsap.utils.clamp(0, 1)
const pad = (n: number) => String(n).padStart(2, '0')

type Box = { x: number; y: number; w: number; h: number }
type Pt = [number, number]
/** A part of a stage that animates in once the build line has passed it. */
type Piece = { node: HTMLElement | SVGElement; x: number; fx?: number; k: number; tween: gsap.core.Tween; on: boolean; pushed: number }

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
function pencilLine(a: Pt, b: Pt, r: () => number, wobble = 1.4, over = 3 + r() * 7) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  const n = Math.max(2, Math.round(len / 30))
  const nx = -(b[1] - a[1]) / len
  const ny = (b[0] - a[0]) / len
  const bow = (r() - 0.5) * Math.min(6, len * 0.01) // a long line bows a touch, like a real stroke
  const pts: Pt[] = []
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const ext = (t === 0 ? -over : t === 1 ? over : 0) / len
    const j = (r() - 0.5) * 2 * wobble + Math.sin(t * Math.PI) * bow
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

/** Scribbled lines standing in for body copy: quick, flat, uneven zig-zags. */
function pencilScribble(b: Box, r: () => number) {
  const cy = b.y + b.h * 0.55
  const amp = b.h * 0.16
  const pts: Pt[] = []
  const w = b.w * (0.86 + r() * 0.14)
  for (let x = 0; x <= w; x += 5 + r() * 4) {
    pts.push([b.x + x, cy + (pts.length % 2 ? -amp : amp) * (0.5 + r() * 0.6) + (r() - 0.5) * 1.2])
  }
  return smoothPath(pts)
}

/** An arrow that curves from a to b, with its head drawn in two strokes. */
function pencilArrow(a: Pt, b: Pt, bend: number, r: () => number) {
  const mx = (a[0] + b[0]) / 2 + bend
  const my = (a[1] + b[1]) / 2
  const shaft = smoothPath([a, [mx, my], b])
  const ang = Math.atan2(b[1] - my, b[0] - mx)
  const head = (da: number): Pt => [b[0] - Math.cos(ang + da) * 12, b[1] - Math.sin(ang + da) * 12]
  return [shaft, pencilLine(head(0.45), b, r, 0.5, 0), pencilLine(head(-0.45), b, r, 0.5, 0)]
}

/** The lines of text in an element, word by word, each with its box (relative to `origin`). */
function textLines(node: Element, origin: DOMRect) {
  const lines: { text: string; box: Box }[] = []
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const value = t.nodeValue ?? ''
    for (const m of value.matchAll(/\S+/g)) {
      range.setStart(t, m.index ?? 0)
      range.setEnd(t, (m.index ?? 0) + m[0].length)
      const rc = range.getBoundingClientRect()
      if (rc.width < 1) continue
      const y = rc.top - origin.top
      const line = lines.find((l) => Math.abs(l.box.y - y) < rc.height * 0.5)
      if (line) {
        line.text += ` ${m[0]}`
        line.box.w = rc.right - origin.left - line.box.x
      } else lines.push({ text: m[0], box: { x: rc.left - origin.left, y, w: rc.width, h: rc.height } })
    }
  }
  return lines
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
 * behind it: the parts it passes animate in (the layout's grid grows, the code types, the real
 * words rise), and the parts ahead of it get pushed. Scroll moves the line, and so can a drag
 * (mouse or touch), which scrolls the page to match. The sketch and the layout are drawn from the
 * real section's own measurements (the numbers on the layout are the real ones).
 */
export const process: Scene = (root, c) => {
  const pin = root.querySelector<HTMLElement>('[data-process-pin]')
  const build = root.querySelector<HTMLElement>('[data-build]')
  const real = root.querySelector<HTMLElement>('.process-real')
  const code = root.querySelector<HTMLElement>('.process-code')
  const sketch = root.querySelector<SVGSVGElement>('[data-sketch]')
  const structure = root.querySelector<SVGSVGElement>('[data-structure]')
  const tags = root.querySelector<HTMLElement>('[data-tags]')
  const sweep = root.querySelector<HTMLElement>('[data-sweep]')
  const knob = root.querySelector<HTMLButtonElement>('[data-knob]')
  const sweepLabel = root.querySelector<HTMLElement>('[data-sweep-label]')
  const hudStep = root.querySelector<HTMLElement>('[data-hud-step]')
  const hudNote = root.querySelector<HTMLElement>('[data-hud-note]')
  const hud = root.querySelector<HTMLElement>('.process-hud')
  const lens = root.querySelector<HTMLElement>('[data-lens]')
  const lensLabel = root.querySelector<HTMLElement>('[data-lens-label]')
  const layers = gsap.utils.toArray<HTMLElement>('[data-layer]', root)
  const panels = gsap.utils.toArray<HTMLElement>('.process-real [data-step]', root)
  if (!pin || !build || !real || !code || !sketch || !structure || !tags || !panels.length) return

  // Reduced motion and no-JS get the finished section (CSS).
  if (c.reduce) return

  const last = panels.length - 1
  // The stages: the four steps, then the handoff to Work.
  const end = layers.length - 1
  const titles = panels.map((p) => p.querySelector('h3')?.textContent?.trim() ?? '')
  const view = { phase: 0, draw: 0, open: 0 }
  // Each built layer's name, on its sheet when the stack opens.
  const sheets = layers
  const sheetLabels = sheets.map((layer) => {
    const k = Number(layer.dataset.layer)
    const label = document.createElement('span')
    label.className = 'process-sheet-label mono'
    label.setAttribute('aria-hidden', 'true')
    label.textContent = `${pad(k + 1)} ${titles[k]}`
    layer.append(label)
    return label
  })
  // The Work section: its frame lands on the stack as the fifth sheet.
  const work = document.querySelector<HTMLElement>('#work')
  const workPin = work?.querySelector<HTMLElement>('[data-work-pin]') ?? null
  const workFrame = work?.querySelector<HTMLElement>('[data-work-frame]') ?? null
  const workHead = work?.querySelector<HTMLElement>('.work-head') ?? null
  const title = real.querySelector<HTMLElement>('.process-title')
  const split = title ? new SplitText(title, { type: 'words' }) : null

  // ── Pieces: what animates in behind the line ──
  let pieces: Piece[] = []
  const enter = (node: HTMLElement | SVGElement, k: number, from: gsap.TweenVars, to: gsap.TweenVars, fx?: number) => {
    const tween = gsap.fromTo(node, from, { ...to, paused: true })
    pieces.push({ node, x: fx ?? 0, fx, k, tween, on: false, pushed: 0 })
  }
  // The real section: words and copy rise out of a blur.
  const rise = (node: HTMLElement, delay = 0) =>
    enter(node, 3, { y: 26, opacity: 0, filter: 'blur(8px)' }, { y: 0, opacity: 1, filter: 'blur(0px)', duration: 0.8, delay, ease: 'power3.out' })
  split?.words.forEach((w, i) => rise(w as HTMLElement, i * 0.04))
  panels.forEach((panel) => panel.querySelectorAll<HTMLElement>('.process-index, h3, .process-body').forEach((n, i) => rise(n, 0.05 + i * 0.06)))
  real.querySelectorAll<HTMLElement>('.process-stats > div').forEach((n, i) => rise(n, i * 0.08))
  // The code types itself out.
  code.querySelectorAll<HTMLElement>('.process-src').forEach((line) => {
    const n = Math.max(4, line.textContent?.trim().length ?? 0)
    enter(line, 2, { clipPath: 'inset(-10% 100% -10% 0%)' }, { clipPath: 'inset(-10% 0% -10% 0%)', duration: Math.min(1.1, n * 0.022), ease: `steps(${n})` })
  })
  const fixedPieces = pieces.length

  // ── Drawing the sketch and the layout from the real section ──
  let strokes: (SVGPathElement | SVGTextElement)[][] = [] // per take, in drawing order
  let takes: SVGGElement[] = []
  let width = 0
  let height = 0
  let lastDraw = -1
  let lastTake = -1

  // Measuring needs the layers flat: while the stack is open (or held over Work) a redraw waits
  // until it has folded.
  let stale = false
  const draw = () => {
    if (build.classList.contains('is-open') || build.style.translate) {
      stale = true
      return
    }
    stale = false
    const origin = build.getBoundingClientRect()
    width = origin.width
    height = origin.height
    if (!width || !height || !title) return
    for (const svg of [sketch, structure]) {
      svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
      svg.replaceChildren()
    }
    tags.replaceChildren()
    pieces.slice(fixedPieces).forEach((p) => p.tween.kill())
    pieces = pieces.slice(0, fixedPieces)

    const track = real.querySelector('.process-track')
    if (!track) return
    const tb = boxOf(title, origin)
    const kb = boxOf(track, origin)
    const style = getComputedStyle(real)
    const left = real.getBoundingClientRect().left - origin.left + parseFloat(style.paddingLeft)
    const right = width - parseFloat(style.paddingRight)
    const inner = right - left
    const wide = width >= 1000
    // The top right, beside the heading: notes, tokens, the stylesheet, the numbers.
    const aside: Box = { x: right - Math.min(384, width * 0.3), y: tb.y, w: Math.min(384, width * 0.3), h: kb.y - tb.y - 40 }

    // ── The sketch: three takes, graphite on paper ──
    const defs = svgEl('defs', {})
    const filter = svgEl('filter', { id: 'process-graphite', x: '-2%', y: '-2%', width: '104%', height: '104%' })
    filter.append(
      svgEl('feTurbulence', { type: 'fractalNoise', baseFrequency: '1.1', numOctaves: 2, seed: 4, result: 'noise' }),
      // The grain: knock holes in the strokes where the paper's tooth would skip the lead.
      svgEl('feColorMatrix', { in: 'noise', type: 'matrix', values: '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.3 1.5', result: 'grain' }),
      svgEl('feComposite', { in: 'SourceGraphic', in2: 'grain', operator: 'in' }),
    )
    defs.append(filter)
    sketch.append(defs)

    strokes = []
    takes = []
    for (let t = 0; t < TAKES; t++) {
      const r = rng(7 + t * 101)
      const g = svgEl('g', { class: 'process-take', filter: 'url(#process-graphite)' })
      const list: (SVGPathElement | SVGTextElement)[] = []
      const path = (d: string, cls: string) => {
        const node = svgEl('path', { d, pathLength: 1, class: cls })
        g.append(node)
        list.push(node)
      }
      const hand = (text: string, x: number, y: number, size: number, cls: string, fit = 0, tilt = 0) => {
        const node = svgEl('text', { x, y, class: cls, 'font-size': size.toFixed(1) })
        node.textContent = text
        const jx = (r() - 0.5) * 1.4
        const jy = (r() - 0.5) * 1.4
        node.setAttribute('transform', `translate(${jx.toFixed(2)} ${jy.toFixed(2)}) rotate(${(tilt + (r() - 0.5) * 0.6).toFixed(2)} ${x} ${y})`)
        g.append(node)
        if (fit && node.getComputedTextLength() > fit) {
          node.setAttribute('textLength', fit.toFixed(1))
          node.setAttribute('lengthAdjust', 'spacingAndGlyphs')
        }
        list.push(node)
      }

      // Construction lines first, in blue: where the type sits, where the columns fall.
      for (const line of textLines(title, origin)) {
        const base = line.box.y + line.box.h * 0.82
        path(pencilLine([left - 18, base], [right + 10, base], r, 0.6, 0), 'guide')
      }
      path(pencilLine([left - 18, kb.y], [right + 10, kb.y], r, 0.6, 0), 'guide')
      for (const panel of panels) {
        const pb = boxOf(panel, origin)
        path(pencilLine([pb.x, kb.y - 26], [pb.x, pb.y + pb.h + 22], r, 0.6, 0), 'guide')
      }
      path(pencilLine([right, kb.y - 26], [right, kb.y + kb.h + 22], r, 0.6, 0), 'guide')

      // The heading, lettered by hand to the size it'll be set at, then underlined twice.
      for (const line of textLines(title, origin)) {
        hand(line.text, line.box.x, line.box.y + line.box.h * 0.8, line.box.h * 1.02, 'hand', line.box.w * 1.02, -0.6)
      }
      const last2 = textLines(title, origin).at(-1)
      if (last2) {
        const y = last2.box.y + last2.box.h * 0.98
        path(pencilLine([last2.box.x, y], [last2.box.x + last2.box.w * 0.7, y + 2], r, 1.2), 'ink')
        path(pencilLine([last2.box.x + 6, y + 7], [last2.box.x + last2.box.w * 0.55, y + 8], r, 1.2), 'ink')
      }

      // The steps: rough boxes, numbers and names lettered, the copy scribbled.
      panels.forEach((panel) => {
        const pb = boxOf(panel, origin)
        for (const d of pencilBox({ x: pb.x - 4, y: pb.y - 4, w: pb.w + 8, h: pb.h + 12 }, r)) path(d, 'ink')
        const idx = panel.querySelector('.process-index')
        const il = idx && textLines(idx, origin)[0]
        if (il) hand(il.text.replace(/^Step\s*/, ''), il.box.x, il.box.y + il.box.h * 0.85, il.box.h * 1.25, 'hand hand-soft')
        const h3 = panel.querySelector('h3')
        for (const line of h3 ? textLines(h3, origin) : []) hand(line.text, line.box.x, line.box.y + line.box.h * 0.8, line.box.h * 1.1, 'hand', line.box.w * 1.15)
        const body = panel.querySelector('.process-body')
        for (const line of body ? textLines(body, origin) : []) path(pencilScribble(line.box, r), 'ink ink-soft')
      })

      // Notes in the margin, in red pencil.
      if (wide && aside.h > 120) {
        const fs = Math.min(30, Math.max(20, width * 0.017))
        let y = aside.y + fs
        hand('big, tight type', aside.x + 40, y, fs, 'note', 0, -3)
        const first = textLines(title, origin)[0]?.box ?? tb
        path(pencilArrow([aside.x + 30, y - fs * 0.3], [first.x + first.w + 18, first.y + first.h * 0.45], -20, r).join(' '), 'note-line')
        y += fs * 2
        hand('4 steps = 4 columns', aside.x + 20, y, fs, 'note', 0, 2)
        y += fs * 2
        hand('keep it on the paint ~', aside.x + 50, y, fs, 'note', 0, -1.5)
        const p4 = boxOf(panels[last], origin)
        const tip: Pt = [p4.x + p4.w * 0.6, p4.y - 12]
        hand('the payoff!', aside.x + aside.w * 0.35, Math.min(y + fs * 2.2, tip[1] - 40), fs, 'note', 0, -4)
        for (const d of pencilArrow([aside.x + aside.w * 0.5, Math.min(y + fs * 2.6, tip[1] - 30)], tip, 24, r)) path(d, 'note-line')
      }

      takes.push(g)
      strokes.push(list)
      sketch.append(g)
    }
    lastDraw = -1
    lastTake = -1

    // ── The layout: a 12-column grid, the text as grey bars, every part boxed and labelled with
    // its real size, redlines for the spaces between, and the tokens it's built from ──
    const gap = parseFloat(getComputedStyle(track).columnGap) || 24
    const col = (inner - gap * 11) / 12
    const grid = svgEl('g', { class: 'process-grid' })
    for (let i = 0; i < 12; i++) {
      const rect = svgEl('rect', { x: left + i * (col + gap), y: 0, width: col, height })
      grid.append(rect)
      enter(rect, 1, { scaleY: 0, transformOrigin: '50% 0%' }, { scaleY: 1, duration: 0.9, delay: i * 0.02, ease: 'power3.inOut' })
    }
    structure.append(grid)

    const bars = svgEl('g', { class: 'process-bars' })
    const textEls = [title, ...panels.flatMap((p) => Array.from(p.querySelectorAll('.process-index, h3, .process-body')))]
    for (const node of textEls) {
      textLines(node, origin).forEach((line, i) => {
        const h = line.box.h * 0.56
        const rect = svgEl('rect', { x: line.box.x, y: line.box.y + (line.box.h - h) / 2, width: line.box.w, height: h, rx: Math.min(h / 2, 6) })
        bars.append(rect)
        enter(rect, 1, { scaleX: 0, transformOrigin: '0% 50%' }, { scaleX: 1, duration: 0.6, delay: 0.1 + i * 0.05, ease: 'power3.out' })
      })
    }
    structure.append(bars)

    const boxes = svgEl('g', { class: 'process-boxes' })
    const tag = (text: string, transform: string, cls = '') => {
      const node = document.createElement('span')
      node.className = `process-tag mono ${cls}`
      node.textContent = text
      node.style.transform = transform
      tags.append(node)
      enter(node, 1, { opacity: 0, scale: 0.6, transformOrigin: '0% 100%' }, { opacity: 1, scale: 1, duration: 0.45, delay: 0.25, ease: 'back.out(2.2)' })
    }
    const label = (b: Box, text: string, below = false) => {
      const rect = svgEl('rect', { x: b.x, y: b.y, width: b.w, height: b.h, pathLength: 100 })
      boxes.append(rect)
      enter(rect, 1, { strokeDashoffset: 100, opacity: 0 }, { strokeDashoffset: 0, opacity: 1, duration: 0.8, delay: 0.15, ease: 'power2.out' })
      tag(text, below ? `translate(${b.x + b.w}px, ${b.y + b.h}px) translateX(-100%)` : `translate(${b.x}px, ${b.y}px) translateY(-100%)`)
    }
    const type = (node: Element) => {
      const cs = getComputedStyle(node)
      const size = parseFloat(cs.fontSize)
      const lh = parseFloat(cs.lineHeight)
      return `${Math.round(size)}px${Number.isFinite(lh) ? ` / ${+(lh / size).toFixed(2)}` : ''}`
    }
    label(tb, `h2 · ${type(title)}`, true)
    panels.forEach((panel, i) => {
      const pb = boxOf(panel, origin)
      label(pb, `li ${i + 1} · ${Math.round(pb.w)} × ${Math.round(pb.h)}`)
    })
    structure.append(boxes)

    const red = svgEl('g', { class: 'process-redlines' })
    const measure = (a: Pt, b: Pt, text: string) => {
      const vertical = a[0] === b[0]
      const parts = [
        svgEl('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1] }),
        ...[a, b].map((p) =>
          vertical
            ? svgEl('line', { x1: p[0] - 5, y1: p[1], x2: p[0] + 5, y2: p[1] })
            : svgEl('line', { x1: p[0], y1: p[1] - 5, x2: p[0], y2: p[1] + 5 }),
        ),
      ]
      const g = svgEl('g', {})
      g.append(...parts)
      red.append(g)
      enter(g, 1, { opacity: 0, scale: 0, transformOrigin: '50% 50%' }, { opacity: 1, scale: 1, duration: 0.5, delay: 0.35, ease: 'power3.out' })
      const mx = (a[0] + b[0]) / 2
      const my = (a[1] + b[1]) / 2
      tag(
        text,
        vertical ? `translate(${mx + 8}px, ${my}px) translateY(-50%)` : `translate(${mx}px, ${my - 6}px) translate(-50%, -100%)`,
        'process-measure',
      )
    }
    const p0 = boxOf(panels[0], origin)
    const p1 = panels[1] ? boxOf(panels[1], origin) : null
    const space = Math.round(kb.y - (tb.y + tb.h))
    if (space > 24) measure([tb.x + 24, tb.y + tb.h], [tb.x + 24, kb.y], `${space}`)
    if (p1 && Math.abs(p1.y - p0.y) < 2) measure([p0.x + p0.w, p0.y + 40], [p1.x, p0.y + 40], `${Math.round(p1.x - (p0.x + p0.w))}`)
    if (left > 24) measure([0, tb.y + tb.h * 0.5], [left, tb.y + tb.h * 0.5], `${Math.round(left)}`)
    structure.append(red)

    // The tokens, read off the page as it is (they change with the theme).
    if (wide) {
      const css = getComputedStyle(document.documentElement)
      const v = (name: string) => css.getPropertyValue(name).trim()
      const font = (name: string) => v(name).split(',')[0].replace(/['"]/g, '')
      const panel = document.createElement('div')
      panel.className = 'process-tokens'
      panel.style.left = `${aside.x}px`
      panel.style.top = `${aside.y}px`
      panel.style.width = `${aside.w}px`
      const rows: [string, string, string?][] = [
        ['Tokens', ''],
        ['--bg', v('--bg'), 'var(--bg)'],
        ['--ink', v('--ink'), 'var(--ink)'],
        ['--accent', v('--accent'), 'var(--accent)'],
        ['--display', font('--display')],
        ['--body', font('--body')],
        ['--mono', font('--mono')],
        ['--gutter', `${Math.round(left)}px`],
        ['grid', `12 × ${Math.round(col)}px, ${Math.round(gap)}px gaps`],
      ]
      rows.forEach(([k, val, swatch], i) => {
        const row = document.createElement('p')
        row.className = i === 0 ? 'process-tokens-head mono' : 'mono'
        row.innerHTML = i === 0 ? k : `<i>${k}</i>${swatch ? `<b style="background:${swatch}"></b>` : ''}<span>${val}</span>`
        panel.append(row)
        enter(row, 1, { opacity: 0, x: -14 }, { opacity: 1, x: 0, duration: 0.5, delay: 0.2 + i * 0.05, ease: 'power3.out' })
      })
      tags.append(panel)
    }


    // Where every piece starts, for the line to know when it's passed it.
    for (const p of pieces) {
      const rc = p.node.getBoundingClientRect()
      p.x = p.fx != null ? p.fx : p.k === 1 && p.node instanceof SVGRectElement && p.node.parentElement?.classList.contains('process-grid')
        ? Number(p.node.getAttribute('x'))
        : rc.left - origin.left
      p.on = false
      p.tween.pause(0)
    }
  }

  // ── The scroll: hold, sweep, hold, sweep, … hold ──
  // Ship holds while the stack opens; the pin lets go with it open.
  const holds = layers.map((_, k) => (k === last ? 0.55 + OPEN + SPREAD : HOLD))
  const holdAt = (k: number) => holds.slice(0, k).reduce((a, b) => a + b, 0) + MOVE * k
  const units = holdAt(end) + holds[end]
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
  for (let i = 0; i < end; i++) {
    tl.to(view, { phase: i + 1, duration: MOVE, ease: 'power1.inOut' }, holdAt(i) + holds[i])
  }
  tl.to({}, { duration: holds[end] }, units - holds[end])
  const opens = holdAt(last) + 0.55
  tl.to(view, { open: 1, duration: OPEN, ease: 'power2.inOut' }, opens)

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

  // ── Dragging the line: it moves the stages, and scrolls the page to match ──
  // The phase shown while a hand is on the line (or settling after), instead of the scroll's.
  let manual: number | null = null
  let settling: gsap.core.Tween | null = null
  const unease = (y: number) => (y < 0.5 ? Math.sqrt(y / 2) : 1 - Math.sqrt((1 - y) / 2)) // power1.inOut, inverted
  const scrollFor = (phase: number) => {
    const st = tl.scrollTrigger
    if (!st) return null
    const k = Math.round(phase)
    const i = Math.floor(phase)
    const t = Math.abs(phase - k) < 1e-4 ? holdAt(k) + Math.min(holds[k], HOLD) / 2 : holdAt(i) + holds[i] + MOVE * unease(phase - i)
    return st.start + (t / units) * (st.end - st.start)
  }
  const scrollTo = (phase: number) => {
    const y = scrollFor(phase)
    if (y == null) return
    const smoother = ScrollSmoother.get()
    if (smoother) smoother.scrollTo(y, false)
    else window.scrollTo(0, y)
  }
  const settle = (target: number) => {
    settling?.kill()
    const state = { m: manual ?? view.phase }
    scrollTo(target)
    settling = gsap.to(state, {
      m: target,
      duration: 0.5,
      ease: 'power3.out',
      onUpdate: () => {
        manual = state.m
      },
    })
  }

  let drag: { id: number; x0: number; y0: number; i: number; s0: number; on: boolean; moved: boolean } | null = null
  const onDown = (event: PointerEvent) => {
    if (event.button !== 0 || view.open > 0.01) return
    drag = { id: event.pointerId, x0: event.clientX, y0: event.clientY, i: 0, s0: 0, on: false, moved: false }
  }
  const onMove = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.id) return
    const dx = event.clientX - drag.x0
    const dy = event.clientY - drag.y0
    if (!drag.on) {
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy)) {
        if (Math.abs(dy) > 12) drag = null // a scroll, not a drag
        return
      }
      const p = manual ?? view.phase
      const k = Math.round(p)
      if (Math.abs(p - k) < 0.02) {
        // On a hold: forward if pulled right, back if pulled left.
        if (dx > 0 && k < end) Object.assign(drag, { i: k, s0: 0 })
        else if (dx < 0 && k > 0) Object.assign(drag, { i: k - 1, s0: 1 })
        else return
      } else Object.assign(drag, { i: Math.floor(p), s0: p - Math.floor(p) })
      drag.on = true
      drag.x0 = event.clientX
      settling?.kill()
      build.classList.add('is-dragging')
      try {
        build.setPointerCapture(event.pointerId)
      } catch {
        // The pointer's already gone: the window-level listeners carry the drag anyway.
      }
    }
    drag.moved = true
    const s = clamp01(drag.s0 + (event.clientX - drag.x0) / (width || 1))
    manual = drag.i + s
    scrollTo(manual)
  }
  const onUp = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.id) return
    const was = drag
    drag = null
    if (!was.on) return
    build.classList.remove('is-dragging')
    if (build.hasPointerCapture(event.pointerId)) build.releasePointerCapture(event.pointerId)
    const s = (manual ?? view.phase) - was.i
    settle(was.i + (s > 0.5 ? 1 : 0))
    dragEnded = performance.now()
  }
  // Press (or Enter on) the knob: to the next stage, or back from the last.
  let dragEnded = 0
  const onKnob = () => {
    if (performance.now() - dragEnded < 350 || view.open > 0.01) return // the click that ends a drag, or the stack's up
    const k = Math.round(manual ?? view.phase)
    settle(k < end ? k + 1 : k - 1)
  }
  const onKnobKey = (event: KeyboardEvent) => {
    if (view.open > 0.01) return
    const k = Math.round(manual ?? view.phase)
    if (event.key === 'ArrowRight' && k < end) settle(k + 1)
    else if (event.key === 'ArrowLeft' && k > 0) settle(k - 1)
    else return
    event.preventDefault()
  }
  // ── The lens: a mouse over a stage looks through to the next one ──
  const peek = { x: 0, y: 0, r: 0, want: 0, layer: -1, masked: -1 }
  const onHover = (event: PointerEvent) => {
    if (event.pointerType === 'touch') return
    const rc = build.getBoundingClientRect()
    peek.x = event.clientX - rc.left
    peek.y = event.clientY - rc.top
    peek.want = (event.target as Element | null)?.closest('[data-knob]') ? 0 : 1
  }
  const onLeave = () => (peek.want = 0)
  build.addEventListener('pointermove', onHover, { passive: true })
  build.addEventListener('pointerleave', onLeave)

  build.addEventListener('pointerdown', onDown)
  window.addEventListener('pointermove', onMove, { passive: true })
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onUp)
  knob?.addEventListener('click', onKnob)
  knob?.addEventListener('keydown', onKnobKey)

  // Redraw on every layout change (fonts, resizes, the pin's own refresh, the theme).
  let queued = 0
  const redraw = () => {
    cancelAnimationFrame(queued)
    queued = requestAnimationFrame(draw)
  }
  const ro = new ResizeObserver(redraw)
  ro.observe(build)
  const mo = new MutationObserver(redraw)
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  ScrollTrigger.addEventListener('refresh', redraw)
  document.fonts?.ready.then(redraw)
  draw()

  // ── Shipped: this visit's own numbers ──
  let frames: number[] = []
  let measured = false
  const stats = () => {
    if (measured) return
    measured = true
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[]
    const load = nav ? (nav.loadEventEnd || nav.domContentLoadedEventEnd) / 1000 : 0
    const kb = ((nav?.transferSize ?? 0) + resources.reduce((sum, r) => sum + (r.transferSize || 0), 0)) / 1024
    const gaps = frames.slice(1).map((t, i) => t - frames[i]).sort((a, b) => a - b)
    const fps = gaps.length ? Math.min(120, Math.round(1 / gaps[Math.floor(gaps.length / 2)])) : 60
    const count = (key: string, to: number, fmt: (n: number) => string) => {
      const node = root.querySelector<HTMLElement>(`[data-stat="${key}"]`)
      if (!node) return
      const o = { n: 0 }
      gsap.to(o, { n: to, duration: 1.4, ease: 'power3.out', onUpdate: () => (node.textContent = fmt(o.n)) })
    }
    count('load', load, (n) => `${n.toFixed(2)}s`)
    count('weight', kb, (n) => (n > 1024 ? `${(n / 1024).toFixed(1)} MB` : `${Math.round(n)} KB`))
    count('fps', fps, (n) => `${Math.round(n)} fps`)
  }

  // Work's frame, put back to itself.
  let landing = false
  const wideMq = window.matchMedia('(min-width: 1000px)')
  const unland = () => {
    if (!landing) return
    landing = false
    if (workFrame) {
      workFrame.classList.remove('is-sheet')
      workFrame.style.transform = ''
      workFrame.style.transformOrigin = ''
      workFrame.style.opacity = ''
      workFrame.style.removeProperty('--sheet')
      workFrame.style.pointerEvents = ''
      workFrame.inert = false
    }
    if (workPin) workPin.style.overflow = ''
    if (work) delete work.dataset.landed
    build.style.translate = ''
    pin.style.overflow = ''
  }

  let shown = -1
  const tick = (time: number) => {
    // Where the section is, read directly: triggers made beside a pin can miss its spacing after
    // a reload that restores the scroll part-way down.
    const box = root.getBoundingClientRect()
    const vh = window.innerHeight
    const present = box.top < vh * 0.4 && box.bottom > vh * 0.6
    if (!present) {
      tintField(null)
      soundtrack()?.setStage(-1)
    }
    // Off screen, unless Work is still landing on the stack (it finishes after this section has
    // scrolled away).
    const stillLanding = landing && box.bottom < 0 && (workPin?.getBoundingClientRect().top ?? 0) > 0.5
    if ((box.bottom < 0 && !stillLanding) || box.top > vh) {
      unland()
      const field = getField()
      if (field && field.state.hush) field.state.hush = 0
      return
    }
    if (frames.length < 90) frames.push(time)

    // A settled drag hands back to the scroll once the scroll has caught up.
    if (manual != null && !drag?.on && !settling?.isActive() && Math.abs(view.phase - manual) < 0.01) manual = null
    const p = manual ?? view.phase

    // Each layer shows between the sweep that brings it and the sweep that takes it away.
    const reveal: number[] = []
    const cover: number[] = []
    layers.forEach((layer) => {
      const k = Number(layer.dataset.layer)
      const from = k === 0 ? 1 : clamp01(p - k + 1)
      const to = k === end ? 0 : clamp01(p - k)
      reveal[k] = from
      cover[k] = to
      // The real layer is only clipped, never hidden, so screen readers and find-in-page always
      // have the section's text.
      layer.style.visibility = from - to > 0.0005 || k === last ? 'visible' : 'hidden'
      layer.style.clipPath = `inset(-40px ${((1 - from) * 100).toFixed(3)}% -40px ${(to * 100).toFixed(3)}%)`
    })

    // Leaving: once the pin lets go, the stack holds still on screen while Work rises (g: 0 as
    // the pin lets go, 1 once Work is in place).
    let g = 0
    let ref = 0
    const leaving = !!workPin && !!workFrame && p > last - 0.01 && view.open > 0.5 && box.top < -1
    if (leaving && workPin) {
      const wide = wideMq.matches
      // Measured from layout, not the frame's box: the frame is what's being tilted.
      ref = wide || !workHead || !work || !workFrame
        ? workPin.getBoundingClientRect().top
        : work.getBoundingClientRect().top + workFrame.offsetTop + workHead.offsetTop - parseFloat(getComputedStyle(real).paddingTop)
      g = clamp01(1 - ref / (vh * LAND))
      // Held where the pin left it until Work arrives, then carried along with Work.
      const held = parseFloat(build.style.translate.split(' ')[1] ?? '') || 0
      const hold = Math.min(0, ref) - (build.getBoundingClientRect().top - held)
      build.style.translate = hold > 0.5 ? `0 ${hold.toFixed(1)}px` : ''
      pin.style.overflow = 'visible'
    } else if (landing) unland()
    // The stack folds flat over the second half of Work's way in.
    const fold = gsap.parseEase('power2.inOut')(clamp01((g - 0.35) / 0.65))
    const o = view.open * (1 - fold)

    // The stack: every built layer whole, each lifted off the one below, the lot tilted back.
    const gap = Math.min(vh, width || window.innerWidth) * 0.5
    const camera = (z: number) =>
      `perspective(${LENS_3D}px) translateY(${(o * vh * (-0.05 + 0.12 * clamp01(g / 0.4))).toFixed(1)}px) scale(${(1 - o * 0.56).toFixed(4)}) rotateX(${(o * 52).toFixed(2)}deg) rotateZ(${(-o * 32).toFixed(2)}deg) translateZ(${z.toFixed(1)}px)`
    // The cursor's brush lets go over the stack: its glow swamped the sheets.
    const field = getField()
    if (field) field.state.hush = clamp01(o * 2)
    if (o > 0.0005) {
      // The built sheets fall away as Work lands.
      const out = 1 - clamp01((fold - 0.05) * 2.2)
      sheets.forEach((layer, n) => {
        const k = Number(layer.dataset.layer)
        // The top sheet leaves first and the sketch last.
        const ok = clamp01(view.open * 1.45 - (last - k) * 0.15)
        const lift = gsap.parseEase('power2.out')(ok) * (o / Math.max(view.open, 0.001))
        reveal[k] = 1
        cover[k] = 0
        layer.style.visibility = 'visible'
        layer.style.clipPath = 'none'
        layer.style.zIndex = String(k + 1)
        layer.style.transform = camera((k - last / 2) * gap * lift)
        // Ship tilts back alone first, its sheet going solid; the sheets under it come in only
        // once the turn is well under way, code first, so the stack never piles up flat.
        layer.style.setProperty('--sheet', clamp01(o * 2.5).toFixed(3))
        const alpha = (k === last ? 1 : clamp01((view.open - 0.42 - (last - 1 - k) * 0.08) / 0.28)) * out
        layer.style.opacity = alpha.toFixed(3)
        sheetLabels[n].style.opacity = String(clamp01(ok * 2 - 0.6) * out)
      })
      build.classList.add('is-open')
    } else if (build.classList.contains('is-open')) {
      build.classList.remove('is-open')
      sheets.forEach((layer) => {
        layer.style.transform = ''
        layer.style.opacity = ''
        layer.style.zIndex = ''
        layer.style.removeProperty('--sheet')
      })
      sheetLabels.forEach((l) => (l.style.opacity = ''))
    }

    // Work, the fifth sheet: drawn where it'll land and seen through the stack's camera, it comes
    // down from above the stack onto Ship, then everything folds flat into it.
    if (leaving && workFrame) {
      landing = true
      const rise = Math.max(0, ref)
      const bb = build.getBoundingClientRect()
      // Its box once landed: where it is now, less what's still to rise.
      const left = workFrame.offsetLeft + (workPin?.getBoundingClientRect().left ?? 0)
      const top = (workPin?.getBoundingClientRect().top ?? 0) + workFrame.offsetTop - rise
      const drop = 1 - gsap.parseEase('power2.out')(clamp01(g / 0.4))
      // Kept well short of the camera, so a tall screen can't push it through the lens.
      const z = Math.min(LENS_3D * 0.8, (last / 2 + 0.6 + drop * 1.2) * gap) * (o / Math.max(view.open, 0.001))
      workFrame.classList.toggle('is-sheet', o > 0.0005)
      workFrame.style.setProperty('--sheet', clamp01(o * 2.5).toFixed(3))
      workFrame.style.transformOrigin = `${(bb.left + bb.width / 2 - left).toFixed(1)}px ${(bb.top + bb.height * 0.55 - top).toFixed(1)}px`
      workFrame.style.transform = `translateY(${(-rise).toFixed(1)}px) ${camera(z)}`
      workFrame.style.opacity = clamp01(g / 0.25).toFixed(3)
      // Its links only take clicks (and focus) once it has landed, not while it's a sheet over the stack.
      const live = g > 0.98
      workFrame.style.pointerEvents = live ? '' : 'none'
      if (workFrame.inert === live) workFrame.inert = !live
      if (work) work.dataset.landed = g.toFixed(3)
      if (workPin) workPin.style.overflow = g < 1 ? 'visible' : ''
    }

    // The lens, on a hold: the stage under it is cut away and the next one shows through.
    const k0 = Math.round(p)
    const holding = Math.abs(p - k0) < 0.002 && !drag?.on && o < 0.0005
    peek.r += ((holding ? peek.want : 0) * LENS - peek.r) * 0.18
    const through = peek.r > 2 ? (k0 < end ? k0 + 1 : k0 - 1) : -1
    if (through !== peek.layer && peek.masked >= 0) {
      const old = layers.find((l) => Number(l.dataset.layer) === peek.masked)
      if (old) {
        old.style.maskImage = ''
        old.style.webkitMaskImage = ''
      }
      peek.masked = -1
    }
    peek.layer = through
    if (through >= 0) {
      const at = `${peek.x.toFixed(1)}px ${peek.y.toFixed(1)}px`
      const r = peek.r.toFixed(1)
      for (const layer of layers) {
        const k = Number(layer.dataset.layer)
        if (k === through) {
          layer.style.visibility = 'visible'
          layer.style.clipPath = `circle(${r}px at ${at})`
        } else if (k === k0) {
          const mask = `radial-gradient(circle ${r}px at ${at}, transparent ${(peek.r - 1).toFixed(1)}px, #000 ${r}px)`
          layer.style.maskImage = mask
          layer.style.webkitMaskImage = mask
          peek.masked = k
        }
      }
    }
    if (lens) {
      lens.style.opacity = String(clamp01(peek.r / LENS) ** 2)
      lens.style.transform = `translate(${peek.x.toFixed(1)}px, ${peek.y.toFixed(1)}px) translate(-50%, -50%) scale(${(peek.r / LENS).toFixed(3)})`
      if (through >= 0 && lensLabel) {
        const text = `${pad(through + 1)} ${titles[through]}`
        if (lensLabel.textContent !== text) lensLabel.textContent = text
      }
    }

    // The pieces: in once the line has passed them (or the lens is on them); pushed along just
    // ahead of the line.
    for (const piece of pieces) {
      const on = piece.x <= reveal[piece.k] * width + 2 || piece.k === through
      if (on !== piece.on) {
        piece.on = on
        if (on) piece.tween.play()
        else piece.tween.reverse()
      }
      const lineX = cover[piece.k] * width
      const d = piece.x - lineX
      const push = cover[piece.k] > 0 && cover[piece.k] < 1 && d > 0 && d < PUSH ? (1 - d / PUSH) ** 2 * 18 : 0
      if (Math.abs(push - piece.pushed) > 0.05) {
        piece.pushed = push
        piece.node.style.translate = push ? `${push.toFixed(1)}px 0` : ''
      }
    }

    // The caption bows out as Work lands: Work brings its own.
    if (hud) hud.style.opacity = g > 0 ? String(1 - clamp01(g * 2.5)) : ''

    // The build line: on a sweep it carries the name of what it leaves behind; on a hold it parks
    // at the edge, a handle to drag.
    if (sweep) {
      sweep.style.opacity = o > 0.0005 ? String(1 - clamp01(o * 4)) : ''
      // Gone with the stack up: not focusable, not clickable.
      const away = o > 0.05
      if (sweep.inert !== away) sweep.inert = away
    }
    if (stale && !build.classList.contains('is-open') && !build.style.translate) redraw()
    const i = p >= end ? end - 1 : Math.floor(p)
    const s = p - i
    const parked = s < 0.002 || s > 0.998
    if (sweep && knob && sweepLabel) {
      const x = Math.min(width - 2, Math.max(2, s * width))
      sweep.style.transform = `translateX(${x.toFixed(1)}px)`
      sweep.classList.toggle('is-parked', parked)
      const back = parked ? s > 0.5 : s > 0.75
      sweep.classList.toggle('is-flip', back)
      const name = (n: number) => `${pad(n + 1)} ${titles[n]}`
      const text = parked && s > 0.5 ? `← ${name(i)}` : `${name(i + 1)} →`
      if (sweepLabel.textContent !== text) {
        sweepLabel.textContent = text
        knob.setAttribute('aria-label', parked && s > 0.5 ? `Back to ${titles[i]}` : `On to ${titles[i + 1]}`)
      }
    }

    // The sketch draws on as it arrives, and boils while it's showing.
    if (p < 1 && strokes.length) {
      const d = view.draw
      if (Math.abs(d - lastDraw) > 0.001) {
        lastDraw = d
        for (const list of strokes) {
          const n = list.length
          list.forEach((node, j) => {
            const k = clamp01((d * 1.3 - (j / n) * 0.8) * 3.2)
            if (node instanceof SVGTextElement) node.style.clipPath = `inset(-20% ${((1 - k) * 100).toFixed(1)}% -20% -2%)`
            else node.style.strokeDashoffset = String(1 - k)
          })
        }
      }
    }
    // The sketches boil while they're showing.
    if (p < 1 || o > 0.0005) {
      const take = Math.floor((time * 1000) / BOIL_MS) % TAKES
      if (take !== lastTake) {
        lastTake = take
        takes.forEach((g, n) => g.classList.toggle('is-on', n === take))
      }
    }

    const step = Math.round(p)
    // The caption's stage: the five, and the stack.
    const stage = o > 0.35 ? end + 1 : step
    if (present) {
      tintField(HUES[step])
      // The music builds with the section: a voice per stage, all of them in the stack.
      soundtrack()?.setStage(stage)
    }
    if (stage !== shown) {
      const first = shown < 0
      shown = stage
      panels.forEach((panel, n) => panel.toggleAttribute('aria-current', n === step))
      if (step === last) stats()
      // The caption rolls over to the new stage.
      const swap = (node: HTMLElement | null, text: string, delay: number) => {
        if (!node) return
        if (first) {
          node.textContent = text
          return
        }
        gsap.timeline()
          .to(node, { yPercent: -110, opacity: 0, duration: 0.2, delay, ease: 'power2.in' })
          .add(() => (node.textContent = text))
          .fromTo(node, { yPercent: 110, opacity: 0 }, { yPercent: 0, opacity: 1, duration: 0.35, ease: 'power3.out' })
      }
      swap(hudStep, stage > end ? STACK[0] : `${pad(step + 1)} / ${pad(last + 1)} ${titles[step]}`, 0)
      swap(hudNote, stage > end ? STACK[1] : NOTES[step] ?? '', 0.06)
    }
  }
  gsap.ticker.add(tick)

  return () => {
    gsap.ticker.remove(tick)
    cancelAnimationFrame(queued)
    ro.disconnect()
    mo.disconnect()
    ScrollTrigger.removeEventListener('refresh', redraw)
    build.removeEventListener('pointerdown', onDown)
    build.removeEventListener('pointermove', onHover)
    build.removeEventListener('pointerleave', onLeave)
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onUp)
    knob?.removeEventListener('click', onKnob)
    knob?.removeEventListener('keydown', onKnobKey)
    settling?.kill()
    arrive.kill()
    tintField(null)
    const field = getField()
    if (field) field.state.hush = 0
    for (const p of pieces) {
      p.tween.kill()
      p.node.style.translate = ''
      gsap.set(p.node, { clearProps: 'all' })
    }
    pieces = []
    split?.revert()
    sketch.replaceChildren()
    structure.replaceChildren()
    unland()
    if (sweep) {
      sweep.inert = false
      sweep.style.opacity = ''
    }
    if (hud) hud.style.opacity = ''
    sheetLabels.forEach((l) => l.remove())
    build.classList.remove('is-open')
    pin.style.overflow = ''
    tags.replaceChildren()
    layers.forEach((layer) => {
      layer.style.clipPath = ''
      layer.style.visibility = ''
      layer.style.maskImage = ''
      layer.style.webkitMaskImage = ''
      layer.style.transform = ''
      layer.style.opacity = ''
      layer.style.translate = ''
      layer.style.zIndex = ''
      layer.style.removeProperty('--sheet')
    })
    panels.forEach((panel) => panel.removeAttribute('aria-current'))
  }
}
