import { ensureSoundtrack } from './audio'
import type { VoiceName } from './sound'
import { reduceMotion } from './core'
import { getField } from './gl/field'
import { createOrrery } from './orrery'

/**
 * The soundtrack's player: the header's play button opens a tape deck in a lightbox (a native
 * <dialog>, so focus, Escape and the backdrop come for free) and starts the music in the same
 * press. While open, its reels turn, the VU needle follows the output and each channel's lamp
 * shows its voice and flashes on every note. Closing it leaves the music playing.
 *
 * The Synth key slides a drawer of seven keys out from under the deck (D Lydian; A–J on a
 * keyboard). While the music plays the page is an instrument too: pills, project cards and the
 * nav each play one of those keys, and the key lights up in the drawer.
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
  const device = dialog.querySelector<HTMLElement>('.deck-device')
  const drawer = dialog.querySelector<HTMLElement>('[data-drawer]')
  const synthKey = dialog.querySelector<HTMLButtonElement>('[data-deck-synth]')
  const skeys = [...dialog.querySelectorAll<HTMLButtonElement>('[data-skey]')]
  const KEYMAP = 'asdfghj'
  const leds = new Map<VoiceName, HTMLElement>()
  const channelButtons = [...dialog.querySelectorAll<HTMLButtonElement>('[data-channel]')]
  dialog.querySelectorAll<HTMLElement>('[data-lamp]').forEach((li) => leds.set(li.dataset.lamp as VoiceName, li))
  const rows = new Map(channelButtons.map((b) => [b.dataset.channel as VoiceName, b]))
  // The synth plays every lit voice; at least one stays lit.
  const chosen = (): VoiceName[] =>
    channelButtons.filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.channel as VoiceName)
  channelButtons.forEach((b) =>
    b.addEventListener('click', () => {
      const on = b.getAttribute('aria-pressed') === 'true'
      if (on && chosen().length === 1) return
      b.setAttribute('aria-pressed', String(!on))
      if (!on && music.playing) strike(0)
    }),
  )
  const flash: Record<VoiceName, number> = { piano: 0, glass: 0, cello: 0, choir: 0 }

  const music = ensureSoundtrack()
  const orreryCanvas = dialog.querySelector<HTMLCanvasElement>('[data-orrery]')
  const orrery = orreryCanvas
    ? createOrrery(orreryCanvas, dialog.querySelector<HTMLElement>('[data-orrery-read]'), music)
    : null
  music.onNote((voice) => (flash[voice] = 1))

  // One key, sounded and shown: from the drawer, the keyboard or the page.
  const rec = dialog.querySelector<HTMLButtonElement>('[data-rec]')
  const recLabel = dialog.querySelector<HTMLElement>('[data-rec-label]')
  const clear = dialog.querySelector<HTMLButtonElement>('[data-clear]')
  const status = dialog.querySelector<HTMLElement>('[data-added]')
  const say = (text: string) => status && (status.textContent = text)
  const showRec = () => {
    const on = music.recording
    rec?.setAttribute('aria-pressed', String(on))
    if (recLabel) recLabel.textContent = on ? 'Stop and loop it' : 'Record a loop'
    const takes = new Set(music.loops().filter((l) => l.user).map((l) => l.take)).size
    if (clear) clear.hidden = !takes
  }
  const endTake = () => {
    if (!music.recording) return
    const kept = music.endTake()
    showRec()
    const takes = new Set(music.loops().filter((l) => l.user).map((l) => l.take)).size
    say(
      kept
        ? `Looping: ${takes} ${takes === 1 ? 'loop' : 'loops'} of yours. Record another to layer it.`
        : 'Nothing played, nothing kept. Try again with the synth keys.',
    )
  }
  rec?.addEventListener('click', async () => {
    if (music.recording) return endTake()
    if (!music.playing) await start()
    setSynth(true)
    music.beginTake()
    showRec()
    say('Recording… play the keys (A–J), then press again to loop it.')
  })
  clear?.addEventListener('click', () => {
    music.clearAdded()
    showRec()
    say('Cleared. Play a phrase on the synth; it loops when you stop.')
  })
  dialog.addEventListener('close', endTake)

  const strike = (i: number) => {
    if (!music.playing) return
    music.play(i, chosen())
    // Recording: the note joins the take, at the moment it was played.
    if (music.recording && dialog.open) music.addLoop(i, chosen())
    const key = skeys[((i % skeys.length) + skeys.length) % skeys.length]
    if (key) {
      key.classList.add('is-down')
      window.setTimeout(() => key.classList.remove('is-down'), 160)
    }
    // Each note stirs the paint behind the deck a little.
    const field = getField()
    if (field) field.state.vel = Math.max(-1.5, Math.min(1.5, field.state.vel + (i % 2 ? 0.35 : -0.35)))
  }
  const setSynth = (on: boolean) => {
    device?.classList.toggle('is-synth', on)
    synthKey?.setAttribute('aria-pressed', String(on))
    if (drawer) drawer.inert = !on
  }
  skeys.forEach((key, i) =>
    key.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      if (!music.playing) void start()
      strike(i)
    }),
  )
  skeys.forEach((key, i) =>
    key.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      e.preventDefault()
      strike(i)
    }),
  )
  dialog.addEventListener('keydown', (e) => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || !device?.classList.contains('is-synth')) return
    const i = KEYMAP.indexOf(e.key.toLowerCase())
    if (i < 0 || (e.target as Element).closest('[role="slider"]')) return
    e.preventDefault()
    strike(i)
  })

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
      rows.get(voice)?.style.setProperty('--hit', Math.min(1, flash[voice]).toFixed(3))
    }
    orrery?.draw(dt)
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
    if (target?.closest('[data-deck-synth]')) return setSynth(!device?.classList.contains('is-synth'))
    if (!music.playing || dialog.contains(target)) return
    // The page as an instrument: its own items, its own notes.
    const pill = target?.closest('.skill-pills li')
    if (pill) return strike([...document.querySelectorAll('.skill-pills li')].indexOf(pill))
    if (event instanceof MouseEvent) music.pluck(event.clientX / window.innerWidth)
  })
  // Project cards answer a hover with a note of their own.
  let lastCard: Element | null = null
  document.addEventListener('pointerover', (event) => {
    if (!music.playing || event.pointerType === 'touch') return
    const card = (event.target as Element | null)?.closest('[data-work-card], .nav a')
    if (!card || card === lastCard) return
    lastCard = card
    strike([...document.querySelectorAll('[data-work-card], .nav a')].indexOf(card) + 2)
  })

  // The volume knob: drag up and down, or arrow keys.
  if (knob) {
    const show = () => {
      const v = music.volume
      knob.style.setProperty('--turn', `${(-135 + v * 270).toFixed(1)}deg`)
      knob.setAttribute('aria-valuetext', `${Math.round(v * 100)}%`)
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
