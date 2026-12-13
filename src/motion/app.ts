import {
  gsap,
  ScrollTrigger,
  ScrollSmoother,
  conditions,
  reduceMotion,
  finePointer,
  type Conditions,
  type Scene,
} from './core'
import { createField, getField } from './gl/field'
import { ensureSoundtrack, soundtrack } from './audio'
import { hero } from './scenes/hero'
import { process } from './scenes/process'
import { work } from './scenes/work'
import { stack } from './scenes/stack'
import { notFound } from './scenes/notFound'
import { timeline } from './scenes/timeline'
import { contact } from './scenes/contact'
import { split } from './scenes/split'
import { magnetic } from './scenes/magnetic'
import { initAnalytics, pageview, trackPage, cleanupAnalytics, track } from '../lib/analytics'

type PageScene = { selector: string; run: Scene }

const pageScenes: PageScene[] = [
  { selector: '.hero', run: hero },
  { selector: '.process', run: process },
  { selector: '.work', run: work },
  { selector: '.stack', run: stack },
  { selector: '.not-found', run: notFound },
  { selector: '.timeline', run: timeline },
  { selector: '.contact', run: contact },
]

const glIntensity: Record<string, number> = {
  hero: 0.95,
  process: 0.8,
  work: 0.5,
  // Past the hero the paint stays present: it's the site's through-line, not a hero effect.
  stack: 0.7,
  experience: 0.65,
  contact: 0.9,
  page: 0.72,
}

let booted = false
let mm: ReturnType<typeof gsap.matchMedia> | null = null
let smoother: ScrollSmoother | null = null
let pendingEnter = false

/** Runs once for the life of the document (the layout persists across page swaps). */
export function boot() {
  if (booted) return
  booted = true

  initAnalytics()
  setupThemeToggle()
  setupSound()
  setupCursor()
  setupRouter()

  if (document.fonts?.ready) {
    document.fonts.ready.then(() => ScrollTrigger.refresh())
  }

  // WebGL is the expensive part: create it after first paint, never under reduced motion.
  const startField = () => {
    if (reduceMotion()) return
    const host = document.getElementById('gl')
    if (!host) return
    const field = createField(host)
    if (!field) return
    const theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
    field.setTheme(theme)
    field.setQuiet(QUIET_TEXT)
    field.state.intensity = document.querySelector('.hero') ? 0.95 : 0.55
  }
  if ('requestIdleCallback' in window) {
    requestIdleCallback(startField, { timeout: 1800 })
  } else {
    setTimeout(startField, 350)
  }
}

function setupPage() {
  mm = gsap.matchMedia()

  mm.add(conditions, (ctx) => {
    const c = ctx.conditions as unknown as Conditions
    const cleanups: (() => void)[] = []

    if (c.reduce) {
      document.documentElement.classList.remove('js-motion')
    } else {
      document.documentElement.classList.add('js-motion')
      smoother = ScrollSmoother.create({
        wrapper: '#smooth-wrapper',
        content: '#smooth-content',
        smooth: 1.1,
        effects: true,
        smoothTouch: 0.1,
      })
      cleanups.push(() => {
        smoother?.kill()
        smoother = null
      })
    }

    for (const { selector, run } of pageScenes) {
      const root = document.querySelector<HTMLElement>(selector)
      if (!root) continue
      const cleanup = run(root, c)
      if (cleanup) cleanups.push(cleanup)
    }

    const splitCleanup = split(document.body, c)
    if (splitCleanup) cleanups.push(splitCleanup)

    cleanups.push(setupHeaderHide())

    if (!c.reduce) {
      const magneticCleanup = magnetic(document.body, c)
      if (magneticCleanup) cleanups.push(magneticCleanup)

      cleanups.push(setupGlPresets())
      cleanups.push(setupVelocity())
      cleanups.push(setupHashLinks())
    }

    return () => {
      for (const fn of cleanups) fn()
    }
  })

  pageview()
  trackPage()
  ScrollTrigger.refresh()

  const hash = decodeURIComponent(window.location.hash.slice(1))
  if (hash) {
    const target = document.getElementById(hash)
    const jump = () => {
      if (!target) return
      if (smoother) smoother.scrollTo(target, false, 'top top')
      else target.scrollIntoView()
    }
    requestAnimationFrame(() => {
      ScrollTrigger.refresh()
      jump()
    })
    // Pins above the target (Process, Work) keep measuring for a moment after load (fonts, the
    // sketch's own layout), which moves the target. With scroll anchoring off, nothing follows
    // it, so jump again on each refresh until the reader takes over or it settles.
    // Never inside the refresh itself (ScrollTrigger is restoring scroll then): just after it.
    let timer = 0
    const later = () => {
      clearTimeout(timer)
      timer = window.setTimeout(jump, 120)
    }
    const stop = () => {
      clearTimeout(timer)
      ScrollTrigger.removeEventListener('refresh', later)
      for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const) window.removeEventListener(type, stop)
    }
    ScrollTrigger.addEventListener('refresh', later)
    for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const) window.addEventListener(type, stop, { once: true, passive: true })
    setTimeout(stop, 4000)
  }
}

