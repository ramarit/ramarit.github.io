// Finishes scripts/render-tracks.js's recordings: brings every track to the same loudness (never
// past a 0.95 peak), fades the ends, and encodes each to AAC (macOS afconvert) beside its meta
// in public/sound/tracks. Usage: node scripts/finish-tracks.mjs <recordings dir>
import { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const dir = process.argv[2]
const out = new URL('../public/sound/tracks/', import.meta.url).pathname
mkdirSync(out, { recursive: true })
const takes = readdirSync(dir)
  .filter((f) => f.endsWith('.f32'))
  .map((f) => {
    const [id, sr] = f.split('.')
    const meta = JSON.parse(readFileSync(join(dir, `${id}.json`), 'utf8'))
    const b = readFileSync(join(dir, f))
    const all = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4)
    const pcm = all.slice(0, Math.min(all.length, meta.seconds * Number(sr) * 2))
    // Loudness from 20s on, once the score has come in.
    let sum = 0
    let n = 0
    let peak = 0
    for (let i = 0; i < pcm.length; i++) {
      peak = Math.max(peak, Math.abs(pcm[i]))
      if (i >= 20 * Number(sr) * 2) (sum += pcm[i] * pcm[i]), n++
    }
    return { id, sr: Number(sr), meta, pcm, rms: Math.sqrt(sum / n), peak }
  })
const sorted = takes.map((t) => t.rms).sort((a, b) => a - b)
const target = sorted[Math.floor(sorted.length / 2)]
for (const t of takes) {
  const gain = Math.min(target / t.rms, 0.95 / t.peak)
  const frames = t.pcm.length / 2
  const fadeIn = 0.3 * t.sr
  const fadeOut = 6 * t.sr
  const wav = Buffer.alloc(44 + frames * 4)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + frames * 4, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(2, 22)
  wav.writeUInt32LE(t.sr, 24)
  wav.writeUInt32LE(t.sr * 4, 28)
  wav.writeUInt16LE(4, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(frames * 4, 40)
  for (let f = 0; f < frames; f++) {
    const env = Math.min(1, f / fadeIn, (frames - f) / fadeOut)
    for (let c = 0; c < 2; c++) {
      const v = Math.max(-1, Math.min(1, t.pcm[f * 2 + c] * gain * env))
      wav.writeInt16LE(Math.round(v * 32767), 44 + f * 4 + c * 2)
    }
  }
  const tmp = join(dir, `${t.id}.wav`)
  writeFileSync(tmp, wav)
  execFileSync('afconvert', ['-f', 'm4af', '-d', 'aac', '-c', '2', '-b', '112000', tmp, join(out, `${t.id}.m4a`)])
  rmSync(tmp)
  const { id, name, short, ...meta } = t.meta
  writeFileSync(join(out, `${t.id}.json`), JSON.stringify(meta))
  console.log(t.id, `rms ${t.rms.toFixed(4)} peak ${t.peak.toFixed(3)} gain ${gain.toFixed(2)} notes ${meta.notes.length} hits ${meta.hits.length}`)
}
