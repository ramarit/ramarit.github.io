import { gsap, ScrollTrigger, finePointer, type Scene } from '../core'
import { getField, type Field } from '../gl/field'

/**
 * The paint builds the page: scrolling into Work, the shader's dots close in on the cards'
 * outlines, and each card's screenshot develops out of a dot screen as it arrives
 * (CSS reads --dev, 0→1). The paint takes on the hue of the card in focus (or hovered).
 * Scrolling out releases the dots back into paint.
 */
function assemble(root: HTMLElement, cards: HTMLElement[], pin?: ScrollTrigger) {
  const horizontal = !!pin
  const pinEl = root.querySelector<HTMLElement>('[data-work-pin]')
  let enter = 0
  let leave = 0
  const enterTrigger = ScrollTrigger.create({
    trigger: root,
    start: 'top 85%',
    end: 'top 10%',
    onUpdate: (self) => (enter = self.progress),
  })
  // Release once the cards are done. With a pin, the section's own bottom doesn't include
  // the pinned scroll distance, so measure from the end of the pin instead.
  const leaveTrigger = ScrollTrigger.create({
    ...(pin
      ? { start: () => pin.end, end: () => pin.end + window.innerHeight * 0.65 }
      : { trigger: root, start: 'bottom 70%', end: 'bottom 5%' }),
    onUpdate: (self) => (leave = self.progress),
  })

  let bound: Field | null = null
  const last = new Map<HTMLElement, number>()
  // Each card's hue (set on its cover as --h): the paint takes on the project in focus.
  const hues = cards.map((card) => {
    const h = parseFloat(card.querySelector<HTMLElement>('.work-cover')?.style.getPropertyValue('--h') || '')
    return Number.isFinite(h) ? h : null
  })
  let hovered = -1
  const hoverOff = cards.map((card, i) => {
    const on = () => (hovered = i)
    const off = () => hovered === i && (hovered = -1)
    card.addEventListener('pointerenter', on)
    card.addEventListener('pointerleave', off)
    return () => {
      card.removeEventListener('pointerenter', on)
      card.removeEventListener('pointerleave', off)
    }
  })
  let tinted: number | null = null
  const tick = () => {
    const field = getField()
    if (field && field !== bound) {
      field.setTargets(cards)
      bound = field
    }
    // Landing from Process's stack (Process sets data-landed, 0→1): the dots wait until the
    // stack has folded flat into Work.
    const landing = root.dataset.landed
    let landed = landing == null ? 1 : gsap.utils.clamp(0, 1, (parseFloat(landing) - 0.92) / 0.08)
    // Pinned (desktop), the outline also waits until the section has come to rest at the top,
    // so it never rides in with the scroll.
    if (horizontal && pinEl) landed = Math.min(landed, gsap.utils.clamp(0, 1, 1 - pinEl.getBoundingClientRect().top / 24))
    const amount = enter * (1 - leave) * landed
    if (field) field.state.assemble = amount

    // Each card develops as it reaches the reading area, and never before the dots land.
    const w = window.innerWidth
    const h = window.innerHeight
    let focus = -1
    let best = Infinity
    cards.forEach((card, i) => {
      const r = card.getBoundingClientRect()
      const off = horizontal ? Math.abs(r.left + r.width / 2 - w / 2) : Math.abs(r.top + r.height / 2 - h / 2)
      if (off < best) {
        best = off
        focus = i
      }
    })
    if (hovered >= 0) focus = hovered
    // Only on a change, so another section (Process) can tint the field while this one is idle.
    const want = amount > 0.35 && focus >= 0 ? hues[focus] : null
    if (field && want !== tinted) {
      field.tint(want)
      tinted = want
    }

    for (const card of cards) {
      const r = card.getBoundingClientRect()
      const arrive = horizontal
        ? (w - r.left) / (w * 0.45)
        : (h - r.top) / (h * 0.55)
      const dev = gsap.utils.clamp(0, 1, Math.min(arrive, enter * 1.15))
      const rounded = Math.round(dev * 100) / 100
      if (last.get(card) === rounded) continue
      last.set(card, rounded)
      card.style.setProperty('--dev', String(rounded))
      card.classList.toggle('is-developed', rounded >= 1)
    }
  }
  gsap.ticker.add(tick)
  root.classList.add('is-assembling')

  return () => {
    gsap.ticker.remove(tick)
    hoverOff.forEach((fn) => fn())
    enterTrigger.kill()
    leaveTrigger.kill()
    root.classList.remove('is-assembling')
    for (const card of cards) {
      card.style.removeProperty('--dev')
      card.classList.remove('is-developed')
    }
    const field = getField()
    if (field) {
      field.setTargets([])
      field.tint(null)
    }
  }
}

