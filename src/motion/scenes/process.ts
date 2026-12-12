import { gsap, ScrollTrigger, type Scene } from '../core'
import type { BrowserStage } from '../gl/browser'

// Scroll budget, in screen heights: each chapter holds for HOLD, each change takes MOVE.
const HOLD = 0.55
const MOVE = 0.95
const ease = (t: number) => t * t * (3 - 2 * t)
/** A whip pan: almost still, then very fast, then almost still. */
const whip = (t: number) => (t < 0.5 ? 8 * t ** 4 : 1 - 8 * (1 - t) ** 4)
// The sets' colours (as in global.css), for the paper the pencil draws on.
const TONES: [number, number, number][] = ['#f3c9d1', '#f5e2a6', '#c8e6d2', '#c6daee'].map((h) => {
  const n = parseInt(h.slice(1), 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
})

/**
 * Idea → Launch, staged like a film in four chapters, on one pinned screen. Scrolling holds on
 * each chapter, then moves to the next: the set whip-pans sideways to the next chapter's colour,
 * title card and collage, while the browser window in the middle (gl/browser.ts) is worked up a
 * stage, from pencil sketch to cut-away to code to the real thing. The copy swaps on the same
 * beats. The cutouts and the drawing move on twos, like stop-motion. The 3D loads only when the
 * section is near and only renders while it's on screen.
 */
export const process: Scene = (root, c) => {
  const pin = root.querySelector<HTMLElement>('[data-process-pin]')
  const stage = root.querySelector<HTMLElement>('[data-process-stage]')
  const canvas = root.querySelector<HTMLCanvasElement>('[data-process-canvas]')
  const spot = root.querySelector<HTMLElement>('[data-spot="stage"]')
  const reel = root.querySelector<HTMLElement>('[data-process-reel]')
  const bar = root.querySelector<HTMLElement>('[data-process-bar]')
  const count = root.querySelector<HTMLElement>('[data-process-count]')
  const panels = gsap.utils.toArray<HTMLElement>('[data-step]', root)
  const cutouts = gsap.utils.toArray<HTMLElement>('[data-cutout]', root)
  const labels = gsap.utils.toArray<HTMLElement>('[data-label]', root)
  if (!pin || !panels.length) return

  // Reduced motion and no-JS get the static list beside the Blender still (CSS).
  if (c.reduce) return

  const last = panels.length - 1
  const view = { phase: 0, draw: 0 }

  // Holds and moves, laid out on one timeline: hold, move, hold, move, … hold.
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
  tl.to({}, { duration: HOLD }, units - HOLD) // the last hold

  let browser: BrowserStage | null = null
  let dead = false
  let onScreen = false

  // Created after the pinned timeline so their positions include the pin's scroll distance.
  const load = ScrollTrigger.create({
    trigger: root,
    start: 'top 250%',
    once: true,
    onEnter: async () => {
      if (!canvas || !stage || !spot) return
      const { createBrowserStage } = await import('../gl/browser')
      const made = await createBrowserStage(
        canvas,
        { model: '/3d/process-browser.glb', matcap: '/3d/process-matcap.png', site: '/3d/process-site.jpg' },
        { stage: spot },
      )
      if (dead) {
        made?.destroy()
        return
      }
      if (!made) return // no WebGL: the still stays
      browser = made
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
    },
  })
  // The pencil sketch draws on while the section scrolls up into place.
  const arrive = ScrollTrigger.create({
    trigger: root,
    start: 'top 80%',
    end: 'top top',
    scrub: true,
    onUpdate: (self) => (view.draw = self.progress),
  })

  const onPointer = (event: PointerEvent) => {
    if (!browser) return
    browser.pointer.x = (event.clientX / window.innerWidth) * 2 - 1
    browser.pointer.y = (event.clientY / window.innerHeight) * 2 - 1
  }
  window.addEventListener('pointermove', onPointer, { passive: true })

  let shown = -1
  let lastReel = 0
  let lastTwo = -1
  const tick = () => {
    const p = view.phase
    const i = Math.min(Math.floor(p), last - 1)
    const f = p - i

    // The set: holds on a chapter, then whip-pans to the next in the middle of the move.
    const at = i + whip(gsap.utils.clamp(0, 1, (f - 0.3) / 0.4))
    if (reel) {
      const speed = Math.abs(at - lastReel)
      lastReel = at
      gsap.set(reel, {
        xPercent: -at * 25,
        filter: speed > 0.004 ? `blur(${Math.min(12, speed * 260).toFixed(1)}px)` : 'none',
      })
    }

    if (browser) {
      browser.phase = p
      browser.draw = view.draw
      const k = Math.min(Math.floor(at), last - 1)
      const t = at - k
      browser.paper = [0, 1, 2].map((n) => TONES[k][n] + (TONES[k + 1][n] - TONES[k][n]) * t) as [number, number, number]
    }

    // Stop-motion: the cutouts are re-posed a hair on twos (12 fps), as if by hand.
    const two = Math.floor(performance.now() / (1000 / 12))
    if (two !== lastTwo && onScreen) {
      lastTwo = two
      for (const el of cutouts) {
        el.style.setProperty('--j', `${((Math.random() - 0.5) * 0.9).toFixed(2)}deg`)
        el.style.setProperty('--jy', `${((Math.random() - 0.5) * 1.4).toFixed(1)}px`)
      }
    }

    // Copy, on the same beats as the drawing: the old chapter leaves as a move starts, the new
    // one arrives as the move lands. On a hold, exactly one is showing.
    panels.forEach((panel, n) => {
      const leaving = gsap.utils.clamp(0, 1, p - n)
      const arriving = gsap.utils.clamp(0, 1, p - (n - 1))
      const out = n < last ? ease(gsap.utils.clamp(0, 1, leaving / 0.25)) : 0
      const inn = n > 0 ? ease(gsap.utils.clamp(0, 1, (arriving - 0.72) / 0.25)) : 1
      const amount = Math.min(1 - out, inn)
      gsap.set(panel, {
        opacity: amount,
        y: out > 0 ? -24 * out : 24 * (1 - inn),
        visibility: amount > 0.01 ? 'visible' : 'hidden',
      })
    })

    // The cut-away's labels, pinned to their layers while it's open.
    const open = gsap.utils.clamp(0, 1, 1 - Math.abs(p - 1) * 3.5)
    const middle = (stage?.clientWidth ?? window.innerWidth) / 2
    labels.forEach((label, n) => {
      const a = browser?.anchors[label.dataset.label ?? '']
      if (!a || open <= 0) {
        if (label.style.visibility !== 'hidden') gsap.set(label, { opacity: 0, visibility: 'hidden' })
        return
      }
      const left = a.x < middle
      label.classList.toggle('is-left', left)
      const shownAmount = gsap.utils.clamp(0, 1, open * 1.6 - n * 0.15)
      gsap.set(label, {
        x: left ? a.x - label.offsetWidth - 36 : a.x + 36,
        y: a.y - label.offsetHeight / 2,
        opacity: shownAmount,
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
    load.kill()
    visibility.kill()
    arrive.kill()
    browser?.destroy()
    browser = null
    stage?.classList.remove('is-3d')
    gsap.set([...panels, ...labels, ...(reel ? [reel] : [])], { clearProps: 'all' })
  }
}
