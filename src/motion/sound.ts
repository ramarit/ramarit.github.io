// A generative ambient soundtrack, synthesised live (no audio files). The idea is the old
// "systems music" trick: a handful of notes, each looping at its own incommensurable period, so
// they drift in and out of phase and the piece never quite repeats. Here the loops are grouped
// into four voices that arrive stage by stage with the Process section: piano alone (Sketch),
// then glass, then cello, then choir, and every loop at once for the stack.
//
// Pitch material is D Lydian / add9 (D E F# G# A B C#), spread over octaves and left sparse.
// Everything runs through a generated reverb, mostly wet.

export interface Soundtrack {
  /** Must be called from a user gesture: creates/resumes the context, fades the master in. */
  start(): Promise<void>
  /** Fades out, then suspends the context. */
  stop(): void
  readonly playing: boolean
  /** -1 = ambient elsewhere on the page; 0 Sketch, 1 Structure, 2 Code, 3 Ship, 4 stack. */
  setStage(stage: number): void
  /** 0..1 (e.g. scroll velocity): briefly opens the master lowpass, may add a soft extra note. */
  nudge(amount: number): void
  /** A one-shot sparkle from the palette (a click, say); x 0..1 picks the pitch. */
  pluck(x?: number): void
  /** Plays one degree of the synth's scale (0 = D4, up through D Lydian), as the player's keys do. */
  play(step: number, voices?: VoiceName[]): void
  /** 0..1 current output loudness, for visuals. */
  level(): number
  /** The listener's volume, 0..1, or 1.1 when it goes to eleven (scales the master). */
  volume: number
  /** How present each voice is right now, 0..1. */
  mix(): Record<VoiceName, number>
  /** Every loop, for showing them: its note, voice and period, whether it's in, and how far
   *  through its period it is (0 just sounded .. 1 about to). */
  loops(): LoopView[]
  /** Starts a take: notes added from now keep their timing. */
  beginTake(): void
  /** Adds a note to the take in progress (one per voice given). */
  addLoop(step: number, voices: VoiceName[]): void
  /** Closes the take: it loops from this moment at the length it was played. Returns the
   *  number of notes kept (0 if nothing was played). */
  endTake(): number
  /** Whether a take is being recorded. */
  readonly recording: boolean
  /** Re-voices loop i (as listed by loops()). */
  setVoice(i: number, voice: VoiceName): void
  /** Removes the listener's loops. */
  clearAdded(): void
  /** Voices now playing recordings rather than the synth. */
  sampled(): VoiceName[]
  /** Seconds of music played so far (the deck's tape counter). */
  elapsed(): number
  /** Called as each looped note sounds, with its voice. Returns an unsubscribe. */
  onNote(fn: (voice: VoiceName) => void): () => void
  destroy(): void
}

export type VoiceName = 'piano' | 'glass' | 'cello' | 'choir'
export interface LoopView {
  voice: VoiceName
  note: string
  period: number
  active: boolean
  progress: number
  /** Added by the listener. */
  user: boolean
  /** The listener's take it belongs to (-1 for the score's loops). */
  take: number
  /** Where in its take's cycle it sounds, 0..1 (0 for the score's loops: they sound at the top). */
  phase: number
}
const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
const noteName = (n: number): string => NAMES[n % 12] + (Math.floor(n / 12) - 1)
type Voice = (ctx: AudioContext, out: AudioNode, freq: number, t: number, vel: number) => void

interface Loop {
  voice: VoiceName
  /** MIDI note number (D4 = 62). */
  note: number
  /** Seconds between repeats: deliberately prime-ish, so loops never line up. */
  period: number
  /** Seconds after start() of the first note. */
  offset: number
  /** The first stage (0..4) this loop sounds in; ignored for ambient loops. */
  stage: number
  /** Only sounds at stage -1 (and nowhere else). */
  ambient?: boolean
  /** Loudness 0..1, a per-loop trim. */
  vel: number
  /** Added by the listener (always plays), or re-voiced by them: either way it skips the
   *  per-voice stage gains and goes straight to the reverb. */
  user?: boolean
  touched?: boolean
  take?: number
  phase?: number
}

