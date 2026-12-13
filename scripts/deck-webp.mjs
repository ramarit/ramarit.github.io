import sharp from 'sharp'
const [src, dst] = process.argv.slice(2)
for (const n of ['deck', 'drawer', 'key', 'keyrec', 'synthkey', 'knob', 'reel']) {
  const img = sharp(`${src}/${n}.png`)
  const { width } = await img.metadata()
  // Big frames at ~1.4x the largest display size; small parts as rendered.
  const w = n === 'deck' || n === 'drawer' ? Math.round(width * 0.8) : width
  const info = await img.resize({ width: w }).webp({ quality: 86, alphaQuality: 90, effort: 6 }).toFile(`${dst}/${n}.webp`)
  console.log(n, info.width, info.height, Math.round(info.size / 1024) + 'KB')
}
