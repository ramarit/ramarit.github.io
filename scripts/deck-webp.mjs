import sharp from 'sharp'
import { existsSync } from 'node:fs'
const [src, dst] = process.argv.slice(2)
// Converts whichever sprites were rendered (a partial render, ONLY=..., leaves the rest alone).
for (const n of ['deck', 'drawer', 'drawer7', 'key', 'keyrec', 'synthkey', 'synthkeyroot', 'knob', 'reel', 'modular', 'mknob']) {
  if (!existsSync(`${src}/${n}.png`)) continue
  const img = sharp(`${src}/${n}.png`)
  const { width } = await img.metadata()
  // Big frames at ~1.4x the largest display size; small parts as rendered.
  const w = n === 'deck' || n === 'modular' || n === 'drawer7' ? Math.round(width * 0.8) : n === 'drawer' ? Math.round(width * 0.6) : width
  const info = await img.resize({ width: w }).webp({ quality: 86, alphaQuality: 90, effort: 6 }).toFile(`${dst}/${n}.webp`)
  console.log(n, info.width, info.height, Math.round(info.size / 1024) + 'KB')
}
