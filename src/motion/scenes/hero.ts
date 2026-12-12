import { gsap, ScrollTrigger, SplitText, finePointer, type Scene } from '../core'
import { getField } from '../gl/field'

/**
 * Hero: masked character intro, a craft word that scrambles between roles,
 * and variable-font letters that go thinner and wider near the cursor. Once the letters land,
 * the name bleeds into the paint as ink (the brush smears it) and drains as you scroll away.
 */
export const hero: Scene = (root, c) => {
  const name = root.querySelector<HTMLElement>('[data-hero-name]')
  const foot = root.querySelector<HTMLElement>('[data-hero-foot]')
  const craft = root.querySelector<HTMLElement>('[data-craft]')
  if (!name || !foot) return

  // CSS keeps these hidden under .js-motion until we are ready to reveal them.
  gsap.set([name, foot], { opacity: 1 })

  if (c.reduce) return

  const split = SplitText.create(name, {
    type: 'chars',
    mask: 'chars',
    charsClass: 'char',
    aria: 'none',
  })
  // The h1 carries aria-label; hide the per-letter spans so it isn't read letter by letter.
  split.chars.forEach((ch) => ch.setAttribute('aria-hidden', 'true'))

  const intro = gsap.timeline({ delay: 0.15 })
  intro
    .from(split.chars, { yPercent: 150, rotate: 8, duration: 1.3, stagger: 0.045, ease: 'paint' })
    .from(foot.children, { y: 26, opacity: 0, duration: 1, stagger: 0.09, ease: 'paint' }, 0.55)

  // Name ink. The field starts on idle, so it may not exist yet: bind when it does.
  const ink = { fade: 0, scroll: 1 }
  let bound: ReturnType<typeof getField> = null
  const inkTick = () => {
    const field = getField()
    if (!field) return
    if (field !== bound) {
      field.setInk(name)
      bound = field
    }
    field.state.ink = ink.fade * ink.scroll
  }
  gsap.ticker.add(inkTick)
  // Measure the ink only once the letters have landed (they slide in from below), then bleed it in.
  const landed = 1.3 + 0.045 * Math.max(0, split.chars.length - 1)
  intro.call(() => getField()?.setInk(name), [], landed)
  intro.to(ink, { fade: 1, duration: 2.4, ease: 'power2.out' }, landed)
  const inkTrigger = ScrollTrigger.create({
    trigger: root,
    start: 'top top',
    end: 'bottom 30%',
    onUpdate: (self) => (ink.scroll = 1 - self.progress),
  })
  const inkCleanup = () => {
    gsap.ticker.remove(inkTick)
    inkTrigger.kill()
    getField()?.setInk(null)
  }

  gsap.to(name, {
    yPercent: -12,
    ease: 'none',
    scrollTrigger: { trigger: root, start: 'top top', end: 'bottom top', scrub: true },
  })

  // The subtitle cycles through the crafts with ScrambleText.
  if (craft) {
    let crafts: string[] = []
    try {
      crafts = JSON.parse(craft.dataset.crafts || '[]')
    } catch {
      crafts = []
    }
    if (crafts.length > 1) {
      const words = [...crafts.slice(1), crafts[0]]
      const cycle = gsap.timeline({ repeat: -1, paused: true })
      for (const word of words) {
        cycle.to(
          craft,
          {
            duration: 0.85,
            ease: 'none',
            scrambleText: { text: word, chars: 'lowerCase', speed: 0.45 },
          },
          '+=2.2',
        )
      }
      const cycleTrigger = ScrollTrigger.create({
        trigger: root,
        start: 'top bottom',
        end: 'bottom top',
        onToggle: (self) => (self.isActive ? cycle.play() : cycle.pause()),
      })
      cycleTrigger.refresh()
      if (cycleTrigger.isActive) cycle.play()
    }
  }

  // Variable-font proximity, desktop + fine pointer only.
  if (c.desktop && finePointer()) {
    const wghtTo = split.chars.map((char) => gsap.quickTo(char, '--wght', { duration: 0.5, ease: 'power2.out' }))
    const wdthTo = split.chars.map((char) => gsap.quickTo(char, '--wdth', { duration: 0.5, ease: 'power2.out' }))
    gsap.set(split.chars, { '--wght': 800, '--wdth': 85 })

    let queued = false
    let last: PointerEvent | null = null

    const update = () => {
      queued = false
      if (!last) return
      const { clientX, clientY } = last
      split.chars.forEach((char, i) => {
        const r = char.getBoundingClientRect()
        const dx = clientX - (r.left + r.width / 2)
        const dy = clientY - (r.top + r.height / 2)
        const t = gsap.utils.clamp(0, 1, 1 - Math.hypot(dx, dy) / 260)
        const eased = t * t * (3 - 2 * t)
        wghtTo[i](800 - 550 * eased)
        wdthTo[i](85 + 15 * eased)
      })
    }

    const onMove = (event: PointerEvent) => {
      last = event
      if (queued) return
      queued = true
      requestAnimationFrame(update)
    }
    window.addEventListener('pointermove', onMove, { passive: true })

    return () => {
      window.removeEventListener('pointermove', onMove)
      inkCleanup()
      split.revert()
    }
  }

  return () => {
    inkCleanup()
    split.revert()
  }
}
