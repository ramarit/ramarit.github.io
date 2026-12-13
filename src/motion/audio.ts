import { createSoundtrack, type Soundtrack } from './sound'

/**
 * The site's one soundtrack (see sound.ts): made on first use, kept for the life of the document
 * so it plays on across page swaps. Scenes ask for it with `soundtrack()`, which never creates
 * one: nothing makes a sound until the reader presses the sound button.
 */
let instance: Soundtrack | null = null

export function ensureSoundtrack(): Soundtrack {
  instance ??= createSoundtrack()
  // In development, the live instance is reachable for tests and tuning (module reloads would
  // otherwise hand a test a fresh, silent copy).
  if (import.meta.env.DEV) (window as Window & { __soundtrack?: Soundtrack }).__soundtrack = instance
  return instance
}

/** The soundtrack if it's playing, for scenes to steer; null otherwise. */
export function soundtrack(): Soundtrack | null {
  return instance?.playing ? instance : null
}
