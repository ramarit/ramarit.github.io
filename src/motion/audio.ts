import { createSoundtrack, type Soundtrack } from './sound'

/**
 * The site's one soundtrack (see sound.ts): made on first use, kept for the life of the document
 * so it plays on across page swaps. Scenes ask for it with `soundtrack()`, which never creates
 * one: nothing makes a sound until the reader presses the sound button.
 */
let instance: Soundtrack | null = null

export function ensureSoundtrack(): Soundtrack {
  instance ??= createSoundtrack()
  return instance
}

/** The soundtrack if it's playing, for scenes to steer; null otherwise. */
export function soundtrack(): Soundtrack | null {
  return instance?.playing ? instance : null
}
