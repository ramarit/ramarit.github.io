import { gsap, ScrollTrigger, type Scene } from '../core'
import { getField } from '../gl/field'
import type { BrowserStage } from '../gl/browser'

// Scroll budget, in screen heights: each step holds for HOLD, each change takes MOVE.
const HOLD = 0.6
const MOVE = 0.95
// The field's colour for each step: pencil blue, a drafting green, a code violet, then home to
// the brand's own (null).
const HUES: (number | null)[] = [222, 160, 280, null]
const clamp = gsap.utils.clamp
const ease = (t: number) => t * t * (3 - 2 * t)

/**
 * Idea → Launch, a scene per step on one pinned screen, in the hero's language. Scrolling holds
 * on each step, then moves to the next: the step's name, huge, slides through sideways; the paint
 * field behind takes the step's colour; the browser window in the middle (gl/browser.ts, in the
 * site's palette) is worked up a stage, from pencil sketch to cut-away to code to the real site.
 * The copy swaps on the same beats. The 3D loads only when the section is near and only renders
 * while it's on screen.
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
  const words = gsap.utils.toArray<HTMLElement>('.process-word', root)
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
    tl.to(view, { phase: i + 1, duration: MOVE, ease: 'power2.inOut' }, HOLD * (i + 1) + MOVE * i)
  }
  tl.to({}, { duration: HOLD }, units - HOLD) // the last hold

  let browser: BrowserStage | null = null
  let dead = false
  let onScreen = false
  let inSection = false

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
        { model: '/3d/process-browser.glb', matcap: '/3d/process-matcap.png' },
        { stage: spot },
        // The page in the window on the last step: this section, drawn from its own words.
        {
          eyebrow: root.querySelector('.process-head .eyebrow')?.textContent?.trim() ?? 'Process',
          heading: root.querySelector('.process-head h2')?.textContent?.trim() ?? '',
          word: words[last]?.textContent?.trim() ?? '',
          body: panels[last]?.querySelector('.process-body')?.textContent?.trim() ?? '',
        },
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
  // The field takes the steps' colours while the section fills the screen.
  let tinted: number | null | undefined
  const tintField = (hue: number | null) => {
    if (hue === tinted) return
    tinted = hue
    getField()?.tint(hue)
  }
  const presence = ScrollTrigger.create({
    trigger: root,
    start: 'top 40%',
    end: 'bottom 60%',
    onToggle: (self) => {
      inSection = self.isActive
      if (!inSection) tintField(null)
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
  const tick = () => {
    // Read the trigger's state rather than trusting its toggle alone: a reload that restores the
    // scroll inside the section can skip the event.
    if (visibility.isActive !== onScreen) {
      onScreen = visibility.isActive
      browser?.setActive(onScreen)
    }
    if (!onScreen) return
    const p = view.phase

    // The words: the reel slides a screen per step; each word drifts against it, so the next
    // comes in faster than the screen and settles (a little parallax), and dims away from centre.
    if (reel) gsap.set(reel, { xPercent: -p * 25 })
    words.forEach((word, n) => {
      const off = n - p
      gsap.set(word, { xPercent: off * 18, opacity: 1 - Math.min(1, Math.abs(off)) * 0.75 })
    })

    if (browser) {
      browser.phase = p
      browser.draw = view.draw
      browser.theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
    }

    // Copy, on the same beats as the drawing: the old step leaves as a move starts, the new one
    // arrives as the move lands. On a hold, exactly one is showing.
    panels.forEach((panel, n) => {
      const leaving = clamp(0, 1, p - n)
      const arriving = clamp(0, 1, p - (n - 1))
      const out = n < last ? ease(clamp(0, 1, leaving / 0.25)) : 0
      const inn = n > 0 ? ease(clamp(0, 1, (arriving - 0.72) / 0.25)) : 1
      const amount = Math.min(1 - out, inn)
      gsap.set(panel, {
        opacity: amount,
        y: out > 0 ? -18 * out : 18 * (1 - inn),
        visibility: amount > 0.01 ? 'visible' : 'hidden',
      })
    })

    // The cut-away's labels, pinned to their layers while it's open.
    const open = clamp(0, 1, 1 - Math.abs(p - 1) * 3.5)
    const width = stage?.clientWidth ?? window.innerWidth
    labels.forEach((label, n) => {
      const a = browser?.anchors[label.dataset.label ?? '']
      if (!a || open <= 0) {
        if (label.style.visibility !== 'hidden') gsap.set(label, { opacity: 0, visibility: 'hidden' })
        return
      }
      const left = a.x < width / 2
      label.classList.toggle('is-left', left)
      const x = left ? a.x - label.offsetWidth - 44 : a.x + 44
      gsap.set(label, {
        x: clamp(8, width - label.offsetWidth - 8, x),
        y: a.y - label.offsetHeight / 2,
        opacity: clamp(0, 1, open * 1.6 - n * 0.15),
        visibility: 'visible',
      })
    })

    const step = Math.round(p)
    if (inSection) tintField(HUES[step])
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
    presence.kill()
    arrive.kill()
    tintField(null)
    browser?.destroy()
    browser = null
    stage?.classList.remove('is-3d')
    gsap.set([...panels, ...labels, ...words, ...(reel ? [reel] : [])], { clearProps: 'all' })
  }
}
