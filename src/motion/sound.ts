// A generative ambient soundtrack, synthesised live (no audio files). The idea is the old
// "systems music" trick: a handful of notes, each looping at its own incommensurable period, so
// they drift in and out of phase and the piece never quite repeats. Here the loops are grouped
// into four voices that arrive stage by stage with the Process section: piano alone (Sketch),
// then vibes, then cello, then bass, and every loop at once for the stack.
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
  /** Silences every loop (score and the listener's: theirs are removed), or brings the score
   *  back. The listener's new takes always play. */
  clearAll(): void
  restore(): void
  /** Whether the score's loops have been cleared. */
  readonly cleared: boolean
  /** The rack's knobs, each 0..1; 0.5 is the mix as tuned. A voice's control is its level. */
  readonly controls: Record<Control, number>
  setControl(name: Control, value: number): void
  /** Voices now playing recordings rather than the synth. */
  sampled(): VoiceName[]
  /** Seconds of music played so far (the deck's tape counter). */
  elapsed(): number
  /** Called as each looped note sounds, with its voice. Returns an unsubscribe. */
  onNote(fn: (voice: VoiceName) => void): () => void
  /** The beat's style, and every style in order with its name. */
  readonly beatStyle: BeatStyle
  setBeatStyle(style: BeatStyle): void
  beatStyles(): { id: BeatStyle; name: string; short: string }[]
  /** Called as each kick and snare of the beat sounds. Returns an unsubscribe. */
  onHit(fn: (part: 'kick' | 'snare') => void): () => void
  destroy(): void
}

export type VoiceName = 'piano' | 'vibes' | 'cello' | 'bass'
export type Control = 'bed' | 'wow' | 'drive' | 'rate' | 'depth' | 'size' | 'echo' | 'beat' | 'dust' | VoiceName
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
  { voice: 'vibes', note: 76, period: 28.3, offset: 3.5, stage: -1, ambient: true, vel: 0.7 }, // E5
  { voice: 'piano', note: 74, period: 33.1, offset: 7.0, stage: -1, ambient: true, vel: 0.7 }, // D5

  // 0 Sketch: piano alone, sparse.
  { voice: 'piano', note: 66, period: 19.3, offset: 1.5, stage: 0, vel: 0.8 }, // F#4
  { voice: 'piano', note: 69, period: 23.9, offset: 6.2, stage: 0, vel: 0.7 }, // A4
  { voice: 'piano', note: 76, period: 29.7, offset: 11.0, stage: 0, vel: 0.6 }, // E5
  { voice: 'piano', note: 59, period: 34.1, offset: 3.4, stage: 0, vel: 0.8 }, // B3
  { voice: 'piano', note: 73, period: 41.3, offset: 17.8, stage: 0, vel: 0.6 }, // C#5

  // 1 Structure: + vibes.
  { voice: 'vibes', note: 64, period: 27.7, offset: 4.1, stage: 1, vel: 0.8 }, // E4
  { voice: 'vibes', note: 71, period: 31.9, offset: 12.3, stage: 1, vel: 0.7 }, // B4
  { voice: 'vibes', note: 68, period: 37.1, offset: 20.0, stage: 1, vel: 0.7 }, // G#4
  { voice: 'vibes', note: 78, period: 43.7, offset: 8.0, stage: 1, vel: 0.5 }, // F#5

  // 2 Code: + cello.
  { voice: 'cello', note: 50, period: 36.1, offset: 5.5, stage: 2, vel: 0.9 }, // D3
  { voice: 'cello', note: 57, period: 44.9, offset: 22.0, stage: 2, vel: 0.8 }, // A3
  { voice: 'cello', note: 54, period: 52.3, offset: 13.0, stage: 2, vel: 0.7 }, // F#3

  // 3 Ship: + bass, under the cello.
  { voice: 'bass', note: 38, period: 51.7, offset: 15.0, stage: 3, vel: 0.9 }, // D2
  { voice: 'bass', note: 33, period: 58.3, offset: 30.0, stage: 3, vel: 0.85 }, // A1
  { voice: 'bass', note: 42, period: 61.1, offset: 26.0, stage: 3, vel: 0.7 }, // F#2

  // 4 The stack: everything above, plus a few more to fill it out.
  { voice: 'piano', note: 68, period: 26.3, offset: 14.0, stage: 4, vel: 0.6 }, // G#4
  { voice: 'vibes', note: 73, period: 33.7, offset: 6.0, stage: 4, vel: 0.6 }, // C#5
  { voice: 'cello', note: 59, period: 40.3, offset: 18.0, stage: 4, vel: 0.7 }, // B3
  { voice: 'bass', note: 40, period: 55.3, offset: 40.0, stage: 4, vel: 0.75 }, // E2
]

// Notes pluck() and nudge() pick from: the palette in the upper octaves, low to high.
// Each voice's register for played notes: cello an octave down, bass two, the rest as written.
const SHIFT: Record<VoiceName, number> = { piano: 0, vibes: 0, cello: -12, bass: -24 }
// The synth keys: D Lydian from D4 (D E F# G# A B C#).
const KEYS = [62, 64, 66, 68, 69, 71, 73]
const SPARKLE = [69, 71, 73, 74, 76, 78, 80, 81, 83, 85, 86, 88] // A4 .. E6