// Loop table. None of the periods share a factor worth hearing, and none repeat a pitch with
// the same period.
const LOOPS: Loop[] = [
  // Ambient elsewhere: very quiet, three loops.
  { voice: 'piano', note: 66, period: 21.7, offset: 0.9, stage: -1, ambient: true, vel: 0.8 }, // F#4
  { voice: 'glass', note: 76, period: 28.3, offset: 3.5, stage: -1, ambient: true, vel: 0.7 }, // E5
  { voice: 'piano', note: 74, period: 33.1, offset: 7.0, stage: -1, ambient: true, vel: 0.7 }, // D5

  // 0 Sketch: piano alone, sparse.
  { voice: 'piano', note: 66, period: 19.3, offset: 1.5, stage: 0, vel: 0.8 }, // F#4
  { voice: 'piano', note: 69, period: 23.9, offset: 6.2, stage: 0, vel: 0.7 }, // A4
  { voice: 'piano', note: 76, period: 29.7, offset: 11.0, stage: 0, vel: 0.6 }, // E5
  { voice: 'piano', note: 59, period: 34.1, offset: 3.4, stage: 0, vel: 0.8 }, // B3
  { voice: 'piano', note: 73, period: 41.3, offset: 17.8, stage: 0, vel: 0.6 }, // C#5

  // 1 Structure: + glass.
  { voice: 'glass', note: 64, period: 27.7, offset: 4.1, stage: 1, vel: 0.8 }, // E4
  { voice: 'glass', note: 71, period: 31.9, offset: 12.3, stage: 1, vel: 0.7 }, // B4
  { voice: 'glass', note: 68, period: 37.1, offset: 20.0, stage: 1, vel: 0.7 }, // G#4
  { voice: 'glass', note: 78, period: 43.7, offset: 8.0, stage: 1, vel: 0.5 }, // F#5

  // 2 Code: + cello.
  { voice: 'cello', note: 38, period: 36.1, offset: 5.5, stage: 2, vel: 0.9 }, // D2
  { voice: 'cello', note: 45, period: 44.9, offset: 22.0, stage: 2, vel: 0.8 }, // A2
  { voice: 'cello', note: 54, period: 52.3, offset: 13.0, stage: 2, vel: 0.7 }, // F#3

  // 3 Ship: + choir.
  { voice: 'choir', note: 62, period: 51.7, offset: 15.0, stage: 3, vel: 0.8 }, // D4
  { voice: 'choir', note: 57, period: 58.3, offset: 30.0, stage: 3, vel: 0.8 }, // A3
  { voice: 'choir', note: 66, period: 61.1, offset: 26.0, stage: 3, vel: 0.6 }, // F#4

  // 4 The stack: everything above, plus a few more to fill it out.
  { voice: 'piano', note: 68, period: 26.3, offset: 14.0, stage: 4, vel: 0.6 }, // G#4
  { voice: 'glass', note: 73, period: 33.7, offset: 6.0, stage: 4, vel: 0.6 }, // C#5
  { voice: 'cello', note: 47, period: 40.3, offset: 18.0, stage: 4, vel: 0.7 }, // B2
  { voice: 'choir', note: 64, period: 55.3, offset: 40.0, stage: 4, vel: 0.6 }, // E4
]

// Notes pluck() and nudge() pick from: the palette in the upper octaves, low to high.
// Each voice's register for played notes: cello an octave down, glass an octave up.
const SHIFT: Record<VoiceName, number> = { piano: 0, glass: 12, cello: -12, choir: 0 }
// The synth keys: D Lydian from D4 (D E F# G# A B C#).
const KEYS = [62, 64, 66, 68, 69, 71, 73]
const SPARKLE = [69, 71, 73, 74, 76, 78, 80, 81, 83, 85, 86, 88] // A4 .. E6

// Per-voice level trims, so the sum of everything at once stays well under clipping.
const VOICE_TRIM: Record<VoiceName, number> = { piano: 1, glass: 0.85, cello: 0.7, choir: 0.6 }
const VOICES: VoiceName[] = ['piano', 'glass', 'cello', 'choir']

// Loud enough to hear on laptop speakers; the compressor ahead of it keeps the busiest stage clean.
const MASTER_GAIN = 1.4
const LOWPASS_BASE = 2800
const LOWPASS_OPEN = 7000
const LOOKAHEAD = 1.5 // seconds of notes scheduled ahead
const TICK_MS = 100
const FADE_VOICE = 1 // time constant: ~3s to settle

const midiFreq = (n: number): number => 440 * Math.pow(2, (n - 69) / 12)
const rand = (a: number, b: number): number => a + Math.random() * (b - a)

