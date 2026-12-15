// Receives scripts/render-tracks.js's recordings: serves that script, and writes each track's
// raw PCM (interleaved stereo float32) and its meta into the folder given. Local only.
import { createServer } from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2]
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-private-network': 'true' }
createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end()
  if (url.pathname === '/render-tracks.js') {
    res.writeHead(200, { ...cors, 'content-type': 'text/javascript' })
    return res.end(readFileSync(new URL('./render-tracks.js', import.meta.url)))
  }
  const parts = []
  req.on('data', (c) => parts.push(c))
  req.on('end', () => {
    const body = Buffer.concat(parts)
    const id = url.searchParams.get('id')
    if (url.pathname === '/pcm') writeFileSync(join(dir, `${id}.${url.searchParams.get('sr')}.f32`), body)
    else if (url.pathname === '/meta') writeFileSync(join(dir, `${id}.json`), body)
    else if (url.pathname === '/done') writeFileSync(join(dir, 'done.json'), body)
    console.log(url.pathname, id ?? '', body.length)
    res.writeHead(200, cors).end('ok')
  })
}).listen(4399, '127.0.0.1')
