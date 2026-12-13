import { gsap, Draggable, finePointer, type Scene } from '../core'
import { track } from '../../lib/analytics'

/**
 * 404: the sketch stroke crosses out the number, and the digits are toys. With a mouse they can
 * be thrown (Draggable + Inertia, kept in the hero) and spring home; on touch a tap makes a digit
 * jump. Reduced motion: nothing moves and the stroke is simply shown.
 */
export const notFound: Scene = (root, c) => {
  const stage = root.querySelector<HTMLElement>('[data-nf-stage]')
  const stroke = root.querySelector<SVGPathElement>('[data-nf-stroke]')
  const digits = gsap.utils.toArray<HTMLElement>('[data-nf-digit]', root)
  const hint = root.querySelector<HTMLElement>('[data-nf-hint]')
  if (!stage || !digits.length || c.reduce) return

  const cleanups: (() => void)[] = []

  // The ra mark turns slowly; dragging spins it, and it coasts back to the idle speed.
  const mark = root.querySelector<HTMLElement>('[data-nf-mark]')
  let markRaf = 0
  cleanups.push(() => cancelAnimationFrame(markRaf))
  if (mark) {
    let angle = 330
    let speed = 14 // degrees a second
    let grab: number | null = null
    let last = performance.now()
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      if (grab === null) {
        speed += (14 - speed) * Math.min(1, dt * 1.5)
        angle += speed * dt
      }
      mark.style.setProperty('--f', String(Math.round((((angle % 360) + 360) % 360) / 10) % 36))
      markRaf = requestAnimationFrame(frame)
    }
    markRaf = requestAnimationFrame(frame)
    let px = 0
    let pt = 0
    mark.addEventListener('pointerdown', (e) => {
      grab = e.clientX
      px = e.clientX
      pt = e.timeStamp
      mark.setPointerCapture(e.pointerId)
      played1()
    })
    mark.addEventListener('pointermove', (e) => {
      if (grab === null) return
      const dx = e.clientX - px
      angle -= dx * 0.8
      speed = (-dx * 0.8) / Math.max(0.008, (e.timeStamp - pt) / 1000)
      px = e.clientX
      pt = e.timeStamp
    })
    const release = () => {
      grab = null
    }
    mark.addEventListener('pointerup', release)
    mark.addEventListener('pointercancel', release)
  }


  let played = false
  const played1 = () => {
    if (played) return
    played = true
    track('not_found_played')
  }

  // Digits drop in, then the stroke scribbles across them.
  gsap.from(digits, { yPercent: 60, opacity: 0, rotate: () => gsap.utils.random(-14, 14), duration: 1.1, stagger: 0.09, ease: 'back.out(1.7)', delay: 0.1 })
  if (stroke) gsap.fromTo(stroke, { drawSVG: '0%' }, { drawSVG: '100%', duration: 0.9, ease: 'power2.inOut', delay: 0.85 })

  const goHome = (el: HTMLElement) =>
    gsap.to(el, { x: 0, y: 0, rotate: 0, delay: 0.5, duration: 1.2, ease: 'elastic.out(1, 0.5)' })

  if (finePointer()) {
    root.classList.add('is-throwable')
    const draggables = Draggable.create(digits, {
      bounds: root,
      inertia: true,
      edgeResistance: 0.7,
      zIndexBoost: true,
      onPress() {
        gsap.killTweensOf(this.target)
        played1()
      },
      onDrag() {
        gsap.set(this.target, { rotate: gsap.utils.clamp(-25, 25, this.deltaX * 1.5) })
      },
      onRelease() {
        if (!this.tween) goHome(this.target)
      },
      onThrowComplete() {
        goHome(this.target)
      },
    })
    cleanups.push(() => draggables.forEach((d) => d.kill()))
  } else {
    if (hint) hint.textContent = 'Go on, tap the numbers.'
    for (const el of digits) {
      const onTap = () => {
        played1()
        gsap
          .timeline()
          .to(el, { y: '-=40', rotate: gsap.utils.random(-20, 20), duration: 0.25, ease: 'power2.out' })
          .to(el, { y: 0, rotate: 0, duration: 0.9, ease: 'bounce.out' })
      }
      el.addEventListener('pointerdown', onTap)
      cleanups.push(() => el.removeEventListener('pointerdown', onTap))
    }
  }

  return () => {
    cleanups.forEach((fn) => fn())
    root.classList.remove('is-throwable')
  }
}
