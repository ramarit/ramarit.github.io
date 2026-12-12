import { Renderer, Camera, Transform, Program, Mesh, Geometry, Plane, Texture, Vec3, GLTFLoader } from 'ogl'

/**
 * The Process card, staged like a hand-drawn animation sequence becoming a rendered film.
 * A model built in Blender (scripts/blender/process_card.py) is shown in four looks that blend
 * by `phase` (0 → 3), the animation pipeline's own stages:
 *   0 Sketch     rough pencil test: wobbly ink outlines drawn on, animated on twos (12 fps)
 *   1 Structure  clean-up: crisp outlines, the parts exploded into layers, turned three-quarter
 *   2 Code       ink and paint: the parts snap back together as panels of code
 *   3 Ship       the camera pass: a studio render (Blender-rendered matcaps), smooth 60 fps,
 *                with a contact shadow and a browser window drawn on behind it
 * The card starts in the sketch spot (left column) and travels to the stage spot (right) with the
 * classic principles: anticipation, an arc, stretch along the motion, a squash and settle on landing.
 */

export type CardStage = {
  /** 0 → 3 through the four looks. */
  phase: number
  /** 0 → 1: how much of the sketch has been drawn. */
  draw: number
  /** Pointer in -1…1 for a small tilt; scroll velocity for a little spin. */
  pointer: { x: number; y: number }
  vel: number
  setActive: (on: boolean) => void
  destroy: () => void
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t
// Overshoots a little before settling: the "snap" when parts click back into place.
const backOut = (t: number, s = 1.9) => {
  const u = t - 1
  return t <= 0 ? 0 : t >= 1 ? 1 : 1 + (s + 1) * u * u * u + s * u * u
}

const solidVertex = /* glsl */ `
attribute vec3 position;
attribute vec3 normal;
attribute vec4 color;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
varying vec3 vNormal;
varying vec3 vLocal;
varying float vAO;
void main() {
  vNormal = normalize(normalMatrix * normal);
  vLocal = position;
  vAO = color.r;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const solidFragment = /* glsl */ `
precision highp float;
uniform sampler2D uMatcap; // R diffuse, G glossy, B satin: studio light rendered in Blender
uniform vec3 uColor;
uniform vec3 uCodeBg;
uniform vec3 uCodeInk;
uniform vec3 uCodeDim;
uniform vec2 uHalf;     // the part's half width/height, for code layout
uniform float uSeed;
uniform float uFill;
uniform float uCode;
uniform float uReal;    // 0 → 1: flat paint → studio render
uniform float uGloss;   // 1 glossy, 0 satin
uniform float uShine;
varying vec3 vNormal;
varying vec3 vLocal;
varying float vAO;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

void main() {
  vec3 n = normalize(vNormal);
  float ao = mix(0.45, 1.0, smoothstep(0.15, 0.95, vAO));

  // Paint: flat cel colour, two tones (lit / shade), like ink-and-paint.
  float key = max(dot(n, normalize(vec3(-0.45, 0.65, 0.9))), 0.0);
  float tone = mix(0.8, 1.0, step(0.45, key));

  // Code: rows of monospaced glyph blocks, hand-written (each row drifts), revealed row by row.
  vec2 uv = vLocal.xy / max(uHalf, vec2(0.01)) * 0.5 + 0.5;
  vec2 grid = vec2(uv.x * uHalf.x * 34.0, uv.y * uHalf.y * 26.0);
  grid.y += sin(grid.x * 0.45 + floor(grid.y) * 2.3 + uSeed) * 0.12;
  vec2 cell = floor(grid);
  float rowLen = 0.25 + 0.7 * hash(vec2(cell.y, uSeed));
  float indent = floor(hash(vec2(cell.y + 7.0, uSeed)) * 3.0) * 2.0;
  float glyph = step(0.22, hash(cell + uSeed)) * step(fract(grid.y), 0.55) * step(fract(grid.x), 0.78);
  glyph *= step(indent, cell.x) * step(cell.x, uHalf.x * 68.0 * rowLen);
  float revealed = step(1.0 - uv.y, uCode * 1.15 - 0.1);
  vec3 ink = mix(uCodeDim, uCodeInk, step(0.72, hash(vec2(cell.y, uSeed + 3.0))));
  vec3 code = mix(uCodeBg, ink, glyph * revealed * step(0.0, n.z));

  vec3 paint = mix(uColor, code, uCode) * tone * mix(0.8, 1.0, ao);

  // Render: the part's colour lit by the Blender matcap, plus its reflections.
  vec3 mc = texture2D(uMatcap, n.xy * 0.48 + 0.5).rgb;
  float spec = mix(mc.b, mc.g, uGloss);
  vec3 real = uColor * (0.1 + 0.95 * mc.r) * ao + spec * 0.85;
  float band = vLocal.x * 0.55 + vLocal.y * 0.35 - (uShine * 4.0 - 2.0);
  real += smoothstep(0.16, 0.0, abs(band)) * 0.16 * step(0.001, uShine) * (0.4 + 0.6 * uGloss);

  gl_FragColor = vec4(mix(paint, real, uReal), uFill);
}
`

// Lines are drawn as screen-space quads (WebGL lines are 1px), each segment's two ends known.
const lineVertex = /* glsl */ `
attribute vec3 position;
attribute vec3 other;
attribute float side;
attribute float draw;
attribute float rnd;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform vec2 uRes;
uniform float uWidth;
uniform float uWobble;
uniform float uTime;   // stepped: each step is a new drawing (the boil)
uniform float uOvershoot;
varying float vDraw;

vec3 wobble(vec3 p) {
  // A hand that isn't steady: drift along the stroke, continuous along it so curves stay
  // whole, with a new phase for every drawing.
  float k = uTime * 1.7;
  return p + uWobble * 0.02 * vec3(
    sin(p.y * 7.0 + p.x * 2.0 + k),
    sin(p.x * 6.0 - p.y * 3.0 - k * 1.3),
    0.0
  );
}

void main() {
  vDraw = draw;
  vec4 a = projectionMatrix * modelViewMatrix * vec4(wobble(position), 1.0);
  vec4 b = projectionMatrix * modelViewMatrix * vec4(wobble(other), 1.0);
  vec2 sa = a.xy / a.w * uRes;
  vec2 sb = b.xy / b.w * uRes;
  vec2 dir = normalize(sb - sa + vec2(1e-5));
  vec2 nrm = vec2(-dir.y, dir.x);
  // Long, quick strokes run past their corners; the short segments of a curve don't.
  float len = length(other - position);
  float over = uOvershoot * smoothstep(0.12, 0.5, len) * (3.0 + 7.0 * fract(rnd * 7.13 + floor(uTime) * 0.37));
  a.xy += (nrm * side * uWidth - dir * over) / uRes * a.w;
  // Sit just in front of the surface the edge belongs to, so ink stays on top of the paint.
  a.z -= 0.004 * a.w;
  gl_Position = a;
}
`

const lineFragment = /* glsl */ `
precision highp float;
uniform vec3 uColor;
uniform float uAlpha;
uniform float uDraw;
varying float vDraw;
void main() {
  if (vDraw > uDraw) discard;
  gl_FragColor = vec4(uColor, uAlpha);
}
`

const shadowVertex = /* glsl */ `
attribute vec3 position;
attribute vec2 uv;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`
const shadowFragment = /* glsl */ `
precision highp float;
uniform float uAlpha;
varying vec2 vUv;
void main() {
  float d = length((vUv - 0.5) * vec2(1.0, 2.2));
  gl_FragColor = vec4(0.0, 0.0, 0.0, uAlpha * smoothstep(0.5, 0.0, d) * 0.5);
}
`

/** Feature edges of a triangle mesh (boundaries and creases sharper than ~35°) as line quads. */
function edgeGeometry(gl: Renderer['gl'], source: Geometry, seed: number) {
  const pos = source.attributes.position.data as Float32Array
  const index = source.attributes.index?.data as Uint16Array | Uint32Array | undefined
  const triCount = index ? index.length / 3 : pos.length / 9
  const vi = (t: number, k: number) => (index ? index[t * 3 + k] : t * 3 + k)
  const key = (i: number) => `${Math.round(pos[i * 3] * 1e4)},${Math.round(pos[i * 3 + 1] * 1e4)},${Math.round(pos[i * 3 + 2] * 1e4)}`

  type Edge = { a: number; b: number; normals: Vec3[] }
  const edges = new Map<string, Edge>()
  for (let t = 0; t < triCount; t++) {
    const ids = [vi(t, 0), vi(t, 1), vi(t, 2)]
    const p = ids.map((i) => new Vec3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]))
    const n = new Vec3().cross(new Vec3().sub(p[1], p[0]), new Vec3().sub(p[2], p[0])).normalize()
    for (let k = 0; k < 3; k++) {
      const i = ids[k]
      const j = ids[(k + 1) % 3]
      const ki = key(i)
      const kj = key(j)
      const id = ki < kj ? `${ki}|${kj}` : `${kj}|${ki}`
      const edge = edges.get(id) ?? { a: i, b: j, normals: [] }
      edge.normals.push(n)
      edges.set(id, edge)
    }
  }

  const keep: Edge[] = []
  for (const edge of edges.values()) {
    const [n0, n1] = edge.normals
    if (edge.normals.length === 1 || (n1 && n0.dot(n1) < Math.cos((35 * Math.PI) / 180))) keep.push(edge)
  }
  let cx = 0
  let cy = 0
  for (const e of keep) {
    cx += pos[e.a * 3] / keep.length
    cy += pos[e.a * 3 + 1] / keep.length
  }

  const position: number[] = []
  const other: number[] = []
  const side: number[] = []
  const draw: number[] = []
  const rnd: number[] = []
  const idx: number[] = []
  for (const e of keep) {
    const A = [pos[e.a * 3], pos[e.a * 3 + 1], pos[e.a * 3 + 2]]
    const B = [pos[e.b * 3], pos[e.b * 3 + 1], pos[e.b * 3 + 2]]
    // Draw order sweeps around the part like a pencil tracing its outline, offset per part.
    const mx = (A[0] + B[0]) / 2 - cx
    const my = (A[1] + B[1]) / 2 - cy
    const d = ((Math.atan2(my, mx) / (Math.PI * 2) + 0.5) * 0.7 + seed * 0.3) % 1
    const r = Math.random()
    const base = position.length / 3
    for (const [from, to, s] of [
      [A, B, -1],
      [A, B, 1],
      [B, A, 1],
      [B, A, -1],
    ] as const) {
      position.push(...from)
      other.push(...to)
      side.push(s)
      draw.push(d)
      rnd.push(r)
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }

  return new Geometry(gl, {
    position: { size: 3, data: new Float32Array(position) },
    other: { size: 3, data: new Float32Array(other) },
    side: { size: 1, data: new Float32Array(side) },
    draw: { size: 1, data: new Float32Array(draw) },
    rnd: { size: 1, data: new Float32Array(rnd) },
    index: { data: new Uint32Array(idx) },
  })
}

function cssColor(name: string) {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  const m = raw.match(/^#([0-9a-f]{6})$/i)
  if (!m) return new Vec3(0.5, 0.5, 0.5)
  const n = parseInt(m[1], 16)
  return new Vec3(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
}
const lerp3 = (a: Vec3, b: Vec3, t: number) => new Vec3(mix(a.x, b.x, t), mix(a.y, b.y, t), mix(a.z, b.z, t))

// How far each part lifts off the card in the Structure look (glTF +z is towards the camera).
const LAYERS: Record<string, number> = { thumb: 0.5, title: 0.8, line1: 1.0, line2: 1.15, button: 1.4 }
const GLOSSY = new Set(['base', 'title', 'line1', 'line2', 'button', 'browser'])

// The card's world-space footprint (what has to fit inside the sketch spot): the card is 1.6 × 2.0.
const CARD = { w: 1.7, h: 2.1 }
// What has to fit inside the stage spot: the exploded layers and the browser window.
const STAGE = { w: 3.1, h: 2.9 }

export async function createCardStage(
  canvas: HTMLCanvasElement,
  urls: { model: string; matcap: string },
  spots: { sketch: HTMLElement | null; stage: HTMLElement },
): Promise<CardStage | null> {
  let renderer: Renderer
  try {
    renderer = new Renderer({ canvas, dpr: Math.min(window.devicePixelRatio, 2), alpha: true, antialias: true })
  } catch {
    return null
  }
  const gl = renderer.gl
  if (!gl) return null
  gl.clearColor(0, 0, 0, 0)

  const camera = new Camera(gl, { fov: 26, near: 0.1, far: 80 })
  const DIST = 14
  camera.position.set(0, 0, DIST)
  camera.lookAt([0, 0, 0])

  const scene = new Transform()
  // rig: where the card is and how big (follows the spots); pose: how it's turned.
  const rig = new Transform()
  rig.setParent(scene)
  const pose = new Transform()
  pose.setParent(rig)
  const card = new Transform()
  card.setParent(pose)
  const browser = new Transform()
  browser.setParent(pose)

  let gltf: Awaited<ReturnType<typeof GLTFLoader.load>>
  const matcap = new Texture(gl, { generateMipmaps: false })
  try {
    const img = new Image()
    img.src = urls.matcap
    ;[gltf] = await Promise.all([GLTFLoader.load(gl, urls.model), img.decode().then(() => (matcap.image = img))])
  } catch {
    return null
  }

  const shadowProgram = new Program(gl, {
    vertex: shadowVertex,
    fragment: shadowFragment,
    transparent: true,
    depthWrite: false,
    uniforms: { uAlpha: { value: 0 } },
  })
  const shadow = new Mesh(gl, { geometry: new Plane(gl, { width: 2.6, height: 1.2 }), program: shadowProgram })
  shadow.rotation.x = -Math.PI / 2
  shadow.position.set(0, -1.18, 0)
  shadow.setParent(rig)

  type Part = { name: string; node: Transform; home: Vec3; solid: Program; line: Program; lift: number; order: number }
  const parts: Part[] = []
  const palette = { ink: new Vec3(), bg: new Vec3(), accent: new Vec3(), soft: new Vec3(), raised: new Vec3() }
  const readPalette = () => {
    palette.ink = cssColor('--ink')
    palette.bg = cssColor('--bg')
    palette.accent = cssColor('--accent')
    palette.soft = cssColor('--ink-soft')
    palette.raised = cssColor('--bg-raised')
  }
  readPalette()

  const nodes = (gltf.nodes as (Transform & { name?: string })[]).filter((n) => n && n.name)
  nodes.forEach((node, i) => {
    const name = node.name as string
    const isBrowser = name.startsWith('browser')
    node.setParent(isBrowser ? browser : card)
    const meshes = node.children.filter((c): c is Mesh => c instanceof Mesh)
    if (!meshes.length) return

    const geometry = meshes[0].geometry
    if (!geometry.bounds) geometry.computeBoundingBox()
    const b = geometry.bounds
    const half = [Math.max(0.01, (b.max.x - b.min.x) / 2), Math.max(0.01, (b.max.y - b.min.y) / 2)]
    const solid = new Program(gl, {
      vertex: solidVertex,
      fragment: solidFragment,
      transparent: true,
      cullFace: false,
      uniforms: {
        uMatcap: { value: matcap },
        uColor: { value: new Vec3(1, 1, 1) },
        uCodeBg: { value: new Vec3() },
        uCodeInk: { value: new Vec3() },
        uCodeDim: { value: new Vec3() },
        uHalf: { value: half },
        uSeed: { value: i * 13.1 },
        uFill: { value: 0 },
        uCode: { value: 0 },
        uReal: { value: 0 },
        uGloss: { value: GLOSSY.has(name) ? 1 : 0 },
        uShine: { value: 0 },
      },
    })
    for (const m of meshes) m.program = solid

    const line = new Program(gl, {
      vertex: lineVertex,
      fragment: lineFragment,
      transparent: true,
      cullFace: false,
      depthWrite: false,
      uniforms: {
        uColor: { value: new Vec3() },
        uAlpha: { value: 1 },
        uDraw: { value: 0 },
        uRes: { value: [1, 1] },
        uWidth: { value: 1.5 },
        uWobble: { value: 1 },
        uTime: { value: 0 },
        uOvershoot: { value: 1 },
      },
    })
    const lines = new Mesh(gl, { geometry: edgeGeometry(gl, geometry, i / nodes.length), program: line, frustumCulled: false })
    lines.setParent(node)

    parts.push({ name, node, home: node.position.clone(), solid, line, lift: LAYERS[name] ?? 0, order: Object.keys(LAYERS).indexOf(name) })
  })

  const state: CardStage = {
    phase: 0,
    draw: 0,
    pointer: { x: 0, y: 0 },
    vel: 0,
    setActive: (on) => (active = on),
    destroy,
  }

  // Spots, in world units on the card's plane (z = 0). Read on resize: both are pinned with the
  // canvas, so their boxes relative to it don't change while scrolling.
  type Spot = { x: number; y: number; scale: number }
  let spotSketch: Spot = { x: 0, y: 0, scale: 1 }
  let spotStage: Spot = { x: 0, y: 0, scale: 1 }
  let res = [1, 1]
  const toSpot = (el: HTMLElement, box: DOMRect, fit: { w: number; h: number }): Spot => {
    const r = el.getBoundingClientRect()
    const unit = (2 * Math.tan(((camera.fov / 2) * Math.PI) / 180) * DIST) / box.height // world units per px
    return {
      x: (r.left + r.width / 2 - box.left - box.width / 2) * unit,
      y: -(r.top + r.height / 2 - box.top - box.height / 2) * unit,
      scale: Math.max(0.05, Math.min((r.width * unit) / fit.w, (r.height * unit) / fit.h)),
    }
  }
  const resize = () => {
    const box = canvas.parentElement!.getBoundingClientRect()
    const w = Math.max(1, box.width)
    const h = Math.max(1, box.height)
    renderer.setSize(w, h)
    camera.perspective({ aspect: w / h })
    res = [w / 2, h / 2]
    spotStage = toSpot(spots.stage, box, STAGE)
    const sketchShown = spots.sketch && getComputedStyle(spots.sketch).display !== 'none'
    spotSketch = sketchShown ? toSpot(spots.sketch!, box, CARD) : { ...spotStage, scale: spotStage.scale * 0.6 }
  }
  const ro = new ResizeObserver(resize)
  ro.observe(canvas.parentElement!)
  resize()

  const themeObserver = new MutationObserver(readPalette)
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })

  let active = false
  let raf = 0
  const tilt = { x: 0, y: 0 }
  let spin = 0
  const start = performance.now()

  const frame = () => {
    raf = requestAnimationFrame(frame)
    if (!active) return
    const now = (performance.now() - start) / 1000
    const p = state.phase
    const ship = smooth(2.4, 3.0, p)
    // On twos: until the render takes over, the clock (and so every pose) steps at 12 fps,
    // like hand-drawn animation; the finished render runs at full frame rate.
    const time = ship < 0.5 ? Math.floor(now * 12) / 12 : now
    const boil = Math.floor(now * 8) / 8

    // ── The four looks, as smooth functions of phase ──
    const sketch = 1 - smooth(0.15, 0.85, p)
    const explodeIn = smooth(0.45, 1.1, p)
    const settle = smooth(1.45, 2.05, p)
    const fill = Math.max(smooth(0.7, 1.05, p) * 0.06, smooth(1.4, 1.85, p))
    const code = smooth(1.45, 1.95, p) * (1 - smooth(2.4, 2.8, p))
    // Ink: full in the pencil test, lighter over the paint, a whisper over the final render.
    const lineAlpha = mix(mix(1, 0.6, smooth(1.6, 2.1, p)), 0.22, ship)

    // ── Travel: sketch spot → stage spot, with anticipation, an arc, stretch and squash ──
    const t = clamp01((p - 0.1) / 0.8)
    const antic = Math.sin(clamp01(t / 0.18) * Math.PI) * 0.06 // a small pull back before it goes
    const travel = backOut(smooth(0.12, 1, t), 1.2) - antic * (1 - smooth(0.12, 0.3, t))
    const x = mix(spotSketch.x, spotStage.x, travel)
    const y = mix(spotSketch.y, spotStage.y, travel) + Math.sin(clamp01(travel) * Math.PI) * 0.5 // the arc
    const scale = mix(spotSketch.scale, spotStage.scale, clamp01(travel))
    // Stretch with speed mid-travel, squash on landing; volume roughly kept.
    const speed = t > 0 && t < 1 ? Math.sin(t * Math.PI) : 0
    const land = t > 0.82 && t < 1 ? Math.sin(((t - 0.82) / 0.18) * Math.PI) : 0
    const stretch = 1 + speed * 0.14 - land * 0.1
    rig.position.set(x, y, 0)
    rig.scale.set(scale / Math.sqrt(stretch), scale * stretch, scale)
    rig.rotation.z = -speed * 0.12 * Math.sign(spotStage.x - spotSketch.x || 1)

    // ── Pose: a sketch at a slight angle, a three-quarter turn for the layers, square on, then a
    // slow turntable for the render so its depth and reflections show ──
    tilt.x += (state.pointer.y * 0.12 - tilt.x) * 0.06
    tilt.y += (state.pointer.x * 0.18 - tilt.y) * 0.06
    spin += (state.vel * 0.25 - spin) * 0.08
    const yaw = mix(mix(mix(-0.18, -0.62, smooth(0.3, 1.1, p)), -0.3, smooth(1.4, 2.0, p)), Math.sin(time * 0.45) * 0.42, ship)
    const pitch = mix(mix(0.1, 0.28, smooth(0.3, 1.1, p)), 0.06, smooth(1.5, 2.6, p))
    pose.rotation.set(pitch + tilt.x, yaw + tilt.y + spin, 0)
    pose.position.y = Math.sin(time * 0.9) * 0.05

    const cardScale = mix(1, 0.8, ship)
    card.scale.set(cardScale, cardScale, cardScale)
    card.position.set(0, mix(0, -0.12, ship), 0)
    const pop = backOut(ship)
    browser.scale.set(0.6 + 0.4 * pop, 0.6 + 0.4 * pop, 1)
    browser.position.set(0, 0, mix(-2.5, 0, pop))
    browser.visible = ship > 0.001

    shadowProgram.uniforms.uAlpha.value = mix(0.3, 1, ship) * smooth(0.6, 1.2, p)

    // ── Colours: pencil in accent, clean-up in soft ink, code panels, finished palette ──
    const lineColor = lerp3(lerp3(palette.accent, palette.soft, smooth(0.3, 1.0, p)), palette.accent, smooth(1.5, 2.2, p))
    const codeBg = lerp3(palette.bg, palette.raised, 0.5)
    for (const part of parts) {
      const isBrowser = part.name.startsWith('browser')
      // Per-part snap: each layer comes home a beat after the one below it, overshooting a little.
      const delay = Math.max(0, part.order) * 0.09
      const home = 1 - backOut(clamp01((settle - delay) / 0.55))
      const lift = part.lift * explodeIn * (settle > 0 ? home : 1)
      part.node.position.set(part.home.x, part.home.y, part.home.z + lift)

      const final =
        part.name === 'base'
          ? palette.ink
          : part.name === 'thumb' || part.name === 'browser_dot1'
            ? palette.accent
            : part.name === 'browser'
              ? palette.raised
              : isBrowser
                ? palette.soft
                : palette.bg
      const su = part.solid.uniforms
      su.uColor.value = final
      su.uCodeBg.value = part.name === 'base' ? codeBg : lerp3(codeBg, palette.raised, 0.6)
      su.uCodeInk.value = palette.accent
      su.uCodeDim.value = palette.soft
      su.uFill.value = isBrowser ? ship : fill
      su.uCode.value = isBrowser ? 0 : code
      su.uReal.value = ship
      su.uShine.value = ship > 0.99 ? (now * 0.2) % 1 : 0
      part.solid.depthWrite = su.uFill.value > 0.98

      const lu = part.line.uniforms
      lu.uColor.value = lineColor
      // The browser is drawn on as it arrives; the card's pencil was drawn on entry.
      lu.uAlpha.value = isBrowser ? ship * 0.5 : lineAlpha
      lu.uDraw.value = isBrowser ? smooth(2.35, 2.95, p) : state.draw
      lu.uWobble.value = mix(0.35, 1, sketch)
      lu.uOvershoot.value = mix(0.35, 1, sketch)
      lu.uWidth.value = mix(1.3, 2.4, sketch) * Math.min(window.devicePixelRatio, 2)
      lu.uRes.value = [res[0] * renderer.dpr, res[1] * renderer.dpr]
      lu.uTime.value = boil
    }

    renderer.render({ scene, camera })
  }
  raf = requestAnimationFrame(frame)

  function destroy() {
    cancelAnimationFrame(raf)
    ro.disconnect()
    themeObserver.disconnect()
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }

  return state
}