function teardownPage() {
  mm?.revert()
  mm = null
  smoother = null
  ScrollTrigger.getAll().forEach((trigger) => trigger.kill())
  cleanupAnalytics()
}

/**
 * Slide the header away while scrolling down; bring it back on any scroll up or keyboard focus.
 * Away from the top it also gets a frosted backdrop (.is-scrolled).
 */
function setupHeaderHide() {
  const header = document.querySelector<HTMLElement>('.site-header')
  if (!header) return () => {}
  // One movement at a time. Scrolling down from the top, the full-width header just slides away;
  // it becomes the frosted pill (.is-scrolled) only once it's out of sight, so scrolling back up
  // brings the pill straight down with no shape change on screen. Near the top it's full width.
  const TOP = 120
  const SLIDE_MS = 450 // matches the header's transform transition
  let morphTimer = 0
  const isHidden = () => header.classList.contains('is-hidden')
  const setHidden = (hidden: boolean) => header.classList.toggle('is-hidden', hidden)
  const setScrolled = (scrolled: boolean) => header.classList.toggle('is-scrolled', scrolled)

  const show = () => {
    window.clearTimeout(morphTimer)
    setScrolled(true)
    setHidden(false)
  }

  const trigger = ScrollTrigger.create({
    start: 0,
    end: 'max',
    onUpdate: (self) => {
      if (self.scroll() < TOP) {
        window.clearTimeout(morphTimer)
        setHidden(false)
        setScrolled(false)
        return
      }
      if (header.contains(document.activeElement) || self.direction === -1) return show()
      if (!isHidden()) {
        setHidden(true)
        window.clearTimeout(morphTimer)
        morphTimer = window.setTimeout(() => {
          if (isHidden()) setScrolled(true)
        }, SLIDE_MS)
      }
    },
  })
  const onFocus = () => {
    if (window.scrollY >= TOP) show()
    else setHidden(false)
  }
  header.addEventListener('focusin', onFocus)

  return () => {
    trigger.kill()
    window.clearTimeout(morphTimer)
    header.removeEventListener('focusin', onFocus)
    setHidden(false)
    setScrolled(false)
  }
}

function setupGlPresets() {
  const triggers: ScrollTrigger[] = []
  for (const el of document.querySelectorAll<HTMLElement>('[data-gl]')) {
    triggers.push(
      ScrollTrigger.create({
        trigger: el,
        start: 'top 55%',
        end: 'bottom 45%',
        onToggle: (self) => {
          if (!self.isActive) return
          const field = getField()
          if (!field) return
          gsap.to(field.state, {
            intensity: glIntensity[el.dataset.gl || ''] ?? 0.55,
            duration: 0.9,
            ease: 'power2.out',
            overwrite: true,
          })
        },
      }),
    )
  }
  return () => triggers.forEach((trigger) => trigger.kill())
}