// Reverb impulse: stereo exponentially decaying noise, ~4.5s (decays ~60dB over its length).
function makeImpulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds)
  const buf = ctx.createBuffer(2, len, ctx.sampleRate)
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c)
    for (let i = 0; i < len; i++) {
      const t = i / len
      const fadeIn = Math.min(1, i / (ctx.sampleRate * 0.02))
      d[i] = (Math.random() * 2 - 1) * Math.exp(-6.9 * t) * fadeIn
    }
  }
  return buf
}

// A gain node that frees itself (and whatever feeds it) once its last source ends.
function finish(last: AudioScheduledSourceNode, nodes: AudioNode[]): void {
  last.onended = () => {
    for (const n of nodes) n.disconnect()
  }
}

// Peak-limited envelope: ramp up over `attack`, hold to `hold`, exponential release over `rel`.
function swell(g: GainNode, t: number, peak: number, attack: number, hold: number, rel: number): void {
  g.gain.setValueAtTime(0.0001, t)
  g.gain.linearRampToValueAtTime(peak, t + attack)
  g.gain.setValueAtTime(peak, t + attack + hold)
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + rel)
}

// Piano: additive sines, fast attack, long decay; higher partials die sooner. Peak <= 0.12.
const piano: Voice = (ctx, out, f, t, vel) => {
  const ratios = [1, 2, 3, 4.01]
  const amps = [1, 0.4, 0.2, 0.08]
  const sum = amps.reduce((a, b) => a + b, 0)
  const dur = rand(4, 6)
  const nodes: AudioNode[] = []
  let last: OscillatorNode | null = null
  ratios.forEach((r, i) => {
    const o = ctx.createOscillator()
    o.type = 'sine'
    o.frequency.value = f * r
    o.detune.value = rand(-5, 5)
    const g = ctx.createGain()
    const peak = (0.12 * vel * amps[i]) / sum
    const d = dur / (1 + i * 0.6)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.linearRampToValueAtTime(peak, t + 0.012)
    g.gain.exponentialRampToValueAtTime(0.0001, t + d)
    o.connect(g).connect(out)
    o.start(t)
    o.stop(t + d + 0.1)
    nodes.push(o, g)
    if (i === 0) last = o
  })
  if (last) finish(last, nodes)
}

// Cello: a saw through a soft lowpass, slow bow in, light vibrato. Peak <= 0.08.
const cello: Voice = (ctx, out, f, t, vel) => {
  const attack = 1.2
  const hold = rand(2, 3)
  const rel = 2.5
  const o = ctx.createOscillator()
  o.type = 'sawtooth'
  o.frequency.value = f
  const lp = ctx.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = 900
  lp.Q.value = 1.2
  const g = ctx.createGain()
  swell(g, t, 0.08 * vel, attack, hold, rel)
  const lfo = ctx.createOscillator()
  lfo.frequency.value = rand(4.8, 5.6)
  const depth = ctx.createGain()
  depth.gain.value = 7 // cents
  lfo.connect(depth).connect(o.detune)
  o.connect(lp).connect(g).connect(out)
  const end = t + attack + hold + rel + 0.1
  o.start(t)
  lfo.start(t)
  o.stop(end)
  lfo.stop(end)
  finish(o, [o, lfo, depth, lp, g])
}

// Glass / pad: two detuned triangles and a sine an octave up, soft attack. Peak <= 0.1.
const glass: Voice = (ctx, out, f, t, vel) => {
  const attack = 1.6
  const hold = rand(1.5, 2.5)
  const rel = 3
  const g = ctx.createGain()
  swell(g, t, 0.1 * vel, attack, hold, rel)
  g.connect(out)
  const end = t + attack + hold + rel + 0.1
  const nodes: AudioNode[] = [g]
  let first: OscillatorNode | null = null
  const parts: [OscillatorType, number, number][] = [
    ['triangle', f, -6],
    ['triangle', f, 6],
    ['sine', f * 2, 0],
  ]
  for (const [type, freq, cents] of parts) {
    const o = ctx.createOscillator()
    o.type = type
    o.frequency.value = freq
    o.detune.value = cents
    const og = ctx.createGain()
    og.gain.value = type === 'sine' ? 0.25 : 0.4
    o.connect(og).connect(g)
    o.start(t)
    o.stop(end)
    nodes.push(o, og)
    first ??= o
  }
  if (first) finish(first, nodes)
}