// Per-voice level trims, so the sum of everything at once stays well under clipping.
const VOICE_TRIM: Record<VoiceName, number> = { piano: 1, vibes: 0.85, cello: 0.7, bass: 0.8 }
const VOICES: VoiceName[] = ['piano', 'vibes', 'cello', 'bass']
// Where each voice stands, so they don't all sit in one place in the mix. Front: more of the
// direct sound, less hall, and a longer gap before the hall answers (pre). Back: mostly hall,
// darker (air, a high shelf in dB). Each gets its own part of the spectrum (hp, and a dip where
// its neighbour lives), its own side (pan) and width (how far its loops spread from there), and
// its own share of the tape echo. dry/wet/echo scale the shared sends (1 = as before).
//   piano: in front, a touch left; leaves the low mids to the cello.
//   cello: the tenor line, near the middle; leaves the piano's middle and the bass its floor.
//   vibes: mid-stage, right; above the cello and piano bodies, the echo's main voice.
//   bass: the floor, dead centre and close, barely any hall or echo (a wet bass is mud).
const STAGE: Record<
  VoiceName,
  { pan: number; width: number; dry: number; wet: number; pre: number; echo: number; hp: number; dip: [number, number]; air: number }
> = {
  piano: { pan: -0.12, width: 0.6, dry: 2, wet: 0.55, pre: 0.035, echo: 1, hp: 90, dip: [260, -3], air: 0 },
  cello: { pan: 0.04, width: 0.35, dry: 1.4, wet: 0.75, pre: 0.025, echo: 0.4, hp: 110, dip: [900, -2.5], air: -3 },
  vibes: { pan: 0.3, width: 0.55, dry: 1, wet: 0.95, pre: 0.015, echo: 1.4, hp: 240, dip: [520, -2], air: -1 },
  bass: { pan: 0, width: 0.08, dry: 1.6, wet: 0.2, pre: 0.03, echo: 0.08, hp: 30, dip: [420, -2.5], air: -6 },
}
// Every knob on the rack starts as tuned.
export const CONTROLS: Record<Control, number> = {
  bed: 0.5,
  wow: 0.5,
  drive: 0.5,
  rate: 0.5,
  depth: 0.5,
  size: 0.5,
  echo: 0.5,
  // The beat plays from the start (a play button should sound like music); the knob takes it out.
  beat: 0.5,
  dust: 0.5,
  piano: 0.5,
  vibes: 0.5,
  cello: 0.5,
  bass: 0.5,
}

// Loud enough to hear on laptop speakers; the compressor ahead of it keeps the busiest stage clean.
const MASTER_GAIN = 1.4
const LOWPASS_BASE = 2800
const LOWPASS_OPEN = 7000
const LOOKAHEAD = 1.5 // seconds of notes scheduled ahead
const TICK_MS = 100
const FADE_VOICE = 1 // time constant: ~3s to settle

// The tape-and-hall production (the default) or the original clean chain, to compare: ?classic.
const CLASSIC = typeof location !== 'undefined' && new URLSearchParams(location.search).has('classic')

const midiFreq = (n: number): number => 440 * Math.pow(2, (n - 69) / 12)
const rand = (a: number, b: number): number => a + Math.random() * (b - a)
/** A control's value (0..1) mapped through three points: off, as tuned (0.5), full. */
const dial = (v: number, lo: number, mid: number, hi: number): number =>
  v < 0.5 ? lo + (mid - lo) * (v / 0.5) : mid + (hi - mid) * ((v - 0.5) / 0.5)

// Reverb impulse: stereo exponentially decaying noise, ~4.5s (decays ~60dB over its length).
// The classic, bright room (?classic).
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

// A long, dark hall: the tail darkens as it decays (a one-pole lowpass closing over its length),
// the way a real room swallows the highs first. A short pre-delay keeps the attacks clear, and
// the two channels are independent noise, so it's wide.
function makeHall(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const sr = ctx.sampleRate
  const len = Math.floor(sr * seconds)
  const pre = Math.floor(sr * 0.035)
  const buf = ctx.createBuffer(2, len, sr)
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c)
    let y = 0
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / (len - pre)
      // Cutoff falls from ~9 kHz to ~600 Hz across the tail.
      const fc = 9000 * Math.pow(600 / 9000, Math.min(1, t * 1.4))
      const a = 1 - Math.exp((-2 * Math.PI * fc) / sr)
      y += a * (Math.random() * 2 - 1 - y)
      const fadeIn = Math.min(1, (i - pre) / (sr * 0.06))
      // The lowpass takes level as it closes; 1/sqrt(a) gives it back, so it's the tone that falls.
      d[i] = y * Math.exp(-6.9 * t) * fadeIn * Math.min(4, 0.6 / Math.sqrt(a))
    }
  }
  return buf
}

// A soft tape-style saturation curve: tanh, normalised so unity in is about unity out.
function tapeCurve(drive: number): Float32Array<ArrayBuffer> {
  const n = 2048
  const curve = new Float32Array(new ArrayBuffer(n * 4))
  const k = Math.tanh(drive)
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1
    curve[i] = Math.tanh(x * drive) / k
  }
  return curve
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
  const attack = CLASSIC ? 1.2 : 1.8
  const hold = CLASSIC ? rand(2, 3) : rand(4, 6)
  const rel = CLASSIC ? 2.5 : 4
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