function setupVelocity() {
  const trigger = ScrollTrigger.create({
    onUpdate: (self) => {
      const field = getField()
      if (!field) return
      field.state.vel = gsap.utils.clamp(-1.5, 1.5, self.getVelocity() / 2500)
      soundtrack()?.nudge(Math.min(1, Math.abs(self.getVelocity()) / 4000))
    },
  })
  const decay = () => {
    const field = getField()
    if (field) field.state.vel *= 0.92
  }
  gsap.ticker.add(decay)
  return () => {
    trigger.kill()
    gsap.ticker.remove(decay)
  }
}

function setupHashLinks() {
  const onClick = (event: MouseEvent) => {
    const anchor = (event.target as Element | null)?.closest<HTMLAnchorElement>('a[href*="#"]')
    if (!anchor || anchor.classList.contains('skip-link')) return
    const url = new URL(anchor.href, window.location.href)
    if (url.pathname !== window.location.pathname || url.search !== window.location.search) return
    if (!url.hash || url.hash === '#') return
    const target = document.getElementById(decodeURIComponent(url.hash.slice(1)))
    if (!target) return
    event.preventDefault()
    // Astro's ClientRouter also handles same-page hash links (with a native jump) and its
    // listener runs first in the bubble phase. That jump desyncs ScrollSmoother from the native
    // scroll, so pinned scenes (Process, Work) stop pinning. Claim the click here instead.
    event.stopPropagation()
    if (smoother) smoother.scrollTo(target, true, 'top top')
    else target.scrollIntoView()
    history.pushState(null, '', url.hash)
  }
  // Capture phase, so this runs before the router's bubble-phase listener.
  document.addEventListener('click', onClick, true)
  return () => document.removeEventListener('click', onClick, true)
}

function setupSound() {
  const set = (on: boolean) => {
    document.documentElement.dataset.sound = on ? 'on' : 'off'
    for (const b of document.querySelectorAll('[data-sound-toggle]')) {
      b.setAttribute('aria-pressed', String(on))
      b.setAttribute('aria-label', on ? "Stop the site's soundtrack" : "Play the site's generative soundtrack")
    }
  }
  document.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest('[data-sound-toggle]')
    const playing = soundtrack()
    if (!button) {
      // While it plays, a press anywhere adds a note, pitched by where it lands.
      if (playing && event instanceof PointerEvent) playing.pluck(event.clientX / window.innerWidth)
      return
    }
    const track_ = ensureSoundtrack()
    if (track_.playing) {
      track_.stop()
      set(false)
    } else {
      track_.start().then(() => set(track_.playing))
      set(true)
    }
    track('sound_toggled', { on: !playing })
  })
  // Page swaps re-render the header: keep its button in step.
  document.addEventListener('astro:after-swap', () => set(!!soundtrack()))
}

function setupThemeToggle() {
  document.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest('[data-theme-toggle]')
    if (!button) return
    const root = document.documentElement
    const next = root.dataset.theme === 'light' ? 'dark' : 'light'
    root.dataset.theme = next
    try {
      localStorage.setItem('theme', next)
    } catch {
      // Storage can be blocked; the theme still changes for this page.
    }
    getField()?.setTheme(next)
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', next === 'light' ? '#f1eee6' : '#0a0a0b')
    track('theme_toggled', { theme: next })
  })
}

/** Body copy that sits directly on the WebGL field: the field keeps it readable (see setQuiet). */
const QUIET_TEXT = '.lede, .prose-lg, .cs-section, .tl-body, .tl-note, .stack-group, .hero-role'