// Choir: saws through parallel formant bandpasses, slow in and out. "ah" then "oo", alternating
// so the vowel drifts too. Peak <= 0.1.
let vowelFlip = false
const choir: Voice = (ctx, out, f, t, vel) => {
  vowelFlip = !vowelFlip
  const formants = vowelFlip
    ? [[800, 1, 7], [1150, 0.5, 8], [2900, 0.2, 10]] // ah
    : [[350, 1, 7], [600, 0.45, 8], [2700, 0.12, 10]] // oo
  const attack = 2
  const hold = rand(2, 3.5)
  const rel = 3
  const g = ctx.createGain()
  swell(g, t, 0.1 * vel, attack, hold, rel)
  g.connect(out)
  const end = t + attack + hold + rel + 0.1
  const nodes: AudioNode[] = [g]
  const oscs: OscillatorNode[] = []
  for (const cents of [-7, 7]) {
    const o = ctx.createOscillator()
    o.type = 'sawtooth'
    o.frequency.value = f
    o.detune.value = cents
    oscs.push(o)
    nodes.push(o)
  }
  for (const [freq, gain, q] of formants) {
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = freq
    bp.Q.value = q
    const fg = ctx.createGain()
    fg.gain.value = gain * 1.6
    for (const o of oscs) o.connect(bp)
    bp.connect(fg).connect(g)
    nodes.push(bp, fg)
  }
  for (const o of oscs) {
    o.start(t)
    o.stop(end)
  }
  finish(oscs[0], nodes)
}

const SYNTH: Record<VoiceName, Voice> = { piano, glass, cello, choir }

// Recorded notes, swapped in for the synth voice once they've loaded (choir stays synthesised).
// Piano: Salamander Grand Piano by Alexander Holm, CC BY 3.0. Cello section and glockenspiel:
// VSCO 2 Community Edition by Versilian Studios, CC0. Trimmed, mono, AAC (public/sound/).
const SAMPLES: Partial<Record<VoiceName, Record<string, number>>> = {
  piano: { A3: 57, C4: 60, Ds4: 63, Fs4: 66, A4: 69, C5: 72, Ds5: 75, Fs5: 78 },
  cello: { D2: 38, F2: 41, A2: 45, C3: 48, E3: 52, G3: 55 },
  glass: { G4: 67, C5: 72, G5: 79, C6: 84 },
}
// Each recording's level against its synth stand-in, and how it starts (cello swells in).
const SAMPLE_PEAK: Partial<Record<VoiceName, number>> = { piano: 0.1, cello: 0.075, glass: 0.045 }
const SAMPLE_ATTACK: Partial<Record<VoiceName, number>> = { piano: 0.004, cello: 0.35, glass: 0.002 }

function sampler(name: VoiceName, notes: { midi: number; buffer: AudioBuffer }[]): Voice {
  return (ctx, out, f, t, vel) => {
    const midi = 69 + 12 * Math.log2(f / 440)
    let best = notes[0]
    for (const n of notes) if (Math.abs(n.midi - midi) < Math.abs(best.midi - midi)) best = n
    const src = ctx.createBufferSource()
    src.buffer = best.buffer
    src.playbackRate.value = Math.pow(2, (midi - best.midi) / 12)
    const g = ctx.createGain()
    const peak = (SAMPLE_PEAK[name] ?? 0.1) * vel
    const attack = SAMPLE_ATTACK[name] ?? 0.005
    g.gain.setValueAtTime(0.0001, t)
    g.gain.linearRampToValueAtTime(peak, t + attack)
    src.connect(g)
    g.connect(out)
    src.start(t)
    src.onended = () => g.disconnect()
  }
}