// Vibes: a vibraphone. Its bars ring at the note and, much fainter and shorter, two octaves up
// (the 1:4 tuning real bars are cut to), struck with a soft mallet (a breath of filtered
// noise), and the motor's slow tremolo on the lot. Long ring, no swell. Peak <= 0.1.
// The motor's rate and depth, each 0..1 (0.5 as tuned). Read as each note is struck.
const motor = { rate: 0.5, depth: 0.5 }
/** The motor's speed in Hz (the rack's Tremolo lamp beats at it too). */
export const motorHz = (): number => dial(motor.rate, 1.2, 4, 8)
const vibes: Voice = (ctx, out, f, t, vel) => {
  const ring = CLASSIC ? rand(3, 4) : rand(5, 7)
  const end = t + ring + 0.2
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.linearRampToValueAtTime(0.1 * vel, t + 0.006)
  g.gain.exponentialRampToValueAtTime(0.0001, t + ring)
  // The motor: amplitude tremolo, a few times a second.
  const trem = ctx.createGain()
  const swing = dial(motor.depth, 0, 0.2, 0.7)
  trem.gain.value = 1 - swing
  const spin = ctx.createOscillator()
  spin.frequency.value = motorHz() * rand(0.9, 1.1)
  const depth = ctx.createGain()
  depth.gain.value = swing
  spin.connect(depth).connect(trem.gain)
  g.connect(trem).connect(out)
  const nodes: AudioNode[] = [g, trem, spin, depth]
  const bar = (ratio: number, level: number, decay: number) => {
    const o = ctx.createOscillator()
    o.frequency.value = f * ratio
    const og = ctx.createGain()
    og.gain.setValueAtTime(level, t)
    og.gain.exponentialRampToValueAtTime(0.0001, t + decay)
    o.connect(og).connect(g)
    o.start(t)
    o.stop(end)
    nodes.push(o, og)
    return o
  }
  const root = bar(1, 0.85, ring)
  bar(4, 0.18, ring * 0.25)
  bar(10, 0.04, 0.35)
  // The mallet: 30ms of noise, band-passed around the note.
  const len = Math.floor(ctx.sampleRate * 0.03)
  const buf = ctx.createBuffer(1, len, ctx.sampleRate)
  const d = buf.getChannelData(0)
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2
  const hit = ctx.createBufferSource()
  hit.buffer = buf
  const bp = ctx.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.value = Math.min(6000, f * 3)
  bp.Q.value = 1.2
  const hg = ctx.createGain()
  hg.gain.value = 0.35
  hit.connect(bp).connect(hg).connect(g)
  hit.start(t)
  nodes.push(hit, bp, hg)
  spin.start(t)
  spin.stop(end)
  finish(root, nodes)
}

// Bass: a warm, round lo-fi bass. A sine for the weight, a quieter triangle an octave up for
// the note you actually hear on small speakers, through a lowpass that's bright on the pluck and
// closes as it rings, and a touch of grit. Plucked, held a while, let go. Peak <= 0.055 (low
// notes carry far more energy than the others' peaks suggest).
const bass: Voice = (ctx, out, f, t, vel) => {
  const hold = CLASSIC ? rand(1.5, 2.2) : rand(2.5, 3.5)
  const rel = CLASSIC ? 0.8 : 1.4
  const end = t + hold + rel + 0.1
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.linearRampToValueAtTime(0.055 * vel, t + 0.012)
  g.gain.setTargetAtTime(0.032 * vel, t + 0.03, 0.35) // the pluck settles
  g.gain.setTargetAtTime(0.0001, t + hold, rel / 4)
  const lp = ctx.createBiquadFilter()
  lp.type = 'lowpass'
  lp.Q.value = 1.4
  lp.frequency.setValueAtTime(Math.min(2400, f * 14), t)
  lp.frequency.setTargetAtTime(Math.max(180, f * 3), t + 0.01, 0.25)
  const grit = ctx.createWaveShaper()
  grit.curve = tapeCurve(1.4)
  const low = ctx.createOscillator()
  low.frequency.value = f
  const up = ctx.createOscillator()
  up.type = 'triangle'
  up.frequency.value = f * 2
  up.detune.value = rand(-4, 4)
  const ug = ctx.createGain()
  ug.gain.value = 0.35
  low.connect(lp)
  up.connect(ug).connect(lp)
  lp.connect(grit).connect(g).connect(out)
  for (const o of [low, up]) {
    o.start(t)
    o.stop(end)
  }
  finish(low, [low, up, ug, lp, grit, g])
}

const SYNTH: Record<VoiceName, Voice> = { piano, vibes, cello, bass }

// Recorded notes, swapped in for the synth voice once they've loaded (vibes and bass stay
// synthesised). Piano: Salamander Grand Piano by Alexander Holm, CC BY 3.0. Cello section:
// VSCO 2 Community Edition by Versilian Studios, CC0. Trimmed, mono, AAC (public/sound/).
const SAMPLES: Partial<Record<VoiceName, Record<string, number>>> = {
  piano: { A3: 57, C4: 60, Ds4: 63, Fs4: 66, A4: 69, C5: 72, Ds5: 75, Fs5: 78 },
  cello: { D2: 38, F2: 41, A2: 45, C3: 48, E3: 52, G3: 55 },
}
// Each recording's level against its synth stand-in, and how it starts (cello swells in).
const SAMPLE_PEAK: Partial<Record<VoiceName, number>> = { piano: 0.1, cello: 0.075 }
const SAMPLE_ATTACK: Partial<Record<VoiceName, number>> = { piano: 0.004, cello: 0.35 }

