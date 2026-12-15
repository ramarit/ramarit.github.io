/**
 * Renders the phones' tracks from the real engine, in a browser on the dev server (the engine's
 * dev-only __tap reroutes its output here, silently). Each track is recorded in real time and
 * sent to scripts/track-sink.mjs, with its notes, hits and loop timings for the player's lamps
 * and rings. In the dev page's console:
 *   const { renderAll } = await import('http://127.0.0.1:4399/render-tracks.js'); renderAll()
 */
const SINK = 'http://127.0.0.1:4399'
const SECONDS = 180
// The score builds as the site's process section does: a stage every 24s, all in by 96s.
const STAGES = [[0, 0], [24, 1], [48, 2], [72, 3], [96, 4]]
export const TRACKS = [
  { id: 'hall', name: 'Hall', controls: { beat: 0, size: 0.62 } },
  { id: 'lofi', name: 'Lo-fi', style: 'lofi', controls: { beat: 0.5 } },
  { id: 'break', name: 'Break', style: 'break', controls: { beat: 0.5 } },
  { id: 'drift', name: 'Drift', controls: { beat: 0, echo: 0.75, bed: 0.7, wow: 0.65, size: 0.7 } },
  { id: 'techno', name: 'Techno', style: 'techno', controls: { beat: 0.5 } },
  { id: 'halftime', name: 'Half-time', short: 'Half', style: 'halftime', controls: { beat: 0.5 } },
]

const WORKLET = `class R extends AudioWorkletProcessor {
  constructor() { super(); this.n = 0; this.f = 0; this.buf = new Float32Array(16384) }
  process(inputs) {
    // A beat for the page's timers, every 512 frames (see pumpTimers).
    if ((this.f += 128) % 512 === 0) this.port.postMessage(0)
    const x = inputs[0]
    if (x && x.length) {
      const L = x[0], Rt = x[1] || x[0]
      for (let i = 0; i < L.length; i++) { this.buf[this.n++] = L[i]; this.buf[this.n++] = Rt[i] }
      if (this.n > 16384 - 256) { this.port.postMessage(this.buf.slice(0, this.n)); this.n = 0 }
    }
    return true
  }
}
registerProcessor('rec', R)`

// A hidden tab's timers are throttled (to once a minute, after a while), which starves the
// engine's scheduler. While rendering, the page's timers also fire from the recorder's audio
// thread: whichever comes first, the real timer or the next pump past its due time.
const pending = new Map()
let pump = () => {}
function pumpTimers() {
  if (window.__pumped) return
  window.__pumped = true
  const realSet = window.setTimeout.bind(window)
  const realClear = window.clearTimeout.bind(window)
  let next = 1e6
  const fire = (k) => {
    const p = pending.get(k)
    if (!p) return
    pending.delete(k)
    realClear(p.h)
    p.fn(...p.args)
  }
  window.setTimeout = (fn, ms = 0, ...args) => {
    const k = next++
    pending.set(k, { fn, args, due: performance.now() + ms, h: realSet(() => fire(k), ms) })
    return k
  }
  window.clearTimeout = (k) => {
    const p = pending.get(k)
    if (p) (realClear(p.h), pending.delete(k))
    else realClear(k)
  }
  pump = () => {
    const now = performance.now()
    for (const [k, p] of [...pending]) if (p.due <= now) fire(k)
  }
}

export async function render(track) {
  pumpTimers()
  const { createSoundtrack } = await import(location.origin + '/src/motion/sound.ts')
  const s = createSoundtrack()
  for (const [k, v] of Object.entries(track.controls)) s.setControl(k, v)
  if (track.style) s.setBeatStyle(track.style)
  s.setStage(STAGES[0][1])
  await s.start()
  const { ctx, master, next, loops } = s.__tap()
  master.disconnect(ctx.destination)
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' })))
  const rec = new AudioWorkletNode(ctx, 'rec', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] })
  const chunks = []
  rec.port.onmessage = (e) => (e.data === 0 ? pump() : chunks.push(e.data))
  master.connect(rec).connect(ctx.destination)
  const t0 = ctx.currentTime
  const at = () => +(ctx.currentTime - t0).toFixed(3)
  const notes = []
  const hits = []
  s.onNote((v) => notes.push([at(), v]))
  s.onHit((p) => hits.push([at(), p]))
  const views = s.loops()
  const meta = {
    id: track.id,
    name: track.name,
    short: track.short,
    beat: track.controls.beat > 0,
    stages: STAGES,
    loops: loops.map((l, i) => ({
      voice: l.voice,
      note: views[i].note,
      period: l.period,
      stage: l.stage,
      ambient: !!l.ambient,
      first: +((((next[i] - t0) % l.period) + l.period) % l.period).toFixed(3),
    })),
  }
  for (const [t, st] of STAGES.slice(1)) setTimeout(() => s.setStage(st), t * 1000)
  await new Promise((r) => setTimeout(r, (SECONDS + 1) * 1000))
  rec.port.onmessage = null
  s.destroy()
  meta.seconds = SECONDS
  meta.notes = notes.filter((n) => n[0] < SECONDS)
  meta.hits = hits.filter((n) => n[0] < SECONDS)
  const total = chunks.reduce((n, c) => n + c.length, 0)
  const pcm = new Float32Array(total)
  let o = 0
  for (const c of chunks) (pcm.set(c, o), (o += c.length))
  await fetch(`${SINK}/pcm?id=${track.id}&sr=${ctx.sampleRate}`, { method: 'POST', body: pcm.buffer })
  await fetch(`${SINK}/meta?id=${track.id}`, { method: 'POST', body: JSON.stringify(meta) })
  return { id: track.id, frames: total / 2, sr: ctx.sampleRate, notes: notes.length, hits: hits.length }
}

export async function renderAll(only) {
  // A hidden tab would suspend the engine: this one keeps playing whatever its visibility.
  Object.defineProperty(document, 'hidden', { get: () => false, configurable: true })
  const out = []
  for (const t of TRACKS) if (!only || only.includes(t.id)) out.push(await render(t))
  await fetch(`${SINK}/done`, { method: 'POST', body: JSON.stringify(out) })
  return out
}