export function createSoundtrack(): Soundtrack {
  const inert: Soundtrack = {
    start: () => Promise.resolve(),
    stop: () => {},
    playing: false,
    setStage: () => {},
    nudge: () => {},
    pluck: () => {},
    play: () => {},
    level: () => 0,
    volume: 0,
    mix: () => ({ piano: 0, glass: 0, cello: 0, choir: 0 }),
    elapsed: () => 0,
    onNote: () => () => {},
    loops: () => [],
    sampled: () => [],
    beginTake: () => {},
    addLoop: () => {},
    endTake: () => 0,
    recording: false,
    setVoice: () => {},
    clearAdded: () => {},
    destroy: () => {},
  }
  if (typeof window === 'undefined') return inert
  const Ctor: typeof AudioContext | undefined =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return inert

  let ctx: AudioContext | null = null
  let master: GainNode
  let lowpass: BiquadFilterNode
  let analyser: AnalyserNode
  let fx: GainNode
  const voiceGain = {} as Record<VoiceName, GainNode>
  let samples: Float32Array<ArrayBuffer>

  let playing = false
  // This instance's loops: the score, plus whatever the listener adds.
  const loops: Loop[] = LOOPS.map((l) => ({ ...l }))
  // The listener's notes, all takes together; past this the oldest take makes way.
  const MAX_ADDED = 64
  let take: { start: number; notes: { at: number; step: number; voice: VoiceName }[] } | null = null
  let takes = 0
  let userVolume = 0.8
  const listeners = new Set<(voice: VoiceName) => void>()
  // What each voice plays through: the synth at first, its recordings once they've arrived.
  const instruments: Record<VoiceName, Voice> = { ...SYNTH }
  const real = new Set<VoiceName>()
  let loading = false
  const loadSamples = (c: AudioContext) => {
    if (loading) return
    loading = true
    for (const [voice, files] of Object.entries(SAMPLES) as [VoiceName, Record<string, number>][]) {
      Promise.all(
        Object.entries(files).map(async ([file, midi]) => {
          const res = await fetch(`/sound/${voice}-${file}.m4a`)
          if (!res.ok) throw new Error(String(res.status))
          return { midi, buffer: await c.decodeAudioData(await res.arrayBuffer()) }
        }),
      )
        .then((notes) => {
          instruments[voice] = sampler(voice, notes)
          real.add(voice)
        })
        // No recordings (offline, unsupported codec): it just stays synthesised.
        .catch(() => {})
    }
  }
  let destroyed = false
  let stage = -1
  let timer = 0
  let stopTimer = 0
  let pausedByVisibility = false
  let smooth = 0
  let lastExtra = 0
  // Absolute context time of each loop's next note. Advances even while a loop is silenced, so
  // the phase relationships keep drifting as they would have.
  let next: number[] = []

  const active = (l: Loop): boolean => !!l.user || (stage < 0 ? !!l.ambient : !l.ambient && l.stage <= stage)

  function build(): AudioContext {
    const c = new Ctor!()
    ctx = c
    master = c.createGain()
    master.gain.value = 0
    lowpass = c.createBiquadFilter()
    lowpass.type = 'lowpass'
    lowpass.frequency.value = LOWPASS_BASE
    lowpass.Q.value = 0.5
    const comp = c.createDynamicsCompressor()
    comp.threshold.value = -20
    comp.knee.value = 20
    comp.ratio.value = 3
    comp.attack.value = 0.02
    comp.release.value = 0.4
    analyser = c.createAnalyser()
    analyser.fftSize = 1024
    samples = new Float32Array(new ArrayBuffer(analyser.fftSize * 4))

    // Voices and one-shots meet at a bus, which splits into a dry path and the reverb.
    const bus = c.createGain()
    const convolver = c.createConvolver()
    convolver.buffer = makeImpulse(c, 4.5)
    const wet = c.createGain()
    wet.gain.value = 0.85
    const dry = c.createGain()
    dry.gain.value = 0.2
    bus.connect(dry).connect(lowpass)
    bus.connect(convolver).connect(wet).connect(lowpass)
    lowpass.connect(comp).connect(master).connect(c.destination)
    master.connect(analyser)

    fx = c.createGain()
    fx.connect(bus)
    for (const v of VOICES) {
      const g = c.createGain()
      g.gain.value = 0
      g.connect(bus)
      voiceGain[v] = g
    }
    applyVoiceLevels(true)
    next = loops.map((l) => c.currentTime + l.offset)
    return c
  }

  // Each voice is audible if any currently-active loop uses it; changes ease over ~3s.
  function applyVoiceLevels(instant = false): void {
    if (!ctx) return
    const now = ctx.currentTime
    for (const v of VOICES) {
      const on = loops.some((l) => l.voice === v && active(l) && !l.user && !l.touched)
      const g = voiceGain[v].gain
      g.cancelScheduledValues(now)
      if (instant) g.setValueAtTime(on ? VOICE_TRIM[v] : 0, now)
      else g.setTargetAtTime(on ? VOICE_TRIM[v] : 0, now, FADE_VOICE)
    }
  }

  function tick(): void {
    timer = 0
    if (!ctx || !playing) return
    if (ctx.state === 'running') {
      const now = ctx.currentTime
      loops.forEach((l, i) => {
        while (next[i] < now + LOOKAHEAD) {
          const t = next[i]
          next[i] += l.period
          // Skip notes already in the past (a long stall) and silenced loops.
          if (t < now - 0.05 || !active(l)) continue
          const out = l.user || l.touched ? fx : voiceGain[l.voice]
          instruments[l.voice](ctx!, out, midiFreq(l.note + (l.user ? SHIFT[l.voice] : 0)), Math.max(t, now), l.vel)
          if (listeners.size) {
            const voice = l.voice
            window.setTimeout(() => listeners.forEach((fn) => fn(voice)), Math.max(0, (t - now) * 1000))
          }
        }
      })
    }
    timer = window.setTimeout(tick, TICK_MS)
  }

  function ramp(to: number, seconds: number): void {
    if (!ctx) return
    const now = ctx.currentTime
    master.gain.cancelScheduledValues(now)
    master.gain.setValueAtTime(master.gain.value, now)
    master.gain.linearRampToValueAtTime(to, now + seconds)
  }

  function sparkle(x: number, vel: number): void {
    if (!ctx || !playing) return
    const note = SPARKLE[Math.min(SPARKLE.length - 1, Math.floor(x * SPARKLE.length))]
    const voice: Voice = Math.random() < 0.6 ? instruments.piano : instruments.glass
    voice(ctx, fx, midiFreq(note), ctx.currentTime + 0.01, vel)
  }

  function onVisibility(): void {
    if (!ctx || !playing) return
    if (document.hidden) {
      pausedByVisibility = true
      void ctx.suspend()
    } else if (pausedByVisibility) {
      pausedByVisibility = false
      void ctx.resume()
    }
  }
  document.addEventListener('visibilitychange', onVisibility)

  return {
    async start() {
      if (destroyed || playing) return
      window.clearTimeout(stopTimer)
      const c = ctx ?? build()
      playing = true
      try {
        await c.resume()
      } catch {
        playing = false
        return
      }
      ramp(MASTER_GAIN * userVolume, 0.8)
      loadSamples(c)
      if (!timer) tick()
      // An answer to the press, right away: two notes before the loops come in.
      sparkle(0.3, 0.9)
      window.setTimeout(() => playing && sparkle(0.62, 0.8), 450)
    },
    stop() {
      if (!playing || !ctx) return
      playing = false
      pausedByVisibility = false
      ramp(0, 1.5)
      window.clearTimeout(timer)
      timer = 0
      const c = ctx
      stopTimer = window.setTimeout(() => {
        if (!playing) void c.suspend()
      }, 1600)
    },
    get playing() {
      return playing
    },
    setStage(s: number) {
      const n = Math.max(-1, Math.min(4, Math.round(s)))
      if (n === stage) return
      stage = n
      applyVoiceLevels()
    },
    nudge(amount: number) {
      if (!ctx || !playing) return
      const a = Math.max(0, Math.min(1, amount))
      const now = ctx.currentTime
      // Open the filter a little, then let it settle back.
      lowpass.frequency.cancelScheduledValues(now)
      lowpass.frequency.setTargetAtTime(LOWPASS_BASE + (LOWPASS_OPEN - LOWPASS_BASE) * a, now, 0.08)
      lowpass.frequency.setTargetAtTime(LOWPASS_BASE, now + 0.4, 0.9)
      if (a > 0.5 && now - lastExtra > 2) {
        lastExtra = now
        sparkle(Math.random(), 0.35)
      }
    },
    play(step: number, voices: VoiceName[] = ['piano']) {
      if (!ctx || !playing) return
      const n = Math.round(step)
      const octave = Math.floor(n / KEYS.length)
      const note = KEYS[((n % KEYS.length) + KEYS.length) % KEYS.length] + 12 * octave
      const t = ctx.currentTime + 0.005
      // Every chosen voice at once, each in its own register: cello an octave down, glass up.
      const shift = SHIFT
      const vel: Record<VoiceName, number> = { piano: 0.95, glass: 0.8, cello: 1, choir: 0.9 }
      const each = voices.length > 1 ? 0.8 : 1
      for (const v of voices) {
        instruments[v](ctx, fx, midiFreq(note + shift[v]), t, vel[v] * each)
        listeners.forEach((fn) => fn(v))
      }
    },
    pluck(x = Math.random()) {
      sparkle(Math.max(0, Math.min(1, x)), 0.7)
    },
    level() {
      if (!ctx || !playing) {
        smooth *= 0.9
        return smooth
      }
      analyser.getFloatTimeDomainData(samples)
      let sum = 0
      for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
      const rms = Math.sqrt(sum / samples.length)
      // Typical output sits around 0.005-0.05 RMS; stretch it to 0..1 and smooth it.
      const v = Math.min(1, rms * 14)
      smooth += (v - smooth) * (v > smooth ? 0.5 : 0.08)
      return smooth
    },
    get volume() {
      return userVolume
    },
    set volume(v: number) {
      userVolume = Math.max(0, Math.min(1.1, v))
      if (ctx && playing) {
        master.gain.cancelScheduledValues(ctx.currentTime)
        master.gain.setTargetAtTime(MASTER_GAIN * userVolume, ctx.currentTime, 0.05)
      }
    },
    mix() {
      const out = { piano: 0, glass: 0, cello: 0, choir: 0 } as Record<VoiceName, number>
      if (ctx) for (const v of VOICES) out[v] = Math.min(1, voiceGain[v].gain.value / VOICE_TRIM[v])
      return out
    },
    loops() {
      const now = ctx ? ctx.currentTime : 0
      return loops.map((l, i) => {
        // Before a loop's first note, it's still counting in from its offset.
        const left = ctx ? next[i] - now : l.offset
        const span = ctx && now >= next[i] - l.period ? l.period : l.offset || l.period
        return {
          voice: l.voice,
          note: noteName(l.note + (l.user ? SHIFT[l.voice] : 0)),
          user: !!l.user,
          take: l.take ?? -1,
          phase: l.phase ?? 0,
          period: l.period,
          active: active(l),
          progress: Math.max(0, Math.min(1, 1 - left / span)),
        }
      })
    },
    get recording() {
      return !!take
    },
    beginTake() {
      if (!ctx) return
      take = { start: ctx.currentTime, notes: [] }
    },
    addLoop(step: number, voices: VoiceName[]) {
      if (!ctx || !take) return
      const at = ctx.currentTime - take.start
      for (const voice of voices) take.notes.push({ at, step: Math.round(step), voice })
    },
    endTake() {
      const t = take
      take = null
      if (!ctx || !t || !t.notes.length) return 0
      // The take's length is how long it was played, never shorter than 2s; it starts again now.
      const now = ctx.currentTime
      const period = Math.max(2, now - t.start)
      const id = takes++
      for (const n of t.notes) {
        const note = KEYS[((n.step % KEYS.length) + KEYS.length) % KEYS.length] + 12 * Math.floor(n.step / KEYS.length)
        const phase = n.at / period
        loops.push({ voice: n.voice, note, period, offset: 0, stage: 0, vel: 0.75, user: true, take: id, phase })
        next.push(now + n.at)
      }
      // Too many notes: whole oldest takes go.
      while (loops.filter((l) => l.user).length > MAX_ADDED) {
        const oldest = Math.min(...loops.filter((l) => l.user).map((l) => l.take ?? 0))
        for (let k = loops.length - 1; k >= 0; k--)
          if (loops[k].user && loops[k].take === oldest) {
            loops.splice(k, 1)
            next.splice(k, 1)
          }
      }
      return t.notes.length
    },
    setVoice(i: number, voice: VoiceName) {
      const l = loops[i]
      if (!l || l.voice === voice) return
      l.voice = voice
      l.touched = true
      applyVoiceLevels()
    },
    clearAdded() {
      for (let k = loops.length - 1; k >= 0; k--)
        if (loops[k].user) {
          loops.splice(k, 1)
          next.splice(k, 1)
        }
    },
    sampled() {
      return [...real]
    },
    elapsed() {
      return ctx ? ctx.currentTime : 0
    },
    onNote(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    destroy() {
      listeners.clear()
      destroyed = true
      playing = false
      window.clearTimeout(timer)
      window.clearTimeout(stopTimer)
      document.removeEventListener('visibilitychange', onVisibility)
      if (ctx) void ctx.close()
      ctx = null
    },
  }
}
