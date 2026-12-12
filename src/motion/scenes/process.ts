import { gsap, ScrollTrigger, type Scene } from '../core'
import type { BrowserStage } from '../gl/browser'
import type { Curtain } from '../gl/curtain'

// The cut-away's geometry, in Blender units (scripts/blender/process_hotel.py): the floors
// image's width and height, the lobby's floor, a storey, and the car's width (the lift opening).
const W = 14.4
const H = 24.4
const BASE = 1.4
const FLOOR = 5
const CAR_W = 4.06
const CAR_MID = 1.65 // the car's middle, above its floor
// Scroll budget, in screen heights, for the chapters: each holds for HOLD, each ride takes MOVE.
const HOLD = 0.6
const MOVE = 0.95
const PAPER: [number, number, number] = [0.973, 0.925, 0.851] // the car's wallpaper
const DOOR_Y = 0.62 // the hotel's doors, down the establishing shot (a share of its height)
const clamp = gsap.utils.clamp
const ease = (t: number) => t * t * (3 - 2 * t)

/**
 * Idea → Launch, played by scrolling on one pinned screen. Velvet curtains (gl/curtain.ts) close
 * over the hero as the section arrives, with the title on them; they part on a hotel with Ryan's
 * name on it. A dolly zoom (the mountains swell behind the hotel, which holds its size), then the
 * camera pushes in through the doors (the layers lean with the pointer); inside, the building
 * is cut open and a browser window rides the lift up four floors, one chapter each, worked up
 * from pencil to the real site (gl/browser.ts); at the top the camera pushes into the lift until
 * the window fills the screen, and it dissolves into the page. The 3D loads only when the section
 * is near and only renders while it's on screen.
 */
