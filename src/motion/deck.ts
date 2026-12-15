import { ensureSoundtrack } from './audio'
import { motorHz, type Control, type VoiceName } from './sound'
import { reduceMotion } from './core'
import { getField } from './gl/field'
import { createOrrery } from './orrery'

/**
 * The soundtrack's player: the header's play button plays and stops the music, and while it
 * plays a cassette sits in the corner. Pressing that opens a tape deck in a lightbox (a native
 * <dialog>, so focus, Escape and the backdrop come for free). While open, its reels turn, the VU needle follows the output and each channel's lamp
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
  // The synth plays one voice at a time, the one its Keys cable is patched into (so every loop
  // recorded from it is one instrument). A voice's Keys jack in the rack re-patches it.
  let patched: VoiceName = 'piano'
  const chosen = (): VoiceName[] => [patched]
  const keysJacks = [...dialog.querySelectorAll<HTMLButtonElement>('[data-keys-jack]')]
  // The same choice on the synth's own screen: one button per voice.
  const picks = [...dialog.querySelectorAll<HTMLButtonElement>('[data-pick-voice]')]
  const readouts = [...dialog.querySelectorAll<HTMLElement>('[data-readout]')]
  const synthJacks = [...dialog.querySelectorAll<HTMLElement>('[data-synth-jack]')]
  const cableSvg = dialog.querySelector<SVGSVGElement>('[data-keys-cable]')
  const cablePaths = cableSvg ? [...cableSvg.querySelectorAll<SVGPathElement>(':scope > g > path')] : []
  const plugs = cableSvg ? [...cableSvg.querySelectorAll<SVGGElement>('.keys-plug')] : []
  const keysPulse = dialog.querySelector<SVGPathElement>('[data-keys-pulse]')
  const NAMES: Record<VoiceName, string> = { piano: 'Piano', vibes: 'Vibes', cello: 'Cello', bass: 'Bass' }
  // A re-patch: the plug travels from the old jack to the new one.
  let move: { from: [number, number]; t0: number } | null = null
  const showPatch = () => {
    keysJacks.forEach((j) => j.setAttribute('aria-pressed', String(j.dataset.keysJack === patched)))
    picks.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.pickVoice === patched)))
    for (const r of readouts) {
      r.textContent = NAMES[patched]
      r.style.setProperty('--c', `var(--v-${patched})`)
    }
    cableSvg?.style.setProperty('--c', `var(--v-${patched})`)
  }
  let cableEnd: [number, number] | null = null
  // From a jack, the screen or a number key, the cable re-patches the same way.
  const repatch = (v: VoiceName) => {
    if (v === patched) return
    if (cableEnd && !still) move = { from: cableEnd, t0: performance.now() }
    patched = v
    showPatch()
    if (music.playing) strike(0)
  }
  keysJacks.forEach((j) => j.addEventListener('click', () => repatch(j.dataset.keysJack as VoiceName)))
  picks.forEach((b) => b.addEventListener('click', () => repatch(b.dataset.pickVoice as VoiceName)))
  showPatch()
  // Where an element's centre is, in the dialog's scrolled content.
  const centre = (el: Element): [number, number] => {
    const r = el.getBoundingClientRect()
    const d = dialog.getBoundingClientRect()
    return [r.left + r.width / 2 - d.left + dialog.scrollLeft, r.top + r.height / 2 - d.top + dialog.scrollTop]
  }
  const shown = (el: Element) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  // Drawn every frame while open, so it follows resizes, scrolling and the synth coming and going.
  const drawCable = () => {
    if (!cableSvg) return
    const from = synthJacks.find(shown)
    const to = keysJacks.find((j) => j.dataset.keysJack === patched)
    const mod = dialog.querySelector('.mod')
    if (!from || !to || !mod) {
      cableSvg.style.display = 'none'
      cableEnd = null
      return
    }
    cableSvg.style.display = ''
    // In the rack's units, so it's drawn just like the rack's own cables.
    const u = mod.getBoundingClientRect().width / 17.6
    cableSvg.setAttribute('viewBox', `0 0 ${1 / u} ${1 / u}`)
    const [x1, y1] = centre(from).map((v) => v / u)
    let [x2, y2] = centre(to).map((v) => v / u)
    if (move) {
      const k = Math.min(1, (performance.now() - move.t0) / 420)
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2
      x2 = move.from[0] + (x2 - move.from[0]) * e
      y2 = move.from[1] + (y2 - move.from[1]) * e
      if (k >= 1) move = null
    }
    cableEnd = [x2, y2]
    // Up from the synth, into the jack from below: a soft S.
    const lift = Math.max(1, (y1 - y2) * 0.45)
    const d = `M${x1.toFixed(3)} ${y1.toFixed(3)} C${x1.toFixed(3)} ${(y1 - lift).toFixed(3)} ${x2.toFixed(3)} ${(y2 + lift).toFixed(3)} ${x2.toFixed(3)} ${y2.toFixed(3)}`
    for (const p of cablePaths) p.setAttribute('d', d)
    plugs[0]?.setAttribute('transform', `translate(${x1.toFixed(3)} ${y1.toFixed(3)})`)
    plugs[1]?.setAttribute('transform', `translate(${x2.toFixed(3)} ${y2.toFixed(3)})`)
  }

  const music = ensureSoundtrack()
  const orreryCanvas = dialog.querySelector<HTMLCanvasElement>('[data-orrery]')
  const orrery = orreryCanvas
    ? createOrrery(orreryCanvas, dialog.querySelector<HTMLElement>('[data-orrery-read]'), music)
    : null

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
    beat: ['Quieter', 'Louder'],
    dust: ['Cleaner', 'Dustier'],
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
    bass: ['Quieter', 'Louder'],
  }
  const VOICES: VoiceName[] = ['piano', 'vibes', 'cello', 'bass']
  const modLed = (id: string) => dialog.querySelector<HTMLElement>(`[data-mod-led="${id}"]`)
  const ledVoice = new Map(VOICES.map((v) => [v, [modLed(v), modLed(`mix-${v}`)]]))
  const ledTape = modLed('tape0')
  const ledTrem = modLed('tremolo0')
  const ledSpace = modLed('space0')
  const ledOut = [0, 1, 2, 3].map((k) => modLed(`out${k}`))
  const ledBeat = modLed('beat0')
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
        Math.abs(v - 0.5) < 0.01 ? 'As tuned' : v < 0.01 && (name === 'bed' || name === 'beat' || VOICES.includes(name as VoiceName)) ? 'Off' : `${v < 0.5 ? lo : hi}, ${Math.round(Math.abs(v - 0.5) * 200)}%`,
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
  const lastPulse: Record<VoiceName | 'chain', number> = { piano: 0, vibes: 0, cello: 0, bass: 0, chain: 0 }
  const vflash: Record<VoiceName, number> = { piano: 0, vibes: 0, cello: 0, bass: 0 }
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
  // The beat: its lamp flashes on the kick (the snare a little less), and each kick runs down
  // its cable into the mixer.
  const beatCable = dialog.querySelector<SVGPathElement>('[data-cable-beat]')
  let bflash = 0
  music.onHit((part) => {
    bflash = Math.max(bflash, part === 'kick' ? 1 : 0.6)
    if (part === 'kick' && !still && dialog.open) pulse(beatCable, 0)
  })
  // The beat's style: one toggle that steps through them (each with its own tempo).
  const styleButton = dialog.querySelector<HTMLButtonElement>('[data-beat-style]')
  const styleName = dialog.querySelector<HTMLElement>('[data-beat-style-name]')
  const showStyle = () => {
    const st = music.beatStyles().find((st) => st.id === music.beatStyle)
    const name = st?.name ?? ''
    if (styleName) styleName.textContent = name
    styleButton?.setAttribute('aria-label', `Beat style: ${name}. Press for the next style.`)
  }
  styleButton?.addEventListener('click', () => {
    const all = music.beatStyles()
    const k = all.findIndex((st) => st.id === music.beatStyle)
    music.setBeatStyle(all[(k + 1) % all.length].id)
    showStyle()
  })
  showStyle()

  // A phone plays the tracks: Back and Shuffle on the keys, Shuffle labelled with the track playing.
  const trackName = dialog.querySelector<HTMLElement>('[data-track-name]')
  const shuffleKey = dialog.querySelector<HTMLButtonElement>('[data-tracks-shuffle]')
  // The tape in the corner, shown while the music plays: it carries the track's name too.
  const tape = document.querySelector<HTMLButtonElement>('[data-deck-open]')
  const tapeName = tape?.querySelector('[data-cassette-name]')
  // It sinks to a sliver while the page scrolls, and slides back out once it settles.
  let settle = 0
  window.addEventListener(
    'scroll',
    () => {
      if (!tape || !music.playing) return
      tape.classList.add('is-away')
      clearTimeout(settle)
      settle = window.setTimeout(() => tape.classList.remove('is-away'), 700)
    },
    { passive: true },
  )
  const showTrack = () => {
    const t = music.track
    if (trackName) trackName.textContent = t ? (t.short ?? t.name) : 'Shuffle'
    if (tapeName) tapeName.textContent = t ? t.name : 'Soundtrack'
    tape?.setAttribute('aria-label', t ? `Open the tape deck (playing ${t.name})` : 'Open the tape deck')
    shuffleKey?.setAttribute('aria-label', t ? `Playing ${t.name}. Shuffle to another track.` : 'Shuffle to another track')
  }
  const showMode = () => {
    const tracks = music.mode === 'tracks'
    dialog.classList.toggle('is-tracks', tracks)
    if (tracks) setSynth(false)
    showTrack()
  }
  music.onTrack(showTrack)
  dialog.querySelector('[data-tracks-back]')?.addEventListener('click', () => music.back())
  shuffleKey?.addEventListener('click', () => {
    music.shuffle()
    if (!music.playing) void start()
    track('deck_shuffle')
  })
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
  const rackFrame = (dt: number, level: number) => {
    for (const v of VOICES) {
      vflash[v] *= Math.pow(0.02, dt)
      const on = Math.min(1, vflash[v]).toFixed(3)
      for (const l of ledVoice.get(v) ?? []) l?.style.setProperty('--on', on)
    }
    bflash *= Math.pow(0.002, dt)
    ledBeat?.style.setProperty('--on', Math.min(1, bflash).toFixed(3))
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
    if (!still) keysPulse?.animate(
      [
        { strokeDashoffset: 9, opacity: 1 },
        { strokeDashoffset: -100, opacity: 1 },
      ],
      { duration: 420, easing: 'cubic-bezier(.45,0,.55,1)' },
    )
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
    if (music.mode === 'tracks') on = false
    const was = dialog.classList.contains('is-synth')
    dialog.classList.toggle('is-synth', on)
    synthKey?.setAttribute('aria-pressed', String(on))
    // Stacked (a tablet), it takes the loops' place below the rack: bring it into view.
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
    // 1–4 pick the voice, as the screen's buttons do.
    const n = '1234'.indexOf(e.key)
    if (n >= 0 && !(e.target as Element).closest('[role="slider"]')) {
      e.preventDefault()
      return repatch(VOICES[n])
    }
    const i = KEYMAP.indexOf(e.key.toLowerCase())
    if (i < 0 || (e.target as Element).closest('[role="slider"]')) return
    e.preventDefault()
    strike(i - LOW)
  })

  // The header's button plays and stops; the tape that shows up in the corner opens the deck.
  const sync = () => {
    const on = music.playing
    document.documentElement.dataset.sound = on ? 'on' : 'off'
    play?.setAttribute('aria-pressed', String(on))
    stop?.setAttribute('aria-pressed', String(!on))
    for (const b of document.querySelectorAll('button[data-sound-toggle]')) {
      b.setAttribute('aria-pressed', String(on))
      b.setAttribute('aria-label', on ? 'Stop the soundtrack' : 'Play the soundtrack')
    }
  }
  // Shown as playing at once (the audio can take a moment to wake), and again once it has.
  const start = () => {
    const started = music.start().then(sync)
    sync()
    return started
  }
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
    orrery?.draw(dt)
    drawCable()
    rackFrame(dt, level)
    raf = requestAnimationFrame(frame)
  }

  // Wide, the synth is docked and out (its room is kept either way); stacked, it waits for the key.
  let synthChosen: boolean | null = null
  const open = () => {
    pictures()
    if (!dialog.open) dialog.showModal()
    setSynth(synthChosen ?? roomy.matches)
    showMode()
    showStyle()
    last = 0
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(frame)
    if (!music.playing && navigator.userActivation?.hasBeenActive !== false) start()
    track('sound_opened', { playing: music.playing })
  }
  const close = () => dialog.close()
  dialog.addEventListener('close', () => {
    cancelAnimationFrame(raf)
    if (location.hash === HASH) history.replaceState(history.state, '', location.pathname + location.search)
  })
  // A link to #soundtrack (the footer has one) opens the player, on arrival or in place.
  const HASH = '#soundtrack'
  const fromHash = () => {
    if (location.hash === HASH && !dialog.open) open()
  }
  window.addEventListener('hashchange', fromHash)
  document.addEventListener('astro:page-load', fromHash)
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
    if ((event.target as Element | null)?.closest?.('[data-deck-open], a[data-sound-toggle]')) pictures()
  }
  for (const type of ['pointerover', 'pointerdown', 'focusin']) document.addEventListener(type, warm, { passive: true })

  document.addEventListener('click', (event) => {
    const target = event.target as Element | null
    const toggle = target?.closest('[data-sound-toggle]')
    if (toggle) {
      // The footer's link opens the deck in place (its #soundtrack is for sharing).
      if (toggle instanceof HTMLAnchorElement) {
        event.preventDefault()
        return open()
      }
      track(music.playing ? 'sound_stopped' : 'sound_started')
      return music.playing ? halt() : void start()
    }
    if (target?.closest('[data-deck-open]')) return open()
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
  showMode()
  fromHash()
}