// The beat: a recorded kit (Pearl Master Studio Pack 1 by enoe, CC BY 3.0, via oramics/sampled),
// played by the engine rather than as a loop, in one of a few styles, each at its own tempo; the
// loops snap to whichever is playing. Pitched down a touch and dulled in the mix (the Dust knob).
const DRUM_FILES = ['kick', 'snare1', 'snare2', 'snare3', 'hat', 'openhat'] as const
type Drum = (typeof DRUM_FILES)[number]
const DRUM_RATE = 0.94
const DRUM_LEVEL: Record<Drum, number> = { kick: 0.16, snare1: 0.1, snare2: 0.1, snare3: 0.1, hat: 0.045, openhat: 0.04 }
// A style: its tempo and swing (where the off-sixteenth falls between its neighbours; 0.5 is
// straight), four bars of kicks (sixteenths 0..15), where the snare falls and how late, ghost
// snares and how often, the hats (eighths or sixteenths, how often a ghost sixteenth slips in,
// where they open: all bars, or the last), and how hard the voices duck under the kick.
export type BeatStyle = 'lofi' | 'break' | 'techno' | 'halftime'
interface Style {
  name: string
  short?: string // for a phone's key cap
  bpm: number
  swing: number
  kicks: number[][]
  snares: number[]
  snareVel: number
  late: number
  ghosts: number[]
  ghostP: number
  hats: 8 | 16
  hatGhostP: number
  open: number[]
  openAll: boolean
  duck: number
  level: number // so the busier styles land as loud as the sparse ones
}
const STYLES: Record<BeatStyle, Style> = {
  // Lazy and swung, the snare dragging behind.
  lofi: { name: 'Lo-fi', bpm: 72, swing: 0.62, kicks: [[0, 10], [0, 7, 10], [0, 10], [0, 3, 10, 11]], snares: [4, 12], snareVel: 1, late: 0.014, ghosts: [7, 15], ghostP: 0.3, hats: 8, hatGhostP: 0.22, open: [14], openAll: false, duck: 0.3, level: 1 },
  // A busy, syncopated break: the kick dancing round the snare, ghost notes all over.
  break: { name: 'Break', bpm: 94, swing: 0.55, kicks: [[0, 2, 10, 11], [0, 2, 10], [0, 2, 10, 11], [0, 6, 10, 15]], snares: [4, 12], snareVel: 1, late: 0.006, ghosts: [7, 9, 14], ghostP: 0.55, hats: 8, hatGhostP: 0.15, open: [14], openAll: false, duck: 0.22, level: 0.8 },
  // Four on the floor, straight: open hats on the offbeat, sixteenths ticking, a deep pump.
  techno: { name: 'Techno', bpm: 118, swing: 0.5, kicks: [[0, 4, 8, 12], [0, 4, 8, 12], [0, 4, 8, 12], [0, 4, 8, 12, 14]], snares: [4, 12], snareVel: 0.6, late: 0, ghosts: [], ghostP: 0, hats: 16, hatGhostP: 0, open: [2, 6, 10, 14], openAll: true, duck: 0.45, level: 0.55 },
  // Half time: one snare a bar, on the three; a slow, heavy sway.
  halftime: { name: 'Half-time', short: 'Half', bpm: 80, swing: 0.56, kicks: [[0, 7], [0, 3, 7], [0, 7, 10], [0, 7, 13]], snares: [8], snareVel: 1, late: 0.02, ghosts: [14], ghostP: 0.3, hats: 8, hatGhostP: 0.1, open: [], openAll: false, duck: 0.25, level: 1 },
}
const STYLE_ORDER: BeatStyle[] = ['lofi', 'break', 'techno', 'halftime']
const LOOK_BEAT = 0.3 // seconds of beat scheduled ahead (short, so it stops promptly)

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
    mix: () => ({ piano: 0, vibes: 0, cello: 0, bass: 0 }),
    elapsed: () => 0,
    onNote: () => () => {},
    onHit: () => () => {},
    beatStyle: 'lofi',
    setBeatStyle: () => {},
    beatStyles: () => [],
    loops: () => [],
    sampled: () => [],
    beginTake: () => {},
    addLoop: () => {},
    endTake: () => 0,
    recording: false,
    setVoice: () => {},
    clearAdded: () => {},
    clearAll: () => {},
    restore: () => {},
    cleared: false,
    controls: { ...CONTROLS },
    setControl: () => {},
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
  // Each voice's channel (its level knob), and the way in for its notes that skip the stage fades.
  const chan = {} as Record<VoiceName, GainNode>
  const direct = {} as Record<VoiceName, GainNode>
  // The drums' way in, and each voice's duck (dipped under the kick).
  let drumBus: GainNode | null = null
  const ducks: GainNode[] = []
  let samples: Float32Array<ArrayBuffer>

  let playing = false
  // This instance's loops: the score, plus whatever the listener adds.
  const loops: Loop[] = LOOPS.map((l) => ({ ...l }))
  // The three ambient loops start as three different instruments, picked fresh each visit, each
  // on a note that voice already plays in the score (so it sits in that voice's register).
  {
    const pool: VoiceName[] = ['piano', 'vibes', 'cello', 'bass']
    for (let k = pool.length - 1; k > 0; k--) {
      const j = Math.floor(Math.random() * (k + 1))
      ;[pool[k], pool[j]] = [pool[j], pool[k]]
    }
    loops
      .filter((l) => l.ambient)
      .forEach((l, k) => {
        const voice = pool[k % pool.length]
        const from = LOOPS.filter((s) => !s.ambient && s.voice === voice)
        const pick = from[Math.floor(Math.random() * from.length)]
        l.voice = voice
        l.note = pick.note
        l.vel = pick.vel
      })
  }
  // The listener's notes, all takes together; past this the oldest take makes way.
  const MAX_ADDED = 64
  let take: { start: number; notes: { at: number; step: number; voice: VoiceName }[] } | null = null
  let takes = 0
  let userVolume = 0.8
  // The tone controls, and the parts of the graph they move (filled in by build()).
  const controls: Record<Control, number> = { ...CONTROLS }
  const dials: {
    wet?: GainNode
    dry?: GainNode
    send?: GainNode
    wobble: [AudioParam, number][]
    drive?: GainNode
    makeup?: GainNode
    hiss?: GainNode
    bed?: GainNode
    beat?: GainNode
    drumTone?: BiquadFilterNode
    drumDrive?: GainNode
    crackle?: GainNode
  } = { wobble: [] }
  function applyControls(): void {
    if (!ctx) return
    const now = ctx.currentTime
    const to = (p: AudioParam | undefined, v: number) => {
      if (!p) return
      p.cancelScheduledValues(now)
      p.setTargetAtTime(v, now, 0.15)
    }
    // Space. Size: from a dry room to a wash (0.5 is the hall as tuned). Echo: how much goes
    // to the tape echo.
    const sp = controls.size
    to(dials.wet?.gain, dial(sp, 0.08, CLASSIC ? 0.85 : 0.6, 1.05))
    to(dials.dry?.gain, dial(sp, 0.5, CLASSIC ? 0.2 : 0.22, 0.1))
    to(dials.send?.gain, dial(controls.echo, 0, 0.22, 0.5))
    // Tape. Wow: the wobble and flutter. Drive: the saturator, and the hiss with it.
    const w = dial(controls.wow, 0, 1, 2.6)
    for (const [param, base] of dials.wobble) to(param, base * w)
    const drive = dial(controls.drive, 0.55, 0.9, 2.2)
    to(dials.drive?.gain, drive)
    to(dials.makeup?.gain, Math.sqrt(0.9 / drive))
    to(dials.hiss?.gain, dial(controls.drive, 0, 0.006, 0.018))
    // The bed: the drone under it all, from silent to a clear pad.
    to(dials.bed?.gain, dial(controls.bed, 0, 0.007, 0.03))
    // The beat: its level (0 is off), and Dust: how dull, driven and crackly the kit is.
    to(dials.beat?.gain, dial(controls.beat, 0, 1, 1.8))
    to(dials.drumTone?.frequency, dial(controls.dust, 9000, 3600, 1500))
    to(dials.drumDrive?.gain, dial(controls.dust, 1, 1.8, 3.4))
    to(dials.crackle?.gain, controls.beat > 0.01 ? dial(controls.dust, 0, 0.012, 0.035) : 0)
    motor.rate = controls.rate
    motor.depth = controls.depth
    // Each voice's level: off, as tuned, nearly twice as loud.
    for (const v of VOICES) to(chan[v]?.gain, dial(controls[v], 0, 1, 1.8))
  }
  const listeners = new Set<(voice: VoiceName) => void>()
  // What each voice plays through: the synth at first, its recordings once they've arrived.
  const instruments: Record<VoiceName, Voice> = { ...SYNTH }
  const real = new Set<VoiceName>()
  const drums: Partial<Record<Drum, AudioBuffer>> = {}
  const hitListeners = new Set<(part: 'kick' | 'snare') => void>()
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
    Promise.all(
      DRUM_FILES.map(async (d) => {
        const res = await fetch(`/sound/drums-${d}.m4a`)
        if (!res.ok) throw new Error(String(res.status))
        drums[d] = await c.decodeAudioData(await res.arrayBuffer())
      }),
    ).catch(() => {}) // no kit: the Beat knob just stays quiet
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

  // Cleared from the player: only the listener's own loops play until the score is restored.
  let cleared = false
  const active = (l: Loop): boolean =>
    !!l.user || (!cleared && (stage < 0 ? !!l.ambient : !l.ambient && l.stage <= stage))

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

    // Tape colour, between the mix and the master filter: a wobbling delay (slow wow and a
    // faint flutter, so pitches drift a few cents like a loop on a tape machine) into a soft
    // saturator. Classic: a straight wire.
    const colour = c.createGain()
    let colourOut: AudioNode = colour
    if (!CLASSIC) {
      const wobble = c.createDelay(0.1)
      wobble.delayTime.value = 0.012
      const lfo = (hz: number, depth: number) => {
        const o = c.createOscillator()
        o.frequency.value = hz
        const g = c.createGain()
        g.gain.value = depth
        o.connect(g).connect(wobble.delayTime)
        o.start()
        dials.wobble.push([g.gain, depth])
      }
      lfo(0.23, 0.0024) // wow
      lfo(0.071, 0.0016) // a slower drift on top
      lfo(5.7, 0.00008) // flutter
      const sat = c.createWaveShaper()
      sat.curve = tapeCurve(1.6)
      sat.oversample = '2x'
      const into = c.createGain()
      into.gain.value = 0.9
      // Driven harder, the saturator gets louder too: the makeup gain holds the level.
      const makeup = c.createGain()
      colour.connect(wobble).connect(into).connect(sat).connect(makeup)
      colourOut = makeup
      dials.drive = into
      dials.makeup = makeup
    }

    // Voices and one-shots meet at a bus, which splits into a dry path and the reverb.
    const bus = c.createGain()
    const convolver = c.createConvolver()
    convolver.buffer = CLASSIC ? makeImpulse(c, 4.5) : makeHall(c, 9)
    const wet = c.createGain()
    wet.gain.value = CLASSIC ? 0.85 : 0.6
    const dry = c.createGain()
    dry.gain.value = CLASSIC ? 0.2 : 0.22
    bus.connect(dry).connect(colour)
    bus.connect(convolver).connect(wet).connect(colour)
    dials.wet = wet
    dials.dry = dry
    if (!CLASSIC) {
      // Tape echo: two long delays, one a side, each feeding the other through a darkening
      // filter, so a note comes back a few times, softer and duller each time, and into the hall.
      const send = c.createGain()
      send.gain.value = 0.22
      dials.send = send
      const merge = c.createChannelMerger(2)
      const [dl, dr] = [2.31, 3.47].map((time) => {
        const d = c.createDelay(5)
        d.delayTime.value = time
        return d
      })
      const tone = () => {
        const lp = c.createBiquadFilter()
        lp.type = 'lowpass'
        lp.frequency.value = 2200
        const hp = c.createBiquadFilter()
        hp.type = 'highpass'
        hp.frequency.value = 180
        lp.connect(hp)
        return [lp, hp] as const
      }
      const [lpl, hpl] = tone()
      const [lpr, hpr] = tone()
      const fbl = c.createGain()
      const fbr = c.createGain()
      fbl.gain.value = fbr.gain.value = 0.42
      bus.connect(send)
      send.connect(dl)
      dl.connect(lpl)
      hpl.connect(fbl).connect(dr) // ping: left into right
      dr.connect(lpr)
      hpr.connect(fbr).connect(dl) // pong: right into left
      hpl.connect(merge, 0, 0)
      hpr.connect(merge, 0, 1)
      const echo = c.createGain()
      echo.gain.value = 0.35
      merge.connect(echo)
      echo.connect(colour)
      echo.connect(convolver)

      // Hiss: a loop of pink-ish noise, very low, after the compressor so it never pumps.
      const len = c.sampleRate * 4
      const nb = c.createBuffer(2, len, c.sampleRate)
      for (let ch = 0; ch < 2; ch++) {
        const d = nb.getChannelData(ch)
        let b0 = 0, b1 = 0, b2 = 0
        for (let i = 0; i < len; i++) {
          const w = Math.random() * 2 - 1
          b0 = 0.997 * b0 + w * 0.029
          b1 = 0.985 * b1 + w * 0.032
          b2 = 0.95 * b2 + w * 0.048
          d[i] = (b0 + b1 + b2 + w * 0.02) * 0.5
        }
      }
      const hiss = c.createBufferSource()
      hiss.buffer = nb
      hiss.loop = true
      const hissTone = c.createBiquadFilter()
      hissTone.type = 'bandpass'
      hissTone.frequency.value = 5000
      hissTone.Q.value = 0.4
      const hissLevel = c.createGain()
      hissLevel.gain.value = 0.006
      dials.hiss = hissLevel
      hiss.connect(hissTone).connect(hissLevel).connect(master)
      hiss.start()

      // A bed under it all: D and A, very quiet, breathing through a slow filter, so the gaps
      // between notes are never quite empty.
      const bed = c.createGain()
      bed.gain.value = 0.007
      dials.bed = bed
      const bedTone = c.createBiquadFilter()
      bedTone.type = 'lowpass'
      bedTone.frequency.value = 420
      bedTone.Q.value = 0.7
      const breathe = c.createOscillator()
      breathe.frequency.value = 0.041
      const breadth = c.createGain()
      breadth.gain.value = 220
      breathe.connect(breadth).connect(bedTone.frequency)
      breathe.start()
      for (const [n, cents, pan] of [[50, -4, -0.4], [50, 5, 0.4], [57, -3, 0.25], [57, 6, -0.25], [38, 0, 0]] as const) {
        const o = c.createOscillator()
        o.type = n === 38 ? 'sine' : 'triangle'
        o.frequency.value = midiFreq(n)
        o.detune.value = cents
        const p = c.createStereoPanner()
        p.pan.value = pan
        o.connect(p).connect(bedTone)
        o.start()
      }
      bedTone.connect(bed).connect(bus)
    }
    colourOut.connect(lowpass)
    lowpass.connect(comp).connect(master).connect(c.destination)
    master.connect(analyser)

    fx = c.createGain()
    fx.connect(bus)
    for (const v of VOICES) {
      chan[v] = c.createGain()
      if (CLASSIC) chan[v].connect(bus)
      else {
        // The voice's strip: its part of the spectrum, its side, then its own sends to the dry
        // path, the hall (after its pre-delay) and the tape echo.
        const st = STAGE[v]
        const filter = (type: BiquadFilterType, f: number, gain = 0, q = 0.7) => {
          const b = c.createBiquadFilter()
          b.type = type
          b.frequency.value = f
          b.gain.value = gain
          b.Q.value = q
          return b
        }
        const pan = c.createStereoPanner()
        pan.pan.value = st.pan
        chan[v]
          .connect(filter('highpass', st.hp))
          .connect(filter('peaking', st.dip[0], st.dip[1], 0.9))
          .connect(filter('highshelf', 3200, st.air))
          .connect(pan)
        // Ducked a little under each kick when the beat's in: the lo-fi pump.
        const duck = c.createGain()
        pan.connect(duck)
        ducks.push(duck)
        const send = (k: number, to: AudioNode) => {
          const g = c.createGain()
          g.gain.value = k
          duck.connect(g).connect(to)
          return g
        }
        send(st.dry, dry)
        const pre = c.createDelay(0.2)
        pre.delayTime.value = st.pre
        send(st.wet, pre)
        pre.connect(convolver)
        if (dials.send) send(st.echo, dials.send)
      }
      const g = c.createGain()
      g.gain.value = 0
      g.connect(chan[v])
      voiceGain[v] = g
      direct[v] = c.createGain()
      direct[v].connect(chan[v])
    }
    // The beat: up close and mostly dry, under the piano. Kept out of the low rumble, dulled and
    // pushed into a soft clip by Dust, a touch of the hall, then through the tape with the rest.
    {
      drumBus = c.createGain()
      const hp = c.createBiquadFilter()
      hp.type = 'highpass'
      hp.frequency.value = 38
      const tone = c.createBiquadFilter()
      tone.type = 'lowpass'
      tone.frequency.value = 3600
      tone.Q.value = 0.6
      const into = c.createGain()
      into.gain.value = 1.8
      const sat = c.createWaveShaper()
      sat.curve = tapeCurve(2.2)
      const level = c.createGain()
      level.gain.value = 0
      dials.beat = level
      dials.drumTone = tone
      dials.drumDrive = into
      // The clip is loud: brought back down so the kit sits under the instruments.
      const trim = c.createGain()
      trim.gain.value = 0.3
      drumBus.connect(hp).connect(tone).connect(into).connect(sat).connect(trim).connect(level)
      level.connect(colour)
      const verb = c.createGain()
      verb.gain.value = 0.12
      level.connect(verb).connect(convolver)
      // Vinyl crackle: sparse pops and ticks, looped, only while the beat is in.
      const len = c.sampleRate * 5
      const cb = c.createBuffer(2, len, c.sampleRate)
      for (let ch = 0; ch < 2; ch++) {
        const d = cb.getChannelData(ch)
        let env = 0
        for (let i = 0; i < len; i++) {
          if (Math.random() < 0.0004) env = Math.random() ** 3 * (Math.random() < 0.08 ? 1 : 0.35)
          d[i] = (Math.random() * 2 - 1) * env
          env *= 0.86
        }
      }
      const crackle = c.createBufferSource()
      crackle.buffer = cb
      crackle.loop = true
      const ctone = c.createBiquadFilter()
      ctone.type = 'bandpass'
      ctone.frequency.value = 2600
      ctone.Q.value = 0.5
      const cg = c.createGain()
      cg.gain.value = 0
      dials.crackle = cg
      crackle.connect(ctone).connect(cg).connect(master)
      crackle.start()
    }
    applyVoiceLevels(true)
    applyControls()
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

  // Each loop has its own place across the stereo field, kept for its life: low notes nearer
  // the middle, high ones further out, sides alternating. One panner per loop and destination.
  const panners = new Map<string, AudioNode>()
  function place(i: number, out: AudioNode): AudioNode {
    if (CLASSIC || !ctx) return out
    const v = loops[i].voice
    const key = `${i}:${out === fx ? 'fx' : out === direct[v] ? `direct:${v}` : v}`
    let p = panners.get(key)
    if (!p) {
      const sp = ctx.createStereoPanner()
      // Within the voice's own width (its strip sets which side it's on).
      const spread = Math.min(0.85, 0.25 + Math.max(0, loops[i].note - 45) / 45) * (out === fx ? 1 : STAGE[v].width)
      sp.pan.value = (i % 2 ? 1 : -1) * spread * (0.6 + ((i * 0.37) % 0.4))
      sp.connect(out)
      panners.set(key, sp)
      p = sp
    }
    return p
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
          const out = l.user || l.touched ? direct[l.voice] : voiceGain[l.voice]
          // Played, not sequenced: a little early or late and a little louder or softer each
          // time (the loop's own clock doesn't move, so it never drifts off its period).
          const late = CLASSIC ? 0 : rand(-0.06, 0.09)
          // With the beat in, onto its grid instead (and only a little behind it).
          const at = beatZero ? onGrid(t, now) + rand(0, 0.02) : Math.max(t + late, now)
          const vel = CLASSIC ? l.vel : l.vel * rand(0.82, 1.08)
          instruments[l.voice](ctx!, place(i, out), midiFreq(l.note + (l.user ? SHIFT[l.voice] : 0)), at, vel)
          if (listeners.size) {
            const voice = l.voice
            window.setTimeout(() => listeners.forEach((fn) => fn(voice)), Math.max(0, (at - now) * 1000))
          }
        }
      })
      drumTick(now)
    }
    timer = window.setTimeout(tick, TICK_MS)
  }

  // The beat's clock: the next sixteenth's time and which one it is (counted over four bars).
  let beatAt = 0
  let beatStep = 0
  let style: BeatStyle = 'lofi'
  let STEP = 60 / STYLES[style].bpm / 4 // a sixteenth, at the style's tempo
  // When the beat's first sixteenth fell (0 while it's out): the loops' notes snap to its eighths.
  let beatZero = 0
  const onGrid = (t: number, now: number): number => {
    const e = 2 * STEP
    let g = beatZero + Math.round((t - beatZero) / e) * e
    while (g < now) g += e
    return g
  }
  let openHat: AudioBufferSourceNode | null = null
  function hit(d: Drum, t: number, vel: number): AudioBufferSourceNode | null {
    const buf = drums[d]
    if (!ctx || !drumBus || !buf) return null
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.playbackRate.value = DRUM_RATE * rand(0.99, 1.01)
    const g = ctx.createGain()
    g.gain.value = DRUM_LEVEL[d] * vel * STYLES[style].level
    src.connect(g).connect(drumBus)
    src.start(t)
    src.onended = () => g.disconnect()
    return src
  }
  function drumTick(now: number): void {
    if (controls.beat < 0.01 || !drums.kick || CLASSIC) {
      beatAt = beatZero = 0
      return
    }
    // Brought in: start on a fresh bar, just ahead.
    if (!beatAt || beatAt < now - 0.2) {
      beatAt = beatZero = now + 0.1
      beatStep = 0
    }
    const st = STYLES[style]
    while (beatAt < now + LOOK_BEAT) {
      const s = beatStep % 16
      const bar = Math.floor(beatStep / 16) % 4
      // Swung, and played by hand: never quite on the grid.
      const t = beatAt + (s % 2 ? (st.swing - 0.5) * 2 * STEP : 0)
      const human = (late: number) => Math.max(now, t + late + rand(-0.006, 0.006))
      let kick = false
      if (st.kicks[bar].includes(s)) {
        kick = true
        hit('kick', human(0), s % 4 === 0 ? (s === 0 ? 1 : 0.92) : rand(0.75, 0.9))
      }
      // The snare (round-robin, so it never machine-guns), and the odd ghost note.
      if (st.snares.includes(s)) {
        hit((['snare1', 'snare2'] as const)[Math.floor(Math.random() * 2)], human(st.late), st.snareVel * rand(0.9, 1))
        window.setTimeout(() => hitListeners.forEach((fn) => fn('snare')), Math.max(0, (t - now) * 1000))
      } else if (st.ghosts.includes(s) && Math.random() < st.ghostP) hit('snare3', human(st.late * 0.7), rand(0.2, 0.32))
      // Hats: the quarters leaning in, ghost sixteenths now and then; where the hat opens, the
      // next closed one chokes it.
      if (st.open.includes(s) && (st.openAll || bar === 3)) openHat = hit('openhat', human(0.004), st.openAll ? rand(0.55, 0.7) : 0.9)
      else if (s % 2 === 0 || st.hats === 16 || Math.random() < st.hatGhostP) {
        if (openHat) {
          openHat.stop(human(0))
          openHat = null
        }
        const v = s % 2 ? (st.hats === 16 ? rand(0.25, 0.4) : rand(0.3, 0.45)) : s % 4 === 0 ? rand(0.8, 0.95) : rand(0.55, 0.7)
        hit('hat', human(0.004), v)
      }
      if (kick) {
        // The pump: every voice dips under the kick and breathes back.
        const depth = st.duck * Math.min(1, controls.beat * 2)
        for (const g of ducks) {
          g.gain.setTargetAtTime(1 - depth, t, 0.006)
          g.gain.setTargetAtTime(1, t + 0.05, Math.min(0.14, STEP * 0.6))
        }
        window.setTimeout(() => hitListeners.forEach((fn) => fn('kick')), Math.max(0, (t - now) * 1000))
      }
      beatAt += STEP
      beatStep = (beatStep + 1) % 64
    }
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
    const voice: Voice = Math.random() < 0.6 ? instruments.piano : instruments.vibes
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

  const api: Soundtrack = {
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
      // Every chosen voice at once, each in its own register: cello an octave down.
      const shift = SHIFT
      const vel: Record<VoiceName, number> = { piano: 0.95, vibes: 0.8, cello: 1, bass: 1 }
      const each = voices.length > 1 ? 0.8 : 1
      for (const v of voices) {
        instruments[v](ctx, direct[v], midiFreq(note + shift[v]), t, vel[v] * each)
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
      const out = { piano: 0, vibes: 0, cello: 0, bass: 0 } as Record<VoiceName, number>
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
    clearAll() {
      this.clearAdded()
      cleared = true
      applyVoiceLevels()
    },
    restore() {
      cleared = false
      applyVoiceLevels()
    },
    get cleared() {
      return cleared
    },
    get controls() {
      return { ...controls }
    },
    setControl(name: Control, value: number) {
      controls[name] = Math.max(0, Math.min(1, value))
      applyControls()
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
    get beatStyle() {
      return style
    },
    setBeatStyle(next: BeatStyle) {
      if (next === style || !STYLES[next]) return
      style = next
      STEP = 60 / STYLES[style].bpm / 4
      // A fresh bar on the new grid, just ahead (the loops follow it).
      beatAt = 0
    },
    beatStyles() {
      return STYLE_ORDER.map((id) => ({ id, name: STYLES[id].name, short: STYLES[id].short ?? STYLES[id].name }))
    },
    onHit(fn) {
      hitListeners.add(fn)
      return () => hitListeners.delete(fn)
    },
    destroy() {
      listeners.clear()
      hitListeners.clear()
      destroyed = true
      playing = false
      window.clearTimeout(timer)
      window.clearTimeout(stopTimer)
      document.removeEventListener('visibilitychange', onVisibility)
      if (ctx) void ctx.close()
      ctx = null
    },
  }
  // In development, the engine's insides, for rendering the phones' tracks (scripts/render-tracks).
  if (import.meta.env.DEV) Object.assign(api, { __tap: () => ({ ctx, master, next, loops }) })
  return api
}
