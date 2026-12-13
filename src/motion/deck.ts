import { ensureSoundtrack } from './audio'
import type { VoiceName } from './sound'
import { reduceMotion } from './core'

/**
 * The soundtrack's player: the header's play button opens a tape deck in a lightbox (a native
 * <dialog>, so focus, Escape and the backdrop come for free) and starts the music in the same
 * press. While open, its reels turn, the VU needle follows the output and each channel's lamp
 * shows its voice and flashes on every note. Closing it leaves the music playing.
 *
 * While the music plays, the page itself is an instrument: skill pills, project cards and the
 * nav each sound a note of their own.
 */
export function setupDeck(track: (event: string, props?: Record<string, unknown>) => void) {
  const dialog = document.querySelector<HTMLDialogElement>('[data-deck]')
  if (!dialog) return
  const reels = [...dialog.querySelectorAll<SVGElement>('[data-reel]')]
  const needle = dialog.querySelector<SVGLineElement>('[data-needle]')
  const counter = dialog.querySelector<HTMLElement>('[data-counter]')
  const play = dialog.querySelector<HTMLButtonElement>('[data-deck-play]')
  const stop = dialog.querySelector<HTMLButtonElement>('[data-deck-stop]')
  const knob = dialog.querySelector<HTMLElement>('[data-knob-volume]')
  const leds = new Map<VoiceName, HTMLElement>()
  dialog.querySelectorAll<HTMLElement>('[data-channel]').forEach((li) => leds.set(li.dataset.channel as VoiceName, li))
  const flash: Record<VoiceName, number> = { piano: 0, glass: 0, cello: 0, choir: 0 }

  const music = ensureSoundtrack()
  music.onNote((voice) => (flash[voice] = 1))

  const sync = () => {
    const on = music.playing
    document.documentElement.dataset.sound = on ? 'on' : 'off'
    play?.setAttribute('aria-pressed', String(on))
    stop?.setAttribute('aria-pressed', String(!on))
    for (const b of document.querySelectorAll('[data-sound-toggle]')) {
      b.setAttribute('aria-label', on ? 'Open the soundtrack player (playing)' : 'Open the soundtrack player')
    }
  }
  const start = () => music.start().then(sync)
  const halt = () => {
    music.stop()
    sync()
  }

  // ── The deck, animated while it's open ──
  let raf = 0
  let angle = 0
  let last = 0
  let needleAt = 0
  const still = reduceMotion()
  const frame = (now: number) => {
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0
    last = now
    const level = music.playing ? music.level() : 0
    // Reels: a steady play speed, a touch faster on loud passages.
    if (!still && music.playing) angle = (angle + dt * (110 + level * 140)) % 360
    reels.forEach((r, i) => (r.style.transform = `rotate(${(i ? angle * 1.35 : angle).toFixed(1)}deg)`))
    // The needle has a little weight to it.
    needleAt += (level - needleAt) * Math.min(1, dt * 9)
    needle?.setAttribute('transform', `rotate(${(-48 + needleAt * 96).toFixed(1)} 60 64)`)
    if (counter) counter.textContent = String(Math.floor(music.elapsed()) % 1000).padStart(3, '0')
    const mix = music.mix()
    for (const [voice, li] of leds) {
      flash[voice] *= Math.pow(0.04, dt)
      li.style.setProperty('--on', Math.min(1, mix[voice] * 0.55 + flash[voice] * 0.6).toFixed(3))
    }
    raf = requestAnimationFrame(frame)
  }

  const open = () => {
    if (!dialog.open) dialog.showModal()
    last = 0
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(frame)
    if (!music.playing) start()
    track('sound_opened', { playing: music.playing })
  }
  const close = () => dialog.close()
  dialog.addEventListener('close', () => cancelAnimationFrame(raf))
  // A press on the backdrop (the dialog element itself, outside the face) closes it.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close()
  })

  document.addEventListener('click', (event) => {
    const target = event.target as Element | null
    if (target?.closest('[data-sound-toggle]')) return open()
    if (target?.closest('[data-deck-close]')) return close()
    if (target?.closest('[data-deck-play]')) return void start()
    if (target?.closest('[data-deck-stop]')) return halt()
    if (!music.playing || dialog.contains(target)) return
    // The page as an instrument: its own items, its own notes.
    const pill = target?.closest('.skill-pills li')
    if (pill) {
      const all = [...document.querySelectorAll('.skill-pills li')]
      return music.pluck((all.indexOf(pill) % 12) / 12)
    }
    if (event instanceof MouseEvent) music.pluck(event.clientX / window.innerWidth)
  })
  // Project cards answer a hover with a note of their own.
  let lastCard: Element | null = null
  document.addEventListener('pointerover', (event) => {
    if (!music.playing || event.pointerType === 'touch') return
    const card = (event.target as Element | null)?.closest('[data-work-card], .nav a')
    if (!card || card === lastCard) return
    lastCard = card
    const cards = [...document.querySelectorAll('[data-work-card], .nav a')]
    music.pluck(0.25 + ((cards.indexOf(card) * 0.17) % 0.75))
  })

  // The volume knob: drag up and down, or arrow keys.
  if (knob) {
    const show = () => {
      const v = music.volume
      knob.style.setProperty('--turn', `${(-135 + v * 270).toFixed(1)}deg`)
      knob.setAttribute('aria-valuenow', String(Math.round(v * 100)))
    }
    show()
    let drag: { y: number; v: number } | null = null
    knob.addEventListener('pointerdown', (e) => {
      drag = { y: e.clientY, v: music.volume }
      knob.setPointerCapture(e.pointerId)
    })
    knob.addEventListener('pointermove', (e) => {
      if (!drag) return
      music.volume = drag.v + (drag.y - e.clientY) / 160
      show()
    })
    knob.addEventListener('pointerup', () => (drag = null))
    knob.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 0.05 : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -0.05 : 0
      if (!step) return
      e.preventDefault()
      music.volume += step
      show()
    })
  }

  // Page swaps re-render the header: keep it in step.
  document.addEventListener('astro:after-swap', sync)
  sync()
}
