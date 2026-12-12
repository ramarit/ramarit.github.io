import { gsap, ScrollTrigger, type Scene } from '../core'
import { getField } from '../gl/field'
import type { CardStage } from '../gl/card'

// Scroll budget, in screen heights: each step holds for HOLD, each change takes MOVE.
const HOLD = 0.55
const MOVE = 0.95
const ease = (t: number) => t * t * (3 - 2 * t)

/**
 * Idea → Launch, one pinned screen. Scrolling holds on each step (the copy stays put in the left
 * column), then moves to the next: the copy swaps (old lifts away, new rises in), the big
 * numbers slide sideways behind, and the Blender-built card (gl/card.ts) is sketched in the left
 * column, travels to the stage, and turns from pencil test to clean-up to code to final render.
 * The paint field grids up for Structure. The 3D loads only when the section is near and only
 * renders while it's on screen.
 */
export const process: Scene = (root, c) => {
  const pin = root.querySelector<HTMLElement>('[data-process-pin]')
  const stage = root.querySelector<HTMLElement>('[data-process-stage]')
  const canvas = root.querySelector<HTMLCanvasElement>('[data-process-canvas]')
  const spotSketch = root.querySelector<HTMLElement>('[data-spot="sketch"]')
  const spotStage = root.querySelector<HTMLElement>('[data-spot="stage"]')
  const bar = root.querySelector<HTMLElement>('[data-process-bar]')
  const count = root.querySelector<HTMLElement>('[data-process-count]')
  const panels = gsap.utils.toArray<HTMLElement>('[data-step]', root)
  const nums = gsap.utils.toArray<HTMLElement>('[data-process-num]', root)
  if (!pin || !panels.length) return

  // Reduced motion and no-JS get the static list beside the Blender still (CSS).
  if (c.reduce) return

  const last = panels.length - 1
  const view = { phase: 0, draw: 0 }
  let vel = 0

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
      onUpdate: (self) => (vel = self.getVelocity()),
    },
  })
  for (let i = 0; i < last; i++) {
    tl.to(view, { phase: i + 1, duration: MOVE, ease: 'power1.inOut' }, HOLD * (i + 1) + MOVE * i)
  }
  tl.to({}, { duration: HOLD }, units - HOLD) // the last hold

  let card: CardStage | null = null
  let dead = false
  let onScreen = false

  // Created after the pinned timeline so their positions include the pin's scroll distance.
  const load = ScrollTrigger.create({
    trigger: root,
    start: 'top 250%',
    once: true,
    onEnter: async () => {
      if (!canvas || !stage || !spotStage) return
      const { createCardStage } = await import('../gl/card')
      const made = await createCardStage(
        canvas,
        { model: '/3d/process-card.glb', matcap: '/3d/process-matcap.png' },
        { sketch: spotSketch, stage: spotStage },
      )
      if (dead) {
        made?.destroy()
        return
      }
      if (!made) return // no WebGL: the still stays
      card = made
      stage.classList.add('is-3d')
      card.setActive(onScreen)
    },
  })
  const visibility = ScrollTrigger.create({
    trigger: root,
    start: 'top bottom',
    end: 'bottom top',
    onToggle: (self) => {
      onScreen = self.isActive
      card?.setActive(onScreen)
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
    if (!card) return
    card.pointer.x = (event.clientX / window.innerWidth) * 2 - 1
    card.pointer.y = (event.clientY / window.innerHeight) * 2 - 1
  }
  window.addEventListener('pointermove', onPointer, { passive: true })

  let shown = -1
  const tick = () => {
    const p = view.phase
    if (card) {
      card.phase = p
      card.draw = view.draw
      card.vel = gsap.utils.clamp(-1, 1, vel / 3000)
    }
    vel *= 0.9

    // Copy, on the same beats as the card: the old step leaves as a move starts, the new one
    // arrives as the move lands. On a hold, exactly one is showing.
    panels.forEach((panel, i) => {
      const leaving = gsap.utils.clamp(0, 1, p - i) // 0 → 1 over the move after this step
      const arriving = gsap.utils.clamp(0, 1, p - (i - 1)) // 0 → 1 over the move into it
      const out = i < last ? ease(gsap.utils.clamp(0, 1, leaving / 0.25)) : 0
      const inn = i > 0 ? ease(gsap.utils.clamp(0, 1, (arriving - 0.72) / 0.25)) : 1
      const shownAmount = Math.min(1 - out, inn)
      gsap.set(panel, {
        opacity: shownAmount,
        y: out > 0 ? -36 * out : 36 * (1 - inn),
        visibility: shownAmount > 0.01 ? 'visible' : 'hidden',
      })
    })
    // Numbers: side-scroll behind the stage, faster than anything else.
    nums.forEach((num, i) => {
      const o = i - p
      gsap.set(num, { x: `${o * 55}vw`, opacity: gsap.utils.clamp(0, 1, 1 - Math.abs(o) * 0.9) })
    })

    const step = Math.round(p)
    if (step !== shown) {
      shown = step
      panels.forEach((panel, i) => panel.toggleAttribute('aria-current', i === step))
      if (count) count.textContent = `0${step + 1}`
    }
    if (bar) gsap.set(bar, { scaleX: p / last })

    // The paint grids up around Structure, then lets go.
    if (onScreen) {
      const field = getField()
      if (field) field.state.structure = Math.max(0, 1 - Math.abs(p - 1) * 1.4)
    }
  }
  gsap.ticker.add(tick)

  return () => {
    dead = true
    gsap.ticker.remove(tick)
    window.removeEventListener('pointermove', onPointer)
    load.kill()
    visibility.kill()
    arrive.kill()
    card?.destroy()
    card = null
    stage?.classList.remove('is-3d')
    gsap.set([...panels, ...nums], { clearProps: 'all' })
    const field = getField()
    if (field) field.state.structure = 0
  }
}
