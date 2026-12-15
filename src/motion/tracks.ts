import { CONTROLS, type LoopView, type Soundtrack, type VoiceName } from './sound'

/**
 * The soundtrack, pre-rendered: tracks recorded from the live engine (scripts/render-tracks.js),
 * streamed from an <audio> element and shuffled. A phone plays these (the live engine is too
 * much for one); on a desktop the deck's switch picks them. Each track carries its notes, hits
 * and loop timings, so the deck's lamps and the orrery move with the music as they do live.
 */
export interface Track {
  id: string
  name: string
  short?: string
  /** It has drums: the first track heard is always one of these. */
  beat?: boolean
}
export const TRACKS: Track[] = [
  { id: 'hall', name: 'Hall' },
  { id: 'lofi', name: 'Lo-fi', beat: true },
  { id: 'break', name: 'Break', beat: true },
  { id: 'drift', name: 'Drift' },
  { id: 'techno', name: 'Techno', beat: true },
  { id: 'halftime', name: 'Half-time', short: 'Half', beat: true },
]

interface Meta {
  seconds: number
  beat: boolean
  stages: [number, number][]
  loops: { voice: VoiceName; note: string; period: number; stage: number; ambient: boolean; first: number }[]
  notes: [number, VoiceName][]
  hits: [number, 'kick' | 'snare'][]
}

export interface TrackPlayer extends Soundtrack {
  /** The track playing (or cued), null before the first. */
  readonly track: Track | null
  /** Another track, picked at random (never one just heard). */
  shuffle(): void
  /** The track before this one. */
  back(): void
  /** Called when the track changes. Returns an unsubscribe. */
  onTrack(fn: (track: Track) => void): () => void
}

// Recorded at the live engine's default volume (0.8): that's unity here.
const RECORDED_AT = 0.8