export const process: Scene = (root, c) => {
  const pin = root.querySelector<HTMLElement>('[data-process-pin]')
  const stage = root.querySelector<HTMLElement>('[data-process-stage]')
  const canvas = root.querySelector<HTMLCanvasElement>('[data-process-canvas]')
  const car = root.querySelector<HTMLElement>('[data-car]')
  const frameImg = root.querySelector<HTMLElement>('[data-frame]')
  const interior = root.querySelector<HTMLElement>('[data-interior]')
  const floors = root.querySelector<HTMLElement>('[data-floors]')
  const exterior = root.querySelector<HTMLElement>('[data-exterior]')
  const card = root.querySelector<HTMLElement>('[data-process-card]')
  const track = root.querySelector<HTMLElement>('[data-process-track]')
  const fade = root.querySelector<HTMLElement>('[data-fade]')
  const bar = root.querySelector<HTMLElement>('[data-process-bar]')
  const count = root.querySelector<HTMLElement>('[data-process-count]')
  const progress = bar?.closest<HTMLElement>('.process-progress') ?? null
  const curtains = root.querySelector<HTMLElement>('[data-curtains]')
  const curtainCanvas = root.querySelector<HTMLCanvasElement>('[data-curtain-canvas]')
  const layers = gsap.utils.toArray<HTMLElement>('[data-layer]', root)
  const panels = gsap.utils.toArray<HTMLElement>('[data-step]', root)
  const labels = gsap.utils.toArray<HTMLElement>('[data-label]', root)
  if (!pin || !car || !panels.length) return

  // Reduced motion and no-JS get the hotel as a still and the steps as a list (CSS).
  if (c.reduce) return

  const last = panels.length - 1
  // Everything the film shows, each 0…1 except phase (0…last, which floor the lift is at).
  const v = { card: 1, curtain: 0, dolly: 0, push: 0, inside: 0, draw: 0, phase: 0, grow: 0, fade: 0 }

  const tl = gsap.timeline({ defaults: { ease: 'none' } })
  tl.to(v, { card: 0, duration: 0.35, ease: 'power1.in' }, 0.35)
  tl.to(v, { curtain: 1, duration: 0.9, ease: 'power2.inOut' }, 0.5)
  tl.to(v, { dolly: 1, duration: 0.9, ease: 'power1.inOut' }, 1.3)
  tl.to(v, { push: 1, duration: 1.2, ease: 'power2.in' }, 2.1)
  tl.to(v, { inside: 1, duration: 0.35 }, 3.0)
  tl.to(v, { draw: 1, duration: 0.7, ease: 'power1.inOut' }, 3.35)
  let at = 3.35 + 0.7 + HOLD
  for (let i = 0; i < last; i++) {
    tl.to(v, { phase: i + 1, duration: MOVE, ease: 'power2.inOut' }, at)
    at += MOVE + HOLD
  }
  tl.to(v, { grow: 1, duration: 1.1, ease: 'power2.in' }, at)
  tl.to(v, { fade: 1, duration: 0.3 }, at + 1.0) // once the window has filled the screen
  const length = at + 1.3

  const trigger = ScrollTrigger.create({
    trigger: pin,
    start: 'top top',
    end: () => `+=${length * window.innerHeight}`,
    scrub: 0.9,
    pin: true,
    anticipatePin: 1,
    invalidateOnRefresh: true,
    animation: tl,
  })

  let browser: BrowserStage | null = null
  let curtain: Curtain | null = null
  let dead = false
  let onScreen = false

  // Created after the pinned trigger so their positions include the pin's scroll distance.
  const load = ScrollTrigger.create({
    trigger: root,
    start: 'top 250%',
    once: true,
    onEnter: async () => {
      if (curtainCanvas) {
        const { createCurtain } = await import('../gl/curtain')
        if (dead) return
        curtain = createCurtain(curtainCanvas)
        curtain?.setActive(onScreen)
      }
      if (!canvas || !stage) return
      const { createBrowserStage } = await import('../gl/browser')
      const made = await createBrowserStage(
        canvas,
        { model: '/3d/process-browser.glb', matcap: '/3d/process-matcap.png', site: '/3d/process-site.jpg' },
        { stage: car },
      )
      if (dead) {
        made?.destroy()
        return
      }
      if (!made) return // no WebGL: the still stays
      browser = made
      browser.paper = PAPER
      stage.classList.add('is-3d')
      browser.setActive(onScreen)
    },
  })
  const visibility = ScrollTrigger.create({
    trigger: root,
    start: 'top bottom',
    end: 'bottom top',
    onToggle: (self) => {
      onScreen = self.isActive
      browser?.setActive(onScreen)
      curtain?.setActive(onScreen)
    },
  })

  // Sizes, measured when the layout changes rather than every frame.
  const box = { w: 1, h: 1, cx: 0, cy: 0, cw: 1, ch: 1 }
  const measure = () => {
    const p = pin.getBoundingClientRect()
    const r = car.getBoundingClientRect()
    box.w = p.width
    box.h = p.height
    box.cw = r.width
    box.ch = r.height
    box.cx = r.left - p.left + r.width / 2
    box.cy = r.top - p.top + r.height / 2
  }
  measure()
  ScrollTrigger.addEventListener('refresh', measure)

  const pointer = { x: 0, y: 0, tx: 0, ty: 0 }
  const onPointer = (event: PointerEvent) => {
    pointer.tx = (event.clientX / window.innerWidth) * 2 - 1
    pointer.ty = (event.clientY / window.innerHeight) * 2 - 1
    if (browser) {
      browser.pointer.x = pointer.tx
      browser.pointer.y = pointer.ty
    }
  }
  window.addEventListener('pointermove', onPointer, { passive: true })

  const show = (el: HTMLElement | null, amount: number) => {
    if (!el) return
    gsap.set(el, { opacity: amount, visibility: amount > 0.005 ? 'visible' : 'hidden' })
  }

  let shown = -1
  const tick = () => {
    if (!onScreen) return
    pointer.x += (pointer.tx - pointer.x) * 0.06
    pointer.y += (pointer.ty - pointer.y) * 0.06
    const p = v.phase

    // The curtains: before the pin, they hang over the screen, not the section (which is still
    // coming up from below), and close over the hero as it arrives. Then they part, leaving a
    // sliver each side and the valance until the cut inside, when they're drawn right off.
    const above = Math.max(0, pin.getBoundingClientRect().top)
    const arrive = clamp(0, 1, 1 - above / Math.max(1, box.h))
    if (curtains) gsap.set(curtains, { y: -above })
    if (curtain) {
      curtain.open = above > 0 ? 1.2 * (1 - ease(clamp(0, 1, arrive / 0.85))) : v.curtain + 0.2 * v.inside
      curtain.drop = clamp(0, 1, arrive / 0.6) * (1 - v.inside)
      curtain.haze = v.curtain * (1 - v.grow)
    }
    if (card) {
      const shown = v.card * clamp(0, 1, (arrive - 0.55) / 0.35)
      gsap.set(card, { opacity: shown, y: -20 * (1 - v.card), visibility: shown > 0.005 ? 'visible' : 'hidden' })
    }

    // The establishing shot: layered, leaning with the pointer, pushing in to the doors.
    if (v.inside < 1) {
      // The dolly zoom: the camera moves in as it zooms out, so the hotel holds its size while
      // everything behind it swells, the further back the more. Then the push in to the doors.
      layers.forEach((el) => {
        const depth = Number(el.dataset.layer ?? 1)
        const dolly = 1 + 0.55 * (1 - depth) * ease(v.dolly)
        gsap.set(el, {
          transformOrigin: `50% ${DOOR_Y * 100}%`,
          scale: dolly * Math.pow(9, v.push * depth) * (1 + 0.04 * depth),
          x: -pointer.x * 22 * depth,
          y: -pointer.y * 10 * depth + 30 * depth * (1 - v.curtain),
        })
      })
    }
    show(exterior, 1 - v.inside)

    // Inside: the building rides down past the car as the lift goes up. The camera then pushes
    // into the car until the window fills the screen.
    const unit = box.cw / CAR_W // px per Blender unit
    const z = BASE + FLOOR * p + CAR_MID
    const fill = 1.12 * Math.max(box.w / (box.cw * 0.9), box.h / (box.ch * 0.8))
    const grow = 1 + (fill - 1) * v.grow * v.grow
    if (floors) {
      gsap.set(floors, { x: -pointer.x * 10, y: box.cy - (H - z) * unit + (1 - v.inside) * 40 })
    }
    const origin = `${box.cx}px ${box.cy}px`
    if (interior) gsap.set(interior, { transformOrigin: origin, scale: grow * (1.06 - 0.06 * v.inside) })
    if (stage) gsap.set(stage, { transformOrigin: origin, scale: grow })
    gsap.set(car, { scale: grow })
    if (frameImg) {
      const r = frameImg.offsetHeight / 2 + 0.28 * unit // the car's middle, down the frame
      gsap.set(frameImg, { transformOrigin: `50% ${r}px`, scale: grow })
    }
    show(stage, v.inside)
    show(car, v.inside)
    show(frameImg, v.inside)
    show(fade, v.fade)

    if (browser) {
      browser.phase = p
      browser.draw = v.draw
    }

    // The copy: a plaque below the car, one chapter at a time, swapped as the lift arrives.
    const plaque = clamp(0, 1, (v.draw - 0.3) / 0.4) * (1 - clamp(0, 1, v.grow * 4))
    show(track, plaque)
    show(progress, plaque)
    panels.forEach((panel, n) => {
      const leaving = clamp(0, 1, p - n)
      const arriving = clamp(0, 1, p - (n - 1))
      const out = n < last ? ease(clamp(0, 1, leaving / 0.25)) : 0
      const inn = n > 0 ? ease(clamp(0, 1, (arriving - 0.72) / 0.25)) : 1
      const amount = Math.min(1 - out, inn)
      gsap.set(panel, {
        opacity: amount,
        y: out > 0 ? -16 * out : 16 * (1 - inn),
        visibility: amount > 0.01 ? 'visible' : 'hidden',
      })
    })

    // The cut-away's labels, pinned to their layers on the drafting floor.
    const open = clamp(0, 1, 1 - Math.abs(p - 1) * 3.5)
    labels.forEach((label, n) => {
      const a = browser?.anchors[label.dataset.label ?? '']
      if (!a || open <= 0) {
        if (label.style.visibility !== 'hidden') gsap.set(label, { opacity: 0, visibility: 'hidden' })
        return
      }
      const left = a.x < box.cx
      label.classList.toggle('is-left', left)
      gsap.set(label, {
        x: clamp(8, box.w - label.offsetWidth - 8, left ? a.x - label.offsetWidth - 36 : a.x + 36),
        y: a.y - label.offsetHeight / 2,
        opacity: clamp(0, 1, open * 1.6 - n * 0.15),
        visibility: 'visible',
      })
    })

    const step = Math.round(p)
    if (step !== shown) {
      shown = step
      panels.forEach((panel, n) => panel.toggleAttribute('aria-current', n === step))
      if (count) count.textContent = `0${step + 1}`
    }
    if (bar) gsap.set(bar, { scaleX: p / last })
  }
  gsap.ticker.add(tick)

  return () => {
    dead = true
    gsap.ticker.remove(tick)
    window.removeEventListener('pointermove', onPointer)
    ScrollTrigger.removeEventListener('refresh', measure)
    trigger.kill()
    tl.kill()
    load.kill()
    visibility.kill()
    browser?.destroy()
    browser = null
    curtain?.destroy()
    curtain = null
    stage?.classList.remove('is-3d')
    const touched = [card, track, fade, progress, exterior, interior, floors, stage, car, frameImg, curtains]
    gsap.set([...panels, ...labels, ...layers, ...touched.filter((el): el is HTMLElement => !!el)], {
      clearProps: 'all',
    })
  }
}
