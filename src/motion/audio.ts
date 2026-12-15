import { createSoundtrack, type Soundtrack } from './sound'
import { createTrackPlayer, type Track, type TrackPlayer } from './tracks'

/**
 * The site's one soundtrack (see sound.ts): made on first use, kept for the life of the document
 * so it plays on across page swaps. Scenes ask for it with `soundtrack()`, which never creates
 * one: nothing makes a sound until the reader presses the sound button.
 *
 * It plays one of two sources: the live engine, or its pre-rendered tracks (tracks.ts). A phone
 * only ever gets the tracks; a desktop starts live and the deck's switch changes it.
 */
export type Mode = 'live' | 'tracks'
export interface Switchable extends Soundtrack {
  readonly mode: Mode
  /** Whether this device may play live (a phone may not). */
  readonly canLive: boolean
  /** Changes the source; if one was playing, the other carries on (call from a gesture). */
  setMode(mode: Mode): void
  readonly track: Track | null
  shuffle(): void
  back(): void
  onTrack(fn: (track: Track) => void): () => void
  onMode(fn: (mode: Mode) => void): () => void
}

const KEY = 'soundtrack-mode'
let instance: Switchable | null = null

function createSwitchable(): Switchable {
  const canLive = !window.matchMedia('(max-width: 699px)').matches
  let mode: Mode = 'tracks'
  try {
    if (canLive && localStorage.getItem(KEY) !== 'tracks') mode = 'live'
  } catch {
    if (canLive) mode = 'live'
  }
  let live: Soundtrack | null = null
  let tracks: TrackPlayer | null = null
  let volume = 0.8
  const noteFns = new Set<Parameters<Soundtrack['onNote']>[0]>()
  const hitFns = new Set<Parameters<Soundtrack['onHit']>[0]>()
  const trackFns = new Set<(track: Track) => void>()
  const modeFns = new Set<(mode: Mode) => void>()
  // Each source is made when first needed, and its notes reach every listener.
  const wire = <T extends Soundtrack>(s: T): T => {
    s.volume = volume
    s.onNote((v) => noteFns.forEach((fn) => fn(v)))
    s.onHit((p) => hitFns.forEach((fn) => fn(p)))
    return s
  }
  const getTracks = () => {
    if (!tracks) {
      tracks = wire(createTrackPlayer())
      tracks.onTrack((t) => trackFns.forEach((fn) => fn(t)))
    }
    return tracks
  }
  const cur = (): Soundtrack => (mode === 'tracks' ? getTracks() : (live ??= wire(createSoundtrack())))

  return {
    get mode() {
      return mode
    },
    canLive,
    setMode(next: Mode) {
      if (next === mode || (next === 'live' && !canLive)) return
      const was = cur().playing
      cur().stop()
      mode = next
      try {
        localStorage.setItem(KEY, next)
      } catch {
        // private mode: just not remembered
      }
      if (was) void cur().start()
      modeFns.forEach((fn) => fn(next))
    },
    get track() {
      return mode === 'tracks' ? getTracks().track : null
    },
    shuffle: () => getTracks().shuffle(),
    back: () => getTracks().back(),
    onTrack(fn) {
      trackFns.add(fn)
      return () => trackFns.delete(fn)
    },
    onMode(fn) {
      modeFns.add(fn)
      return () => modeFns.delete(fn)
    },
    start: () => cur().start(),
    stop: () => cur().stop(),
    get playing() {
      return cur().playing
    },
    setStage: (s) => cur().setStage(s),
    nudge: (a) => cur().nudge(a),
    pluck: (x) => cur().pluck(x),
    play: (step, voices) => cur().play(step, voices),
    level: () => cur().level(),
    get volume() {
      return volume
    },
    set volume(v: number) {
      volume = Math.max(0, Math.min(1.1, v))
      if (live) live.volume = volume
      if (tracks) tracks.volume = volume
    },
    mix: () => cur().mix(),
    loops: () => cur().loops(),
    beginTake: () => cur().beginTake(),
    addLoop: (step, voices) => cur().addLoop(step, voices),
    endTake: () => cur().endTake(),
    get recording() {
      return cur().recording
    },
    setVoice: (i, v) => cur().setVoice(i, v),
    clearAdded: () => cur().clearAdded(),
    clearAll: () => cur().clearAll(),
    restore: () => cur().restore(),
    get cleared() {
      return cur().cleared
    },
    get controls() {
      return cur().controls
    },
    setControl: (name, value) => cur().setControl(name, value),
    sampled: () => cur().sampled(),
    elapsed: () => cur().elapsed(),
    onNote(fn) {
      noteFns.add(fn)
      return () => noteFns.delete(fn)
    },
    onHit(fn) {
      hitFns.add(fn)
      return () => hitFns.delete(fn)
    },
    get beatStyle() {
      return cur().beatStyle
    },
    setBeatStyle: (s) => cur().setBeatStyle(s),
    beatStyles: () => cur().beatStyles(),
    destroy() {
      live?.destroy()
      tracks?.destroy()
    },
  }
}

export function ensureSoundtrack(): Switchable {
  instance ??= createSwitchable()
  // In development, the live instance is reachable for tests and tuning (module reloads would
  // otherwise hand a test a fresh, silent copy).
  if (import.meta.env.DEV) (window as Window & { __soundtrack?: Soundtrack }).__soundtrack = instance
  return instance
}

/** The soundtrack if it's playing, for scenes to steer; null otherwise. */
export function soundtrack(): Soundtrack | null {
  return instance?.playing ? instance : null
}