export function createTrackPlayer(): TrackPlayer {
  const audio = typeof Audio === 'undefined' ? null : new Audio()
  if (audio) audio.preload = 'auto'
  let ctx: AudioContext | null = null
  let gain: GainNode | null = null
  let analyser: AnalyserNode | null = null
  let samples = new Float32Array(1024)
  let playing = false
  let userVolume = 0.8
  let smooth = 0
  let pauseTimer = 0
  // Seconds played before this track (the tape counter runs on across tracks).
  let before = 0
  const history: number[] = []
  let at = -1
  let meta: Meta | null = null
  const metas = new Map<string, Promise<Meta | null>>()
  const noteFns = new Set<(voice: VoiceName) => void>()
  const hitFns = new Set<(part: 'kick' | 'snare') => void>()
  const trackFns = new Set<(track: Track) => void>()
  // Where the lamps have got to in this track's notes and hits.
  let ni = 0
  let hi = 0
  let lastT = 0
  let clock = 0

  const current = (): Track | null => (at >= 0 ? TRACKS[history[at]] : null)
  const loadMeta = (id: string) => {
    if (!metas.has(id))
      metas.set(
        id,
        fetch(`/sound/tracks/${id}.json`)
          .then((r) => (r.ok ? (r.json() as Promise<Meta>) : null))
          .catch(() => null),
      )
    return metas.get(id)!
  }
  // A track at random, but not one of the last few heard (and the first one has a beat).
  const pick = (): number => {
    const recent = new Set(history.slice(-3))
    const pool = TRACKS.map((_, i) => i).filter((i) => !recent.has(i) && (history.length > 0 || TRACKS[i].beat))
    return pool[Math.floor(Math.random() * pool.length)]
  }
  const cue = (index: number) => {
    if (!audio) return
    before += audio.currentTime || 0
    const t = TRACKS[index]
    audio.src = `/sound/tracks/${t.id}.m4a`
    meta = null
    ni = hi = 0
    lastT = 0
    void loadMeta(t.id).then((m) => {
      if (current()?.id === t.id) meta = m
    })
    trackFns.forEach((fn) => fn(t))
    if (playing) void audio.play().catch(() => {})
  }
  const go = (index: number) => {
    history.splice(at + 1)
    history.push(index)
    at = history.length - 1
    cue(index)
  }

  // The lamps: every note and hit whose moment has passed since the last look.
  const tick = () => {
    if (!audio || !meta) return
    const t = audio.currentTime
    if (t < lastT) ni = hi = 0
    while (ni < meta.notes.length && meta.notes[ni][0] <= t) {
      if (meta.notes[ni][0] > lastT - 0.25) {
        const v = meta.notes[ni][1]
        noteFns.forEach((fn) => fn(v))
      }
      ni++
    }
    while (hi < meta.hits.length && meta.hits[hi][0] <= t) {
      if (meta.hits[hi][0] > lastT - 0.25) {
        const p = meta.hits[hi][1]
        hitFns.forEach((fn) => fn(p))
      }
      hi++
    }
    lastT = t
  }

  const stageAt = (t: number): number => {
    let s = -1
    for (const [from, st] of meta?.stages ?? []) if (t >= from) s = st
    return s
  }

  if (audio) {
    audio.addEventListener('ended', () => go(pick()))
  }

  const fade = (to: number, seconds: number) => {
    if (!ctx || !gain) return
    const now = ctx.currentTime
    gain.gain.cancelScheduledValues(now)
    gain.gain.setValueAtTime(gain.gain.value, now)
    gain.gain.linearRampToValueAtTime(to, now + seconds)
  }

  return {
    async start() {
      if (playing || !audio) return
      window.clearTimeout(pauseTimer)
      if (!ctx) {
        // Played as media, not as a sound effect: iOS keeps it going with the ringer off.
        const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession
        if (session) session.type = 'playback'
        ctx = new AudioContext()
        const src = ctx.createMediaElementSource(audio)
        gain = ctx.createGain()
        gain.gain.value = 0
        analyser = ctx.createAnalyser()
        analyser.fftSize = 1024
        samples = new Float32Array(analyser.fftSize)
        src.connect(gain).connect(ctx.destination)
        gain.connect(analyser)
      }
      playing = true
      if (at < 0) go(pick())
      try {
        await Promise.all([ctx.resume(), audio.play()])
      } catch {
        playing = false
        return
      }
      fade(userVolume / RECORDED_AT, 0.6)
      window.clearInterval(clock)
      clock = window.setInterval(tick, 40)
    },
    stop() {
      if (!playing) return
      playing = false
      fade(0, 0.8)
      window.clearInterval(clock)
      pauseTimer = window.setTimeout(() => {
        if (!playing) audio?.pause()
      }, 850)
    },
    get playing() {
      return playing
    },
    get track() {
      return current()
    },
    shuffle() {
      go(pick())
    },
    back() {
      if (at > 0) cue(history[--at])
      else if (audio) audio.currentTime = 0
    },
    onTrack(fn) {
      trackFns.add(fn)
      return () => trackFns.delete(fn)
    },
    setStage: () => {},
    nudge: () => {},
    pluck: () => {},
    play: () => {},
    level() {
      if (!analyser || !playing) {
        smooth *= 0.9
        return smooth
      }
      analyser.getFloatTimeDomainData(samples)
      let sum = 0
      for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
      const v = Math.min(1, Math.sqrt(sum / samples.length) * 14)
      smooth += (v - smooth) * (v > smooth ? 0.5 : 0.08)
      return smooth
    },
    get volume() {
      return userVolume
    },
    set volume(v: number) {
      userVolume = Math.max(0, Math.min(1.1, v))
      if (ctx && gain && playing) {
        gain.gain.cancelScheduledValues(ctx.currentTime)
        gain.gain.setTargetAtTime(userVolume / RECORDED_AT, ctx.currentTime, 0.05)
      }
    },
    mix() {
      const out = { piano: 0, vibes: 0, cello: 0, bass: 0 } as Record<VoiceName, number>
      for (const l of this.loops()) if (l.active) out[l.voice] = 1
      return out
    },
    loops(): LoopView[] {
      if (!meta || !audio) return []
      const t = audio.currentTime
      const stage = stageAt(t)
      return meta.loops.map((l) => {
        // Counting in to its first note, then lapping its period.
        const progress = t < l.first ? 1 - (l.first - t) / Math.max(l.first, 0.001) : ((t - l.first) % l.period) / l.period
        return {
          voice: l.voice,
          note: l.note,
          period: l.period,
          active: l.ambient ? stage < 0 : l.stage <= stage,
          progress,
          user: false,
          take: -1,
          phase: 0,
        }
      })
    },
    beginTake: () => {},
    addLoop: () => {},
    endTake: () => 0,
    recording: false,
    setVoice: () => {},
    clearAdded: () => {},
    clearAll: () => {},
    restore: () => {},
    cleared: false,
    get controls() {
      return { ...CONTROLS, beat: meta?.beat ? 0.5 : 0 }
    },
    setControl: () => {},
    sampled: () => ['piano', 'vibes', 'cello', 'bass'],
    elapsed() {
      return before + (audio?.currentTime ?? 0)
    },
    onNote(fn) {
      noteFns.add(fn)
      return () => noteFns.delete(fn)
    },
    onHit(fn) {
      hitFns.add(fn)
      return () => hitFns.delete(fn)
    },
    beatStyle: 'lofi',
    setBeatStyle: () => {},
    beatStyles: () => [],
    destroy() {
      playing = false
      window.clearInterval(clock)
      audio?.pause()
      if (ctx) void ctx.close()
      ctx = null
    },
  }
}