function setupCursor() {
  const cursor = document.querySelector<HTMLElement>('.cursor')
  if (!cursor || !finePointer() || reduceMotion()) return

  const xTo = gsap.quickTo(cursor, 'x', { duration: 0.35, ease: 'power3.out' })
  const yTo = gsap.quickTo(cursor, 'y', { duration: 0.35, ease: 'power3.out' })
  let shown = false

  const onMove = (event: PointerEvent) => {
    if (!shown) {
      shown = true
      gsap.to(cursor, { opacity: 1, duration: 0.3 })
    }
    xTo(event.clientX)
    yTo(event.clientY)
  }
  const onOver = (event: PointerEvent) => {
    const target = event.target as Element | null
    const active = !!target?.closest('a, button, [data-magnetic], [data-throw-list] li')
    gsap.to(cursor, { scale: active ? 2.8 : 1, duration: 0.35, ease: 'power3.out' })
  }
  const onLeave = () => {
    shown = false
    gsap.to(cursor, { opacity: 0, duration: 0.3 })
  }

  window.addEventListener('pointermove', onMove, { passive: true })
  document.addEventListener('pointerover', onOver, { passive: true })
  document.documentElement.addEventListener('pointerleave', onLeave)
}

/**
 * After a deploy, an open tab would client-side navigate into a page whose bundle differs from
 * the one already running, and both copies would drive ScrollSmoother and the pins at once.
 * When the incoming page comes from a different build, do a full page load instead.
 */
function reloadIfNewBuild(event: Event) {
  const e = event as Event & { newDocument?: Document; to?: URL; navigationType?: string }
  const next = e.newDocument?.querySelector<HTMLMetaElement>('meta[name="build-id"]')?.content
  if (!next || next === __BUILD_ID__ || !e.to) return
  if (e.navigationType === 'traverse') location.replace(e.to.href)
  else location.assign(e.to.href)
  // Never settle, so the router doesn't swap in the new page before the full load takes over.
  return new Promise<never>(() => {})
}

function setupRouter() {
  document.addEventListener('astro:before-preparation', (event) => {
    // Runs regardless of motion settings, so reduced-motion visitors get the same protection.
    const guarded = event as Event & { loader?: () => Promise<void> }
    if (guarded.loader) {
      const load = guarded.loader
      guarded.loader = async () => {
        await load()
        await reloadIfNewBuild(event)
      }
    }
    if (reduceMotion()) return
    const withLoader = event as Event & { loader?: () => Promise<void> }
    if (!withLoader.loader) return
    pendingEnter = true
    const original = withLoader.loader
    withLoader.loader = async () => {
      await exitTransition()
      await original()
    }
  })

  document.addEventListener('astro:before-swap', (event) => {
    teardownPage()
    // The router replaces <html>'s attributes with the incoming page's, which never has the
    // runtime state: the chosen theme (set by the inline head script on first load only),
    // .has-gl (the persisted WebGL field) and .js-motion. Carry them over before the swap
    // so light mode keeps its text colours and nothing flashes.
    const { newDocument } = event as Event & { newDocument: Document }
    const current = document.documentElement
    const next = newDocument.documentElement
    if (current.dataset.theme) next.dataset.theme = current.dataset.theme
    else delete next.dataset.theme
    for (const cls of ['has-gl', 'js-motion']) {
      next.classList.toggle(cls, current.classList.contains(cls))
    }
    const meta = newDocument.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', current.dataset.theme === 'light' ? '#f1eee6' : '#0a0a0b')
  })

  document.addEventListener('astro:page-load', () => {
    setupPage()
    if (pendingEnter) {
      pendingEnter = false
      enterTransition()
    }
  })
}

function transitionSpans() {
  return gsap.utils.toArray<HTMLElement>('#transition span')
}

async function exitTransition() {
  const spans = transitionSpans()
  if (!spans.length) return
  gsap.killTweensOf(spans)
  gsap.set(spans, { transformOrigin: 'bottom' })
  await gsap.to(spans, { scaleY: 1, duration: 0.55, stagger: 0.05, ease: 'snap' })
}

function enterTransition() {
  const spans = transitionSpans()
  if (!spans.length) return
  gsap.killTweensOf(spans)
  gsap.set(spans, { transformOrigin: 'top', scaleY: 1 })
  gsap.to(spans, { scaleY: 0, duration: 0.7, stagger: 0.05, ease: 'snap', delay: 0.05 })
}
