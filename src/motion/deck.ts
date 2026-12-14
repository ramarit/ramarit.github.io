import { ensureSoundtrack } from './audio'
import { motorHz, type Control, type VoiceName } from './sound'
import { reduceMotion } from './core'
import { getField } from './gl/field'
import { createOrrery } from './orrery'

/**
 * The soundtrack's player: the header's play button opens a tape deck in a lightbox (a native
 * <dialog>, so focus, Escape and the backdrop come for free) and starts the music in the same
 * press. While open, its reels turn, the VU needle follows the output and each channel's lamp
 * shows its voice and flashes on every note. Closing it leaves the music playing.
 *
 * Under the deck, a modular rack: the four voices patched into a mixer, and the mix through
 * Tape, Tremolo and Space to Out, every knob live. The Synth key brings out the synth beside it:
 * two octaves of keys (D Lydian; Z–M for the low one, A–J above it). While the music plays the page is an instrument too: pills, project cards and the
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
  const packs = [...dialog.querySelectorAll<SVGCircleElement>('[data-pack]')]
  const strip = dialog.querySelector<SVGPathElement>('[data-tape-strip]')
  const synthUnit = dialog.querySelector<HTMLElement>('[data-synth-unit]')
  const synthKey = dialog.querySelector<HTMLButtonElement>('[data-deck-synth]')
  const skeys = [...dialog.querySelectorAll<HTMLButtonElement>('[data-skey]')]
  // Keys 0..6 are the low octave (steps -7..-1), 7..13 the synth's own (steps 0..6, as before).
  const KEYMAP = 'zxcvbnmasdfghj'
  const LOW = 7
  const roomy = window.matchMedia('(min-width: 1000px) and (min-aspect-ratio: 4/3)')
  const leds = new Map<VoiceName, HTMLElement>()
  const channelButtons = [...dialog.querySelectorAll<HTMLButtonElement>('[data-channel]')]
  dialog.querySelectorAll<HTMLElement>('[data-lamp]').forEach((li) => leds.set(li.dataset.lamp as VoiceName, li))
  // Each voice's rows (one per synth body: wide and phone).
  const rows = (v: VoiceName) => channelButtons.filter((b) => b.dataset.channel === v)
  // The synth plays one voice at a time, so every loop recorded from it is one instrument.
  const chosen = (): VoiceName[] => [
    ...new Set(channelButtons.filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.channel as VoiceName)),
  ]
  channelButtons.forEach((b) =>
    b.addEventListener('click', () => {
      if (b.getAttribute('aria-pressed') === 'true') return
      channelButtons.forEach((o) => o.setAttribute('aria-pressed', String(o.dataset.channel === b.dataset.channel)))
      if (music.playing) strike(0)
    }),
  )
  const flash: Record<VoiceName, number> = { piano: 0, vibes: 0, cello: 0, choir: 0 }

  const music = ensureSoundtrack()
  const orreryCanvas = dialog.querySelector<HTMLCanvasElement>('[data-orrery]')
  const orrery = orreryCanvas
    ? createOrrery(orreryCanvas, dialog.querySelector<HTMLElement>('[data-orrery-read]'), music)
    : null
  music.onNote((voice) => (flash[voice] = 1))

  // One key, sounded and shown: from the drawer, the keyboard or the page.
  const rec = dialog.querySelector<HTMLButtonElement>('[data-deck-rec]')
  const clear = dialog.querySelector<HTMLButtonElement>('[data-clear]')
  const status = dialog.querySelector<HTMLElement>('[data-added]')
  const say = (text: string) => status && (status.textContent = text)
  const showRec = () => {
    const on = music.recording
    rec?.setAttribute('aria-pressed', String(on))
    rec?.setAttribute('aria-label', on ? 'Stop recording and loop it' : 'Record a loop')
    // One button: clear everything, or (once cleared) bring the score's loops back.
    if (clear) clear.textContent = music.cleared ? 'Bring back the loops' : 'Clear all loops'
  }
  const endTake = () => {
    if (!music.recording) return
    const kept = music.endTake()
    showRec()
    const takes = new Set(music.loops().filter((l) => l.user).map((l) => l.take)).size
    say(
      kept
        ? `Looping: ${takes} ${takes === 1 ? 'loop' : 'loops'} of yours. Record another to layer it.`
        : 'Nothing played, nothing kept. Press Rec and play the synth keys.',
    )
  }
  rec?.addEventListener('click', async () => {
    if (music.recording) return endTake()
    if (!music.playing) await start()
    setSynth(true, true)
    music.beginTake()
    showRec()
    say('Recording… play the synth (or A–J), then press Rec again to loop it.')
  })
  clear?.addEventListener('click', () => {
    if (music.cleared) {
      music.restore()
      say('The loops are back. Press Rec to layer your own over them.')
    } else {
      music.clearAll()
      say('Silence. Press Rec, play a phrase on the synth, press Rec again: it loops.')
    }
    showRec()
  })
  showRec()
  dialog.addEventListener('close', endTake)

  // The modular rack. Every knob is one of the engine's controls (0..1, 0.5 as tuned): drag up
  // and down, the wheel, or arrow keys; a double-click puts it back.
  const WORDS: Record<Control, [string, string]> = {
    bed: ['Quieter', 'Louder'],
    wow: ['Steady', 'Wobbly'],
    drive: ['Clean', 'Driven'],
    rate: ['Slow', 'Fast'],
    depth: ['Shallow', 'Deep'],
    size: ['Dry', 'Vast'],
    echo: ['Less echo', 'More echo'],
    piano: ['Quieter', 'Louder'],
    vibes: ['Quieter', 'Louder'],
    cello: ['Quieter', 'Louder'],
    choir: ['Quieter', 'Louder'],
  }
  const VOICES: VoiceName[] = ['piano', 'vibes', 'cello', 'choir']
  const modLed = (id: string) => dialog.querySelector<HTMLElement>(`[data-mod-led="${id}"]`)
  const ledVoice = new Map(VOICES.map((v) => [v, [modLed(v), modLed(`mix-${v}`)]]))
  const ledTape = modLed('tape0')
  const ledTrem = modLed('tremolo0')
  const ledSpace = modLed('space0')
  const ledOut = [0, 1, 2, 3].map((k) => modLed(`out${k}`))
  dialog.querySelectorAll<HTMLElement>('[data-mod-knob]').forEach((el) => {
    const name = el.dataset.modKnob as Control
    if (!(name in WORDS)) return
    const [lo, hi] = WORDS[name]
    const show = () => {
      const v = music.controls[name]
      el.style.setProperty('--turn', `${(-135 + v * 270).toFixed(1)}deg`)
      el.setAttribute('aria-valuenow', String(Math.round(v * 100)))
      el.setAttribute(
        'aria-valuetext',
        Math.abs(v - 0.5) < 0.01 ? 'As tuned' : v < 0.01 && (name === 'bed' || VOICES.includes(name as VoiceName)) ? 'Off' : `${v < 0.5 ? lo : hi}, ${Math.round(Math.abs(v - 0.5) * 200)}%`,
      )
    }
    const set = (v: number) => {
      music.setControl(name, v)
      show()
    }
    show()
    let drag: { y: number; v: number } | null = null
    el.addEventListener('keydown', () => delete el.dataset.pointer)
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      el.focus()
      el.dataset.pointer = ''
      drag = { y: e.clientY, v: music.controls[name] }
      el.setPointerCapture(e.pointerId)
    })
    el.addEventListener('pointermove', (e) => drag && set(drag.v + (drag.y - e.clientY) / 160))
    el.addEventListener('pointerup', () => (drag = null))
    el.addEventListener('dblclick', () => set(0.5))
    let wheel = 0
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        wheel += e.deltaY
        if (Math.abs(wheel) < 40) return
        set(music.controls[name] - Math.sign(wheel) * 0.04)
        wheel = 0
      },
      { passive: false },
    )
    el.addEventListener('keydown', (e) => {
      const by = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 0.05 : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -0.05 : 0
      if (!by) return
      e.preventDefault()
      set(music.controls[name] + by)
    })
  })
  // Each note runs down the patch: along its voice's cable into the mixer, then cable by cable
  // through the effects to Out. At most a few a second, so a busy passage doesn't strobe.
  const voiceCables = new Map(VOICES.map((v) => [v, dialog.querySelector<SVGPathElement>(`[data-cable-voice="${v}"]`)]))
  const chain = [...dialog.querySelectorAll<SVGPathElement>('[data-cable-chain]')]
  const lastPulse: Record<VoiceName | 'chain', number> = { piano: 0, vibes: 0, cello: 0, choir: 0, chain: 0 }
  const vflash: Record<VoiceName, number> = { piano: 0, vibes: 0, cello: 0, choir: 0 }
  const pulse = (c: SVGPathElement | null, delay: number) =>
    c?.animate(
      [
        { strokeDashoffset: 9, opacity: 1 },
        { strokeDashoffset: -100, opacity: 1 },
      ],
      { duration: 520, delay, easing: 'cubic-bezier(.45,0,.55,1)' },
    )
  music.onNote((voice) => {
    vflash[voice] = 1
    const now = performance.now()
    if (still || !dialog.open || now - lastPulse[voice] < 350) return
    lastPulse[voice] = now
    pulse(voiceCables.get(voice) ?? null, 0)
    if (now - lastPulse.chain < 350) return
    lastPulse.chain = now
    chain.forEach((c, i) => pulse(c, 380 + i * 380))
  })
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
  const rackFrame = (dt: number, level: number) => {
    for (const v of VOICES) {
      vflash[v] *= Math.pow(0.02, dt)
      const on = Math.min(1, vflash[v]).toFixed(3)
      for (const l of ledVoice.get(v) ?? []) l?.style.setProperty('--on', on)
    }
    const c = music.controls
    ledTape?.style.setProperty('--on', (0.15 + ((c.wow + c.drive) / 2) * 0.75).toFixed(3))
    ledSpace?.style.setProperty('--on', (0.15 + ((c.size + c.echo) / 2) * 0.75).toFixed(3))
    // The tremolo lamp beats at the motor's rate, as deep as the motor swings.
    const beat = 0.15 + 0.75 * Math.min(1, c.depth * 1.4) * (0.5 + 0.5 * Math.sin((performance.now() / 1000) * motorHz() * Math.PI * 2))
    ledTrem?.style.setProperty('--on', beat.toFixed(3))
    // Out: a four-lamp level meter, bottom up.
    ledOut.forEach((l, k) => l?.style.setProperty('--on', clamp01(level * 4 - (3 - k)).toFixed(3)))
  }

  const strike = (i: number) => {
    if (!music.playing) return
    music.play(i, chosen())
    // Recording: the note joins the take, at the moment it was played.
    if (music.recording && dialog.open) music.addLoop(i, chosen())
    // The key that plays it, if one does (the page reaches past both octaves), in either body.
    for (const key of skeys.filter((k) => Number(k.dataset.skey) === i + LOW)) {
      key.classList.add('is-down')
      window.setTimeout(() => key.classList.remove('is-down'), 160)
    }
    // Each note stirs the paint behind the deck a little.
    const field = getField()
    if (field) field.state.vel = Math.max(-1.5, Math.min(1.5, field.state.vel + (i % 2 ? 0.35 : -0.35)))
  }
  const setSynth = (on: boolean, reveal = false) => {
    const was = dialog.classList.contains('is-synth')
    dialog.classList.toggle('is-synth', on)
    synthKey?.setAttribute('aria-pressed', String(on))
    // Stacked (a phone), it takes the loops' place below the rack: bring it into view.
    if (on && !was && reveal && !roomy.matches) synthUnit?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'nearest' })
  }
  skeys.forEach((key) =>
    key.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      if (!music.playing) void start()
      strike(Number(key.dataset.skey) - LOW)
    }),
  )
  skeys.forEach((key) =>
    key.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      e.preventDefault()
      strike(Number(key.dataset.skey) - LOW)
    }),
  )
  dialog.addEventListener('keydown', (e) => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || !dialog.classList.contains('is-synth')) return
    const i = KEYMAP.indexOf(e.key.toLowerCase())
    if (i < 0 || (e.target as Element).closest('[role="slider"]')) return
    e.preventDefault()
    strike(i - LOW)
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
  const angles = [0, 0]
  let last = 0
  let needleAt = 0
  const still = reduceMotion()
  const frame = (now: number) => {
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0
    last = now
    const level = music.playing ? music.level() : 0
    // The tape: a 20-minute side, the left spool emptying into the right, then turning over.
    const SIDE = 1200
    const t = music.elapsed() % (SIDE * 2)
    const f = t < SIDE ? t / SIDE : 2 - t / SIDE
    const HUB = 0.36
    const FULL = 1.3
    // Wound tape is area: a spool's radius goes with the square root of what's on it.
    const radii = [Math.sqrt(HUB ** 2 + (FULL ** 2 - HUB ** 2) * (1 - f)), Math.sqrt(HUB ** 2 + (FULL ** 2 - HUB ** 2) * f)]
    packs.forEach((c, i) => c.setAttribute('r', radii[i].toFixed(3)))
    if (strip && packs.length === 2) {
      // The strip: from under one spool to under the other, along the window's bottom guides.
      const [a, b] = packs.map((c) => [Number(c.getAttribute('cx')), Number(c.getAttribute('cy'))])
      strip.setAttribute(
        'd',
        `M${a[0].toFixed(3)} ${(a[1] + radii[0]).toFixed(3)} L${(a[0] + 0.5).toFixed(3)} 1.5 L${(b[0] - 0.5).toFixed(3)} 1.5 L${b[0].toFixed(3)} ${(b[1] + radii[1]).toFixed(3)}`,
      )
    }
    // Hubs: the tape moves at one speed, so the emptier spool turns faster (and loud passages
    // nudge it along).
    if (!still && music.playing) {
      const speed = 70 * (1 + level * 0.6)
      radii.forEach((r, i) => (angles[i] = (angles[i] + (dt * speed) / r) % 360))
    }
    reels.forEach((r, i) => (r.style.transform = `rotate(${angles[i].toFixed(1)}deg)`))
    // The needle has a little weight to it.
    needleAt += (level - needleAt) * Math.min(1, dt * 9)
    needle?.setAttribute('transform', `rotate(${(-48 + needleAt * 96).toFixed(1)} 60 64)`)
    if (counter) counter.textContent = String(Math.floor(music.elapsed()) % 1000).padStart(3, '0')
    const mix = music.mix()
    for (const [voice, li] of leds) {
      flash[voice] *= Math.pow(0.04, dt)
      li.style.setProperty('--on', Math.min(1, mix[voice] * 0.55 + flash[voice] * 0.6).toFixed(3))
      for (const row of rows(voice)) row.style.setProperty('--hit', Math.min(1, flash[voice]).toFixed(3))
    }
    orrery?.draw(dt)
    rackFrame(dt, level)
    raf = requestAnimationFrame(frame)
  }

  // Wide, the synth is docked and out (its room is kept either way); stacked, it waits for the key.
  let synthChosen: boolean | null = null
  const open = () => {
    pictures()
    if (!dialog.open) dialog.showModal()
    setSynth(synthChosen ?? roomy.matches)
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

  // The player's pictures wait (it starts closed, and a phone needs that bandwidth for the first
  // screen): the markup carries data-src. Reaching for the button starts them, before the click
  // lands; opening it does at the latest.
  const pictures = () => {
    for (const img of dialog.querySelectorAll<HTMLImageElement>('img[data-src]')) {
      img.src = img.dataset.src!
      delete img.dataset.src
    }
    for (const type of ['pointerover', 'pointerdown', 'focusin']) document.removeEventListener(type, warm)
  }
  const warm = (event: Event) => {
    if ((event.target as Element | null)?.closest?.('[data-sound-toggle]')) pictures()
  }
  for (const type of ['pointerover', 'pointerdown', 'focusin']) document.addEventListener(type, warm, { passive: true })

  document.addEventListener('click', (event) => {
    const target = event.target as Element | null
    if (target?.closest('[data-sound-toggle]')) return open()
    if (target?.closest('[data-deck-close]')) return close()
    if (target?.closest('[data-deck-play]')) return void start()
    if (target?.closest('[data-deck-stop]')) return halt()
    if (target?.closest('[data-deck-synth]')) {
      synthChosen = !dialog.classList.contains('is-synth')
      return setSynth(synthChosen, true)
    }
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

  // The volume knob: drag up and down, the wheel, or arrow keys. Its scale is printed 0 to 11,
  // and it goes to eleven: 10 is the old full volume, 11 is one louder.
  if (knob) {
    const show = () => {
      const v = music.volume
      const eleven = v > 1.09
      knob.style.setProperty('--turn', `${(-148.5 + v * 270).toFixed(1)}deg`)
      knob.setAttribute('aria-valuetext', eleven ? 'Eleven. One louder.' : `${(v * 10).toFixed(1).replace('.0', '')} of 11`)
      knob.setAttribute('aria-valuenow', String(Math.round(v * 100)))
      const was = 'eleven' in knob.dataset
      knob.toggleAttribute('data-eleven', eleven)
      knob.closest('.deck-main')?.toggleAttribute('data-eleven', eleven)
      if (eleven && !was) track('deck_eleven')
    }
    const step = (by: number) => {
      music.volume += by
      show()
    }
    show()
    let drag: { y: number; v: number } | null = null
    // Turned by hand, it shows no focus ring (the pointer is the focus); keys bring it back.
    knob.addEventListener('keydown', () => delete knob.dataset.pointer)
    knob.addEventListener('pointerdown', (e) => {
      knob.dataset.pointer = ''
      drag = { y: e.clientY, v: music.volume }
      knob.setPointerCapture(e.pointerId)
    })
    knob.addEventListener('pointermove', (e) => {
      if (!drag) return
      music.volume = drag.v + (drag.y - e.clientY) / 160
      show()
    })
    knob.addEventListener('pointerup', () => (drag = null))
    // The wheel turns it a notch per gesture tick; a trackpad's flurry of small deltas is gathered.
    let wheel = 0
    knob.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        wheel += e.deltaY
        if (Math.abs(wheel) < 40) return
        step(-Math.sign(wheel) * 0.04)
        wheel = 0
      },
      { passive: false },
    )
    knob.addEventListener('keydown', (e) => {
      const by = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 0.05 : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -0.05 : 0
      if (!by) return
      e.preventDefault()
      step(by)
    })
  }

  // Page swaps re-render the header: keep it in step.
  document.addEventListener('astro:after-swap', sync)
  sync()
}
