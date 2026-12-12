import { Renderer, Camera, Transform, Program, Mesh, Geometry, Plane, Texture, Vec3, GLTFLoader } from 'ogl'

/**
 * The Process card: one drawing, worked up until it's a render.
 *
 * A model built in Blender (scripts/blender/process_card.py) sits on the stage from the start;
 * scrolling (`phase` 0 → 3) takes it through the stages an illustrator would, each one a drawing
 * of the final render (its light and shade decide where the pencil goes):
 *
 *   Sketch      loose blue pencil, doubled strokes, hatching for the shading; it boils on twos
 *   Structure   the lines tighten into graphite, the shading becomes a four-value study, and
 *               the layers lift off the card one by one over the construction grid
 *   Code        flat colour, part by part; the card's face is an editor typing the component
 *   Ship        each part pops out of its line of code; the render converges out of noise like
 *               a path tracer; a browser window is drawn on around it; a turntable on full frames
 */

export type CardStage = {
  /** 0 → 3 through the four steps. */
  phase: number
  /** 0 → 1: how much of the first sketch has been drawn (on arrival). */
  draw: number
  /** Pointer in -1…1; scroll velocity for a little spin. */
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
/** Overshoots a little before settling: the snap of a part clicking into place. */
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
varying vec3 vObjNormal;
varying vec3 vLocal;
varying float vAO;
void main() {
  vNormal = normalize(normalMatrix * normal);
  vObjNormal = normal;
  vLocal = position;
  vAO = color.r;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const solidFragment = /* glsl */ `
precision highp float;
uniform sampler2D uMatcap;  // R diffuse, G glossy, B satin: studio light rendered in Blender
uniform sampler2D uCodeMap; // the editor, typed out (base part only)
uniform vec3 uColor;
uniform vec3 uPaper;        // the page
uniform vec3 uPencil;       // the blue pencil of the first sketch
uniform vec3 uGraphite;
uniform vec2 uHalf;         // the part's half width/height
uniform float uFill;
uniform float uCode;        // 0 → 1: this face shows the editor
uniform float uGloss;       // 1 glossy, 0 satin
uniform float uShine;
uniform float uTone;        // 0 → 1: pencil hatching → graphite value study
uniform float uColorize;    // 0 → 1: value study → flat colour
uniform float uRender;      // 0 → 1: flat colour → the render, converging out of noise
uniform float uTime;        // stepped: each step is a new drawing
uniform float uDpr;
varying vec3 vNormal;
varying vec3 vObjNormal;
varying vec3 vLocal;
varying float vAO;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

void main() {
  vec3 n = normalize(vNormal);
  float ao = mix(0.45, 1.0, smoothstep(0.15, 0.95, vAO));

  // The finished look: the part's colour lit by the Blender matcap, plus reflections and a sheen.
  vec3 mc = texture2D(uMatcap, n.xy * 0.48 + 0.5).rgb;
  float spec = mix(mc.b, mc.g, uGloss);
  vec3 real = uColor * (0.1 + 0.95 * mc.r) * ao + spec * 0.85;
  float band = vLocal.x * 0.55 + vLocal.y * 0.35 - (uShine * 5.0 - 2.5);
  real += smoothstep(0.16, 0.0, abs(band)) * 0.18 * step(0.001, uShine) * (0.4 + 0.6 * uGloss);

  // Every earlier stage is a drawing *of that render*: how far each pixel of it is from the
  // paper is how much pencil goes down there.
  float value = clamp(abs(luma(real) - luma(uPaper)) * 1.3, 0.0, 1.0);
  vec2 fc = gl_FragCoord.xy / uDpr;
  float grain = hash(floor(fc * 0.8));

  // 1. Pencil: hatching on the page (screen space), cross-hatched in the darks, redrawn on
  //    every boil with a slightly different hand.
  float j = hash(vec2(uTime, 3.1)) * 9.0;
  float w = sin(fc.y * 0.09 + uTime * 4.0) * 0.9;
  float h1 = abs(fract((fc.x + fc.y + w + j) / 7.0) - 0.5) * 2.0;
  float h2 = abs(fract((fc.x - fc.y - w + j * 0.6) / 7.0) - 0.5) * 2.0;
  float hatch = max(step(h1, value * 0.5), step(h2, (value - 0.5) * 0.7)) * mix(0.5, 1.0, grain);
  vec4 sketch = vec4(uPencil, hatch * 0.5);

  // 2. Value study: a graphite wash in four values, on grainy paper.
  float v = floor(value * 4.0 + 0.5) / 4.0;
  vec4 study = vec4(mix(uPaper, uGraphite, v * 0.8) + (grain - 0.5) * 0.05, 0.95);

  // 3. Flat colour: two-tone cel paint, and the editor on the card's face.
  float key = max(dot(n, normalize(vec3(-0.45, 0.65, 0.9))), 0.0);
  vec3 paint = uColor * mix(0.82, 1.0, step(0.45, key)) * mix(0.82, 1.0, ao);
  vec2 uv = vLocal.xy / max(uHalf, vec2(0.01)) * 0.5 + 0.5;
  paint = mix(paint, texture2D(uCodeMap, uv).rgb, uCode * step(0.5, vObjNormal.z));

  // 4. Render, converging like a path tracer: big noisy samples that get smaller and settle.
  float size = mix(12.0, 1.0, uRender);
  // (+0.002: hash() lands on exactly 0 for a few cells in float32, which would always pass.)
  float sampled = step(hash(floor(gl_FragCoord.xy / size) * 0.731 + floor(uRender * 10.0) * 7.0) + 0.002, uRender * uRender * 1.15);
  vec3 noisy = real + (hash(gl_FragCoord.xy + uTime * 61.0) - 0.5) * 0.3 * (1.0 - uRender);
  vec4 colour = vec4(mix(paint, noisy, sampled), 1.0);

  vec4 col = mix(sketch, study, uTone);
  col = mix(col, colour, uColorize);
  gl_FragColor = vec4(col.rgb, col.a * uFill);
}
`

// Lines are drawn as screen-space quads (WebGL lines are 1px), each segment's two ends known.
const lineVertex = /* glsl */ `
attribute vec3 position;
attribute vec3 other;
attribute float side;
attribute float draw;
attribute float rnd;
attribute float pass;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform vec2 uRes;
uniform float uWidth;
uniform float uWobble;
uniform float uTime;   // stepped: each step is a new drawing (the boil)
uniform float uOvershoot;
uniform float uLoose;  // 1: sketchy, two strokes that disagree; 0: one clean line
varying float vDraw;
varying float vPass;

vec3 wobble(vec3 p) {
  // A hand that isn't steady: drift along the stroke, continuous along it so curves stay
  // whole, with a new phase for every drawing.
  float k = uTime * 1.7 + pass * 2.3;
  return p + uWobble * (0.02 + pass * uLoose * 0.025) * vec3(
    sin(p.y * 7.0 + p.x * 2.0 + k),
    sin(p.x * 6.0 - p.y * 3.0 - k * 1.3),
    0.0
  );
}

void main() {
  vDraw = draw;
  vPass = pass;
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
uniform float uLoose;
varying float vDraw;
varying float vPass;
void main() {
  if (vDraw > uDraw) discard;
  gl_FragColor = vec4(uColor, uAlpha * mix(1.0, uLoose * 0.55, vPass));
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

type Seg = [number[], number[]]

/** Segments as line quads: each end knows the other, so the shader can give them width. */
function linesGeometry(gl: Renderer['gl'], segs: Seg[], order: (a: number[], b: number[], i: number) => number) {
  const position: number[] = []
  const other: number[] = []
  const side: number[] = []
  const draw: number[] = []
  const rnd: number[] = []
  const pass: number[] = []
  const idx: number[] = []
  for (const k of [0, 1]) segs.forEach(([A, B], i) => {
    const d = order(A, B, i)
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
      pass.push(k)
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
  })
  return new Geometry(gl, {
    position: { size: 3, data: new Float32Array(position) },
    other: { size: 3, data: new Float32Array(other) },
    side: { size: 1, data: new Float32Array(side) },
    draw: { size: 1, data: new Float32Array(draw) },
    rnd: { size: 1, data: new Float32Array(rnd) },
    pass: { size: 1, data: new Float32Array(pass) },
    index: { data: new Uint32Array(idx) },
  })
}

/** Feature edges of a triangle mesh (boundaries and creases sharper than ~35°). */
function featureEdges(source: Geometry): Seg[] {
  const pos = source.attributes.position.data as Float32Array
  const index = source.attributes.index?.data as Uint16Array | Uint32Array | undefined
  const triCount = index ? index.length / 3 : pos.length / 9
  const vi = (t: number, k: number) => (index ? index[t * 3 + k] : t * 3 + k)
  const at = (i: number) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]
  const key = (i: number) => at(i).map((v) => Math.round(v * 1e4)).join(',')
  const edges = new Map<string, { a: number; b: number; normals: Vec3[] }>()
  for (let t = 0; t < triCount; t++) {
    const ids = [vi(t, 0), vi(t, 1), vi(t, 2)]
    const p = ids.map((i) => new Vec3(...(at(i) as [number, number, number])))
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
  const out: Seg[] = []
  for (const e of edges.values()) {
    const [n0, n1] = e.normals
    if (e.normals.length === 1 || (n1 && n0.dot(n1) < Math.cos((35 * Math.PI) / 180))) out.push([at(e.a), at(e.b)])
  }
  return out
}

/** Draw order that sweeps around a shape like a pencil tracing its outline. */
const sweep = (segs: Seg[], seed: number) => {
  let cx = 0
  let cy = 0
  for (const [a] of segs) {
    cx += a[0] / segs.length
    cy += a[1] / segs.length
  }
  return (A: number[], B: number[]) =>
    ((Math.atan2((A[1] + B[1]) / 2 - cy, (A[0] + B[0]) / 2 - cx) / (Math.PI * 2) + 0.5) * 0.7 + seed * 0.3) % 1
}

// Construction lines: the guides an animator roughs in first. They straighten into the grid
// of the Structure step. In the card's space (it's 1.6 × 2.0, centred).
const GUIDES: Seg[] = [
  [[-0.8, -1.4, 0.04], [-0.8, 1.4, 0.04]],
  [[0.8, -1.4, 0.04], [0.8, 1.4, 0.04]],
  [[-1.2, 1.0, 0.04], [1.2, 1.0, 0.04]],
  [[-1.2, -1.0, 0.04], [1.2, -1.0, 0.04]],
  [[-1.1, 0.01, 0.04], [1.1, 0.01, 0.04]],
  [[-1.1, -0.19, 0.04], [1.1, -0.19, 0.04]],
  [[-1.1, -0.74, 0.04], [1.1, -0.74, 0.04]],
  [[-0.68, -1.3, 0.04], [-0.68, 1.3, 0.04]],
  [[-0.8, -1.0, 0.04], [0.8, 1.0, 0.04]],
]

// The code the card is built from. Each line is [text, kind] runs. Lines 5–8 are the parts:
// in Ship, each pops out of its line.
type Run = [string, 'kw' | 'tag' | 'attr' | 'str' | 'expr' | 'dim' | 'ink']
const CODE: Run[][] = [
  [['---', 'dim']],
  [['import', 'kw'], [' Button ', 'ink'], ['from', 'kw'], [" './Button'", 'str']],
  [['const', 'kw'], [' { p } = ', 'ink'], ['Astro', 'expr'], ['.props', 'ink']],
  [['---', 'dim']],
  [['<article', 'tag'], [' class', 'attr'], ['=', 'ink'], ['"card"', 'str'], ['>', 'tag']],
  [['  <Cover', 'tag'], [' hue', 'attr'], ['=', 'ink'], ['{p.hue}', 'expr'], [' />', 'tag']],
  [['  <h4>', 'tag'], ['{p.title}', 'expr'], ['</h4>', 'tag']],
  [['  <p>', 'tag'], ['{p.summary}', 'expr'], ['</p>', 'tag']],
  [['  <Button>', 'tag'], ['View work', 'ink'], ['</Button>', 'tag']],
  [['</article>', 'tag']],
]
const CODE_CHARS = CODE.reduce((n, line) => n + line.reduce((m, [t]) => m + t.length, 0) + 1, 0)
// Which code line each part comes out of.
const PART_LINE: Record<string, number> = { thumb: 5, title: 6, line1: 7, line2: 7, button: 8 }

function cssColor(name: string) {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  const m = raw.match(/^#([0-9a-f]{6})$/i)
  if (!m) return new Vec3(0.5, 0.5, 0.5)
  const n = parseInt(m[1], 16)
  return new Vec3(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
}
const lerp3 = (a: Vec3, b: Vec3, t: number) => new Vec3(mix(a.x, b.x, t), mix(a.y, b.y, t), mix(a.z, b.z, t))
const rgb = (v: Vec3, a = 1) => `rgb(${Math.round(v.x * 255)} ${Math.round(v.y * 255)} ${Math.round(v.z * 255)} / ${a})`

// Parts in the order they move (layers lift, are painted, sink and pop out in this order).
const ORDER = ['thumb', 'title', 'line1', 'line2', 'button']
// How far each part lifts off the card in Structure (glTF +z is towards the camera).
const LIFT: Record<string, number> = { thumb: 0.5, title: 0.8, line1: 1.0, line2: 1.15, button: 1.4 }
const GLOSSY = new Set(['base', 'title', 'line1', 'line2', 'button', 'browser'])

// What has to fit inside each spot, in world units.
const STAGE = { w: 3.1, h: 2.9 }

export async function createCardStage(
  canvas: HTMLCanvasElement,
  urls: { model: string; matcap: string },
  spots: { stage: HTMLElement },
): Promise<CardStage | null> {
  // A canvas keeps one context for life, so every stage gets its own: two stages (one being torn
  // down while the next loads) must never share a context the first one is about to lose.
  const fresh = canvas.cloneNode(false) as HTMLCanvasElement
  canvas.replaceWith(fresh)
  canvas = fresh

  let renderer: Renderer
  try {
    renderer = new Renderer({ canvas, dpr: Math.min(window.devicePixelRatio, 2), alpha: true, antialias: true })
  } catch {
    return null
  }
  const gl = renderer.gl
  if (!gl || gl.isContextLost()) return null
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

  const palette = { ink: new Vec3(), bg: new Vec3(), accent: new Vec3(), soft: new Vec3(), raised: new Vec3() }
  let paletteVersion = 0
  const readPalette = () => {
    palette.ink = cssColor('--ink')
    palette.bg = cssColor('--bg')
    palette.accent = cssColor('--accent')
    palette.soft = cssColor('--ink-soft')
    palette.raised = cssColor('--bg-raised')
    paletteVersion++
  }
  readPalette()

  // ── The editor: a canvas texture, redrawn only when what it shows changes ──
  const codeCanvas = document.createElement('canvas')
  codeCanvas.width = 512
  codeCanvas.height = 640
  const codeTex = new Texture(gl, { image: codeCanvas, generateMipmaps: false, flipY: true })
  const mono = getComputedStyle(document.documentElement).getPropertyValue('--mono').trim() || 'monospace'
  let codeKey = ''
  const drawCode = (typed: number, caretOn: boolean, hot: number) => {
    const key = `${Math.floor(typed)}|${caretOn}|${hot}|${paletteVersion}`
    if (key === codeKey) return
    codeKey = key
    const ctx = codeCanvas.getContext('2d')!
    const W = codeCanvas.width
    const H = codeCanvas.height
    ctx.fillStyle = rgb(lerp3(palette.raised, palette.bg, 0.35))
    ctx.fillRect(0, 0, W, H)
    // Title bar: three dots and the file name.
    ctx.fillStyle = rgb(lerp3(palette.raised, palette.ink, 0.06))
    ctx.fillRect(0, 0, W, 64)
    ;[palette.accent, palette.soft, palette.soft].forEach((c, i) => {
      ctx.fillStyle = rgb(c, i ? 0.5 : 1)
      ctx.beginPath()
      ctx.arc(40 + i * 26, 32, 8, 0, Math.PI * 2)
      ctx.fill()
    })
    ctx.font = `500 20px ${mono}`
    ctx.fillStyle = rgb(palette.soft)
    ctx.fillText('Card.astro', 136, 39)

    const colors: Record<Run[1], string> = {
      kw: rgb(palette.accent),
      tag: rgb(palette.accent),
      attr: rgb(palette.soft),
      str: rgb(palette.ink),
      expr: rgb(lerp3(palette.ink, palette.accent, 0.45)),
      dim: rgb(palette.soft, 0.6),
      ink: rgb(palette.ink),
    }
    ctx.font = `500 22px ${mono}`
    const lh = 50
    const top = 118
    let left = typed
    let caret = [0, 0]
    CODE.forEach((line, row) => {
      const y = top + row * lh
      if (row === hot) {
        ctx.fillStyle = rgb(palette.accent, 0.16)
        ctx.fillRect(0, y - 33, W, lh - 4)
      }
      ctx.fillStyle = rgb(palette.soft, 0.45)
      ctx.fillText(String(row + 1).padStart(2, ' '), 18, y)
      let x = 66
      for (const [text, kind] of line) {
        if (left <= 0) break
        const shown = text.slice(0, Math.max(0, Math.floor(left)))
        ctx.fillStyle = colors[kind]
        ctx.fillText(shown, x, y)
        x += ctx.measureText(shown).width
        left -= text.length
        caret = [x, y]
      }
      left -= 1 // the newline
      if (left > 0) caret = [66, y + lh]
    })
    if (caretOn) {
      ctx.fillStyle = rgb(palette.accent)
      ctx.fillRect(caret[0] + 2, caret[1] - 24, 12, 30)
    }
    codeTex.image = codeCanvas
    codeTex.needsUpdate = true
  }
  drawCode(0, false, -1)

  // ── Shadow ──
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

  const lineProgram = () =>
    new Program(gl, {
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
        uLoose: { value: 1 },
      },
    })

  // ── Construction lines / grid ──
  const guideProgram = lineProgram()
  const guides = new Mesh(gl, {
    geometry: linesGeometry(gl, GUIDES, (_a, _b, i) => i / GUIDES.length),
    program: guideProgram,
    frustumCulled: false,
  })
  guides.setParent(card)

  // ── Parts ──
  type Part = { name: string; node: Transform; home: Vec3; solid: Program; line: Program; order: number }
  const parts: Part[] = []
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
    const solid = new Program(gl, {
      vertex: solidVertex,
      fragment: solidFragment,
      transparent: true,
      cullFace: false,
      uniforms: {
        uMatcap: { value: matcap },
        uCodeMap: { value: codeTex },
        uColor: { value: new Vec3(1, 1, 1) },
        uPaper: { value: new Vec3() },
        uPencil: { value: new Vec3() },
        uGraphite: { value: new Vec3() },
        uHalf: { value: [Math.max(0.01, (b.max.x - b.min.x) / 2), Math.max(0.01, (b.max.y - b.min.y) / 2)] },
        uFill: { value: 0 },
        uCode: { value: 0 },
        uGloss: { value: GLOSSY.has(name) ? 1 : 0 },
        uShine: { value: 0 },
        uTone: { value: 0 },
        uColorize: { value: 0 },
        uRender: { value: 0 },
        uTime: { value: 0 },
        uDpr: { value: 1 },
      },
    })
    for (const m of meshes) m.program = solid

    const edges = featureEdges(geometry)
    const line = lineProgram()
    const lines = new Mesh(gl, { geometry: linesGeometry(gl, edges, sweep(edges, i / nodes.length)), program: line, frustumCulled: false })
    lines.setParent(node)

    parts.push({ name, node, home: node.position.clone(), solid, line, order: ORDER.indexOf(name) })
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
  let spotStage: Spot = { x: 0, y: 0, scale: 1 }
  let size = [1, 1]
  const toSpot = (el: HTMLElement, frame: DOMRect, fit: { w: number; h: number }): Spot => {
    const r = el.getBoundingClientRect()
    const unit = (2 * Math.tan(((camera.fov / 2) * Math.PI) / 180) * DIST) / frame.height // world units per px
    return {
      x: (r.left + r.width / 2 - frame.left - frame.width / 2) * unit,
      y: -(r.top + r.height / 2 - frame.top - frame.height / 2) * unit,
      scale: Math.max(0.05, Math.min((r.width * unit) / fit.w, (r.height * unit) / fit.h)),
    }
  }
  const resize = () => {
    const frame = canvas.parentElement!.getBoundingClientRect()
    const w = Math.max(1, frame.width)
    const h = Math.max(1, frame.height)
    renderer.setSize(w, h)
    camera.perspective({ aspect: w / h })
    camera.updateMatrixWorld()
    size = [w, h]
    spotStage = toSpot(spots.stage, frame, STAGE)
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
  let codeStart: number | null = null
  // Glitches: while a move is under way, now and then the drawing flashes another of its stages
  // for a few frames, torn and colour-split like a bad tape. At most ~2 a second (well under the
  // 3-flashes-a-second limit), and only on the drawing, never the whole screen.
  const glitch = { until: 0, next: 0, look: 0 }
  let glitchStyle = ''
  const start = performance.now()

  const frame = () => {
    raf = requestAnimationFrame(frame)
    if (!active) return
    const now = (performance.now() - start) / 1000
    const p = state.phase
    const m1 = clamp01(p) // Sketch → Structure
    const m2 = clamp01(p - 1) // Structure → Code
    const m3 = clamp01(p - 2) // Code → Ship

    // The render converges out of noise.
    const render = clamp01((m3 - 0.45) / 0.4)
    // On twos until the render lands: the clock (and so every pose and the boil) steps at 12 fps.
    const hand = render < 0.5
    const time = hand ? Math.floor(now * 12) / 12 : now
    const boil = hand ? Math.floor(now * 8) / 8 : 0

    // ── Move 1 beats: the lines tighten (.1–.6) · the shading becomes a value study, part
    //    by part (.15–.7) · the layers lift, one by one (.62–1) ──
    const clean = smooth(0.1, 0.6, m1)
    const structureHold = smooth(0.8, 1, m1) * (1 - smooth(0, 0.3, m2))

    // ── Move 2 beats: paint (0–.45, staggered) · sink home (.25–.75) · editor (.55–.75) ──
    // The editor stays until the render tiles replace it.
    const editor = smooth(0.55, 0.75, m2) * (1 - smooth(0.85, 0.9, m3))

    // ── Move 3 beats: finish typing (0–.15) · pop out (.15–.75) · render (.45–.85) ·
    //    browser (.55–.95) · push in (.82–1) ──
    const ship = smooth(0.6, 0.95, m3)
    const settled = smooth(0.9, 1, m3)

    // Typing: scrubbed in as the editor appears, then typed live while you hold on Code.
    if (m2 >= 0.92 && codeStart === null) codeStart = now
    if (m2 < 0.85) codeStart = null
    const live = codeStart === null ? 0 : (now - codeStart) * 26
    const typed = Math.max(smooth(0.75, 1, m2) * 12 + live, smooth(0, 0.15, m3) * CODE_CHARS)
    const popping = ORDER.findIndex((_, i) => {
      const w = smooth(0.15 + 0.1 * i, 0.32 + 0.1 * i, m3)
      return w > 0 && w < 1
    })
    const hot = popping >= 0 ? PART_LINE[ORDER[popping]] : -1
    drawCode(Math.min(typed, CODE_CHARS), Math.floor(now * 2) % 2 === 0 || typed < CODE_CHARS, hot)

    const moving = [m1, m2, m3].some((m) => m > 0.04 && m < 0.96)
    if (moving && now > glitch.next && Math.random() < 0.05 + Math.abs(state.vel) * 0.2) {
      glitch.until = now + 0.05 + Math.random() * 0.09
      glitch.next = glitch.until + 0.45 + Math.random() * 0.5
      glitch.look = Math.floor(Math.random() * 4)
    }
    const glitching = now < glitch.until
    const style = glitching
      ? `translate(${Math.round((Math.random() - 0.5) * 18)}px, ${Math.round((Math.random() - 0.5) * 4)}px)|inset(${Math.round(Math.random() * 40)}% 0 ${Math.round(Math.random() * 40)}% 0)`
      : ''
    if (style !== glitchStyle) {
      glitchStyle = style
      const [transform = '', clip = ''] = style.split('|')
      canvas.style.transform = transform
      canvas.style.clipPath = clip
      canvas.parentElement?.classList.toggle('is-glitch', glitching)
    }

    // ── Rig: in the stage spot from the first line; a small push in as the render lands ──
    const push = 1 + 0.05 * Math.sin(Math.PI * smooth(0.82, 1, m3))
    const scale = spotStage.scale * push
    rig.position.set(spotStage.x, spotStage.y, 0)
    rig.scale.set(scale, scale, scale)

    // ── Pose: slight angle → three-quarter for the layers → face on to read the code →
    //    turntable for the render ──
    tilt.x += (state.pointer.y * 0.12 - tilt.x) * 0.06
    tilt.y += (state.pointer.x * 0.18 - tilt.y) * 0.06
    spin += (state.vel * 0.25 - spin) * 0.08
    let yaw = mix(-0.18, -0.62, smooth(0.55, 1, m1))
    yaw = mix(yaw, -0.1, smooth(0.3, 0.8, m2))
    yaw = mix(yaw, Math.sin(now * 0.45) * 0.38, settled)
    yaw += Math.sin(time * 0.5) * 0.07 * structureHold
    let pitch = mix(0.1, 0.28, smooth(0.55, 1, m1))
    pitch = mix(pitch, 0.04, smooth(0.3, 0.8, m2))
    pose.rotation.set(pitch + tilt.x, yaw + tilt.y + spin, 0)
    pose.position.y = Math.sin(time * 0.9) * 0.05

    const cardScale = mix(1, 0.8, ship)
    card.scale.set(cardScale, cardScale, cardScale)
    card.position.set(0, mix(0, -0.12, ship), 0)
    const pop = backOut(smooth(0.6, 0.9, m3))
    browser.scale.set(0.6 + 0.4 * pop, 0.6 + 0.4 * pop, 1)
    browser.position.set(0, 0, mix(-1.2, 0, pop))
    browser.visible = m3 > 0.55

    shadowProgram.uniforms.uAlpha.value = smooth(0.7, 1, m3)
    const res = [(size[0] / 2) * renderer.dpr, (size[1] / 2) * renderer.dpr]
    const dpr = Math.min(window.devicePixelRatio, 2)

    // ── Ink ──
    // Blue pencil → graphite clean-up → the ink of the paint stage → almost gone in the render.
    const lineColor = lerp3(lerp3(palette.accent, palette.ink, clean), palette.accent, smooth(0.6, 0.9, m2))
    const lineAlpha = mix(mix(0.9, 0.6, smooth(0.6, 0.9, m2)), 0.12, smooth(0.5, 0.9, m3))
    const wobble = mix(1, 0.35, clean) * (hand ? 1 : 0.4)

    // Construction lines: in the sketch they're redrawn in a loop (rough in, hold, fade); on
    // landing they straighten into the grid; they're gone once painting starts.
    const loop = (now % 3.2) / 3.2
    const gu = guideProgram.uniforms
    gu.uColor.value = lerp3(palette.accent, palette.soft, clean)
    gu.uAlpha.value = mix(0.45 * (1 - smooth(0.8, 1, loop)), 0.32, clean) * (1 - smooth(0, 0.25, m2)) * state.draw
    gu.uDraw.value = mix(smooth(0, 0.4, loop), 1, clean)
    gu.uWobble.value = wobble
    gu.uOvershoot.value = 1 - clean
    gu.uLoose.value = 0
    gu.uWidth.value = mix(1.1, 0.8, clean) * dpr
    gu.uRes.value = res
    gu.uTime.value = boil

    for (const part of parts) {
      const isBrowser = part.name.startsWith('browser')
      const i = part.order
      let z = 0
      let px = 0
      let py = 0
      let hidden = 0 // 0 → 1 while the part is sunk into the editor: its ink goes too
      if (i >= 0) {
        // Lift one by one, float on the grid, sink home one by one, sink into the editor,
        // then pop back out of the code, each with a little overshoot.
        const up = backOut(smooth(0.62 + 0.06 * i, 0.86 + 0.03 * i, m1))
        const home = backOut(smooth(0.25 + 0.06 * i, 0.5 + 0.06 * i, m2))
        const bob = Math.sin(time * 1.4 + i * 0.8) * 0.05 * structureHold
        const sink = smooth(0.5, 0.65, m2) - backOut(smooth(0.15 + 0.1 * i, 0.32 + 0.1 * i, m3))
        z = LIFT[part.name] * (up - home) + bob - 0.09 * sink
        hidden = clamp01(sink)
        // Depth that follows the cursor once it's rendered.
        px = state.pointer.x * 0.03 * (i + 1) * settled
        py = -state.pointer.y * 0.025 * (i + 1) * settled
      }
      part.node.position.set(part.home.x + px, part.home.y + py, part.home.z + z)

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
      // Each stage reaches the parts one at a time, the card first. The browser arrives already
      // in colour, as the render converges.
      const k = Math.max(0, i + 1)
      let tone = isBrowser ? 1 : smooth(0.15 + 0.06 * k, 0.4 + 0.06 * k, m1)
      let colorize = isBrowser ? 1 : smooth(0.02 + 0.05 * k, 0.25 + 0.05 * k, m2)
      const fill = isBrowser ? smooth(0.75, 0.9, m3) : state.draw
      const su = part.solid.uniforms
      if (glitching) {
        // A flash of another stage: pencil, value study, colour or render.
        tone = 1
        colorize = glitch.look >= 2 ? 1 : 0
        if (glitch.look === 0) tone = 0
      }
      su.uColor.value = final
      su.uPaper.value = palette.bg
      su.uPencil.value = palette.accent
      su.uGraphite.value = palette.ink
      su.uFill.value = fill
      su.uTone.value = tone
      su.uColorize.value = colorize
      su.uCode.value = part.name === 'base' ? editor : 0
      su.uRender.value = glitching ? (glitch.look === 3 ? 1 : 0) : render
      su.uTime.value = boil
      su.uDpr.value = renderer.dpr
      su.uShine.value = settled > 0.99 ? (now * 0.2) % 1 : 0
      part.solid.depthWrite = fill > 0.98 && tone > 0.9

      const lu = part.line.uniforms
      lu.uColor.value = lineColor
      // The browser is drawn on as it arrives; the card's pencil was drawn on entry.
      lu.uAlpha.value = isBrowser ? smooth(0.55, 0.65, m3) * 0.6 : lineAlpha * (1 - hidden)
      lu.uDraw.value = isBrowser ? smooth(0.55, 0.85, m3) : state.draw
      lu.uWobble.value = wobble
      lu.uOvershoot.value = mix(1, 0.3, clean)
      lu.uLoose.value = isBrowser ? 0 : 1 - clean
      lu.uWidth.value = mix(2.4, 1.3, clean) * dpr
      lu.uRes.value = res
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