/**
 * Selected work: pinned horizontal scroll on desktop, batched fades on mobile.
 * Card art gets containerAnimation parallax; the track skews with scroll velocity.
 */
export const work: Scene = (root, c) => {
  const pin = root.querySelector<HTMLElement>('[data-work-pin]')
  const track = root.querySelector<HTMLElement>('[data-work-track]')
  const cards = gsap.utils.toArray<HTMLElement>('[data-work-card]', root)
  if (!pin || !track || !cards.length) return

  if (c.reduce) return

  if (c.mobile) {
    const release = assemble(root, cards)
    gsap.set(cards, { opacity: 0, y: 60 }) // opacity, not autoAlpha: keep cards in the a11y tree
    ScrollTrigger.batch(cards, {
      start: 'top 88%',
      once: true,
      onEnter: (batch) =>
        gsap.to(batch, { opacity: 1, y: 0, duration: 1, stagger: 0.12, ease: 'paint' }),
    })
    return release
  }

  if (!c.desktop) return

  const skewTo = gsap.quickTo(track, 'skewX', { duration: 0.5, ease: 'power3.out' })

  const scrollTween = gsap.to(track, {
    x: () => -(track.scrollWidth - window.innerWidth),
    ease: 'none',
    scrollTrigger: {
      trigger: pin,
      start: 'top top',
      end: () => `+=${Math.max(1, track.scrollWidth - window.innerWidth)}`,
      scrub: 1,
      pin: true,
      anticipatePin: 1,
      invalidateOnRefresh: true,
      onUpdate: (self) => {
        skewTo(gsap.utils.clamp(-8, 8, self.getVelocity() / -300))
      },
    },
  })

  const release = assemble(root, cards, scrollTween.scrollTrigger)

  for (const card of cards) {
    const art = card.querySelector<HTMLElement>('[data-parallax]')
    if (!art) continue
    gsap.fromTo(
      art,
      { xPercent: -7 },
      {
        xPercent: 7,
        ease: 'none',
        scrollTrigger: {
          trigger: card,
          containerAnimation: scrollTween,
          start: 'left right',
          end: 'right left',
          scrub: true,
        },
      },
    )
  }

  if (!finePointer()) return release

  const cleanups: (() => void)[] = [release]
  for (const card of cards) {
    gsap.set(card, { transformPerspective: 1000 })
    const rotateXTo = gsap.quickTo(card, 'rotationX', { duration: 0.5, ease: 'power3.out' })
    const rotateYTo = gsap.quickTo(card, 'rotationY', { duration: 0.5, ease: 'power3.out' })

    const onMove = (event: PointerEvent) => {
      const r = card.getBoundingClientRect()
      const px = (event.clientX - r.left) / r.width - 0.5
      const py = (event.clientY - r.top) / r.height - 0.5
      rotateXTo(-py * 5)
      rotateYTo(px * 5)
    }
    const onLeave = () => {
      gsap.to(card, { rotationX: 0, rotationY: 0, duration: 0.9, ease: 'elastic.out(1, 0.5)' })
    }
    card.addEventListener('pointermove', onMove)
    card.addEventListener('pointerleave', onLeave)
    cleanups.push(() => {
      card.removeEventListener('pointermove', onMove)
      card.removeEventListener('pointerleave', onLeave)
    })
  }

  return () => cleanups.forEach((fn) => fn())
}
