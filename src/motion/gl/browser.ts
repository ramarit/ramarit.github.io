import { Renderer, Camera, Transform, Program, Mesh, Geometry, Plane, Texture, Vec3, GLTFLoader } from 'ogl'

/**
 * The Process browser: one drawing of a browser window, worked up until it's the real thing.
 *
 * A model built in Blender (scripts/blender/process_browser.py: the window, its controls and the
 * page's layout blocked out on it) stands dead centre and face-on, like a miniature on a set.
 * Scrolling (`phase` 0 → 3) takes it through the stages an illustrator would, each a drawing of
 * the final render (its light and shade decide where the pencil goes):
 *
 *   Sketch      loose blue pencil, doubled strokes, hatching; it boils on twos, like stop-motion
 *   Structure   it turns three-quarter, a dollhouse cut-away: the lines tighten into graphite,
 *               the shading becomes a four-value study, the layers lift off one by one
 *   Code        flat colour, part by part; the window's face is an editor typing the page
 *   Ship        each block pops out of its line of code, then the window becomes the real thing:
 *               browser chrome around a screenshot of the site, converging out of noise
 *
 * The set behind it (its colour per chapter, the collage, the whip pans) is HTML; the page tells
 * the drawing which paper it's on (`paper`) and reads back where the layers are (`anchors`) to
 * pin their labels.
 */

export type BrowserStage = {
  /** 0 → 3 through the four steps. */
  phase: number
  /** 0 → 1: how much of the first sketch has been drawn (on arrival). */
  draw: number
  /** The site's theme: the drawing takes its palette (page, ink, accent) from it. */
  theme: 'dark' | 'light'
  /** Pointer in -1…1. */
  pointer: { x: number; y: number }
  /** Where each labelled layer is, in CSS px from the stage's top left. */
  anchors: Record<string, { x: number; y: number }>
  /** The window's page on the last step (below its chrome): its corners (top left, top right,
   *  bottom right, bottom left) in CSS px from the stage's top left, and how far it's live, 0…1. */
  screen: { corners: { x: number; y: number }[]; on: number }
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
uniform sampler2D uCodeMap; // the editor, typed out (the window's face only)
uniform sampler2D uSiteMap; // real browser chrome (the window's face only; its page is uPageMap)
uniform sampler2D uPageMap; // this section, drawn as a page: heading, the giant word, the copy
uniform float uSite;        // 1 on the window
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

  // The face of the window is a screen: once real, it shows the site, lit from inside.
  vec2 uv = vLocal.xy / max(uHalf, vec2(0.01)) * 0.5 + 0.5;
  float face = step(0.5, vObjNormal.z);
  // Below the chrome, the page: this very section.
  vec3 screen = texture2D(uSiteMap, uv).rgb;
  float bar = 1.0 - ${(150 / 1100).toFixed(4)};
  if (uv.y < bar) screen = texture2D(uPageMap, vec2(uv.x, uv.y / bar)).rgb;
  screen = screen * 0.97 + spec * 0.12;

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
  paint = mix(paint, texture2D(uCodeMap, uv).rgb, uCode * face);
  real = mix(real, screen, uSite * face);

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

// Construction lines: the guides roughed in first, in the window's space (it's 3.2 × 2.2,
// centred; the toolbar is the top 0.3). They straighten into the grid of the Structure step.
const GUIDES: Seg[] = [
  [[-1.6, -1.5, 0.05], [-1.6, 1.5, 0.05]],
  [[1.6, -1.5, 0.05], [1.6, 1.5, 0.05]],
  [[-2.0, 1.1, 0.05], [2.0, 1.1, 0.05]],
  [[-2.0, -1.1, 0.05], [2.0, -1.1, 0.05]],
  [[-1.9, 0.8, 0.05], [1.9, 0.8, 0.05]],
  [[-1.9, -0.31, 0.05], [1.9, -0.31, 0.05]],
  [[0.27, -1.4, 0.05], [0.27, 1.4, 0.05]],
  [[-1.6, -1.1, 0.05], [1.6, 1.1, 0.05]],
]

// The page's code. Each line is [text, kind] runs. Lines 4–8 are the blocks: in Ship, each
// pops out of its line.
type Run = [string, 'kw' | 'tag' | 'attr' | 'str' | 'expr' | 'dim' | 'ink']
const CODE: Run[][] = [
  [['---', 'dim']],
  [['import', 'kw'], [' Layout ', 'ink'], ['from', 'kw'], [" '../layouts/Base'", 'str']],
  [['---', 'dim']],
  [['<Layout', 'tag'], [' title', 'attr'], ['=', 'ink'], ['"Ryan Amarit"', 'str'], ['>', 'tag']],
  [['  <Nav', 'tag'], [' links', 'attr'], ['=', 'ink'], ['{nav}', 'expr'], [' />', 'tag']],
  [['  <h1>', 'tag'], ['Ryan Amarit', 'ink'], ['</h1>', 'tag']],
  [['  <p>', 'tag'], ['{lede}', 'expr'], ['</p>', 'tag']],
  [['  <Reel', 'tag'], [' src', 'attr'], ['=', 'ink'], ['{reel}', 'expr'], [' />', 'tag']],
  [['  <Work', 'tag'], [' items', 'attr'], ['=', 'ink'], ['{work}', 'expr'], [' />', 'tag']],
  [['</Layout>', 'tag']],
]
const CODE_CHARS = CODE.reduce((n, line) => n + line.reduce((m, [t]) => m + t.length, 0) + 1, 0)
// Which code line each block comes out of.
const PART_LINE: Record<string, number> = {
  nav: 4,
  headline: 5,
  subline: 6,
  image: 7,
  card1: 8,
  card2: 8,
  card3: 8,
}

const hex = (h: string) => {
  const n = parseInt(h.slice(1), 16)
  return new Vec3(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
}
const lerp3 = (a: Vec3, b: Vec3, t: number) => new Vec3(mix(a.x, b.x, t), mix(a.y, b.y, t), mix(a.z, b.z, t))
const rgb = (v: Vec3, a = 1) => `rgb(${Math.round(v.x * 255)} ${Math.round(v.y * 255)} ${Math.round(v.z * 255)} / ${a})`

// The site's palettes (global.css): the drawing is made of the page it sits on. Pencil is a cool
// tint of the ink; the accent (lime in dark, indigo in light) marks the parts that matter.
type Palette = {
  paper: Vec3
  raised: Vec3
  ink: Vec3
  soft: Vec3
  pencil: Vec3
  accent: Vec3
  parts: Record<string, Vec3>
}
const palette = (p: { paper: string; raised: string; line: string; ink: string; soft: string; pencil: string; accent: string }): Palette => {
  const ink = hex(p.ink)
  const soft = hex(p.soft)
  const accent = hex(p.accent)
  const raised = hex(p.raised)
  const line = hex(p.line)
  return {
    paper: hex(p.paper),
    raised,
    ink,
    soft,
    pencil: hex(p.pencil),
    accent,
    parts: {
      window: raised,
      address: line,
      dot1: line,
      dot2: line,
      dot3: accent,
      nav: line,
      headline: ink,
      subline: soft,
      image: accent,
      card1: line,
      card2: line,
      card3: line,
    },
  }
}
const PALETTES: Record<BrowserStage['theme'], Palette> = {
  dark: palette({ paper: '#0a0a0b', raised: '#17171a', line: '#2c2c31', ink: '#f2efe8', soft: '#a9a59c', pencil: '#9fb0ff', accent: '#d4ff3a' }),
  light: palette({ paper: '#f1eee6', raised: '#faf8f3', line: '#dcd7cb', ink: '#111110', soft: '#55524c', pencil: '#3b4f9a', accent: '#4a3cff' }),
}
let P = PALETTES.dark

// Parts in the order they move (layers lift, are painted, sink and pop out in this order).
const ORDER = ['nav', 'headline', 'subline', 'image', 'card1', 'card2', 'card3', 'address', 'dot1', 'dot2', 'dot3']
// How far each part lifts off the window in Structure (glTF +z is towards the camera).
const LIFT: Record<string, number> = {
  address: 0.35,
  dot1: 0.3,
  dot2: 0.3,
  dot3: 0.3,
  nav: 0.55,
  headline: 0.85,
  subline: 0.95,
  image: 1.15,
  card1: 1.35,
  card2: 1.4,
  card3: 1.45,
}
// The layers that get a label in the cut-away.
export const LABELLED = ['nav', 'headline', 'image', 'card3']
const GLOSSY = new Set(['window', 'address', 'dot1', 'dot2', 'dot3', 'card1', 'card2', 'card3'])

// What has to fit inside the stage spot, in world units (the window turned three-quarter).
const STAGE = { w: 3.5, h: 2.6 }

export async function createBrowserStage(
  canvas: HTMLCanvasElement,
  urls: { model: string; matcap: string },
  spots: { stage: HTMLElement },
  page: { eyebrow: string; heading: string; word: string; body: string },
): Promise<BrowserStage | null> {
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

  const camera = new Camera(gl, { fov: 22, near: 0.1, far: 80 })
  const DIST = 16
  camera.position.set(0, 0, DIST)
  camera.lookAt([0, 0, 0])

  const scene = new Transform()
  // rig: where it is and how big (follows the spot); pose: how it's turned.
  const rig = new Transform()
  rig.setParent(scene)
  const pose = new Transform()
  pose.setParent(rig)
  const model = new Transform()
  model.setParent(pose)

  const load = (src: string) => {
    const img = new Image()
    img.src = src
    return img.decode().then(() => img)
  }
  let gltf: Awaited<ReturnType<typeof GLTFLoader.load>>
  const matcap = new Texture(gl, { generateMipmaps: false })
  try {
    let mc: HTMLImageElement
    ;[gltf, mc] = await Promise.all([GLTFLoader.load(gl, urls.model), load(urls.matcap)])
    matcap.image = mc
  } catch {
    return null
  }

  const mono = getComputedStyle(document.documentElement).getPropertyValue('--mono').trim() || 'monospace'
  const sans = getComputedStyle(document.documentElement).getPropertyValue('--body').trim() || 'system-ui, sans-serif'

  // ── The window's face, real: browser chrome around the page (drawn below, and live) ──
  // (3.2 × 2.2 world units at 500 px per unit; the toolbar is the top 0.3.)
  const siteCanvas = document.createElement('canvas')
  siteCanvas.width = 1600
  siteCanvas.height = 1100
  {
    const ctx = siteCanvas.getContext('2d')!
    const W = siteCanvas.width
    const BAR = 150
    const bar = ctx.createLinearGradient(0, 0, 0, BAR)
    bar.addColorStop(0, '#f6f5f3')
    bar.addColorStop(1, '#e9e7e3')
    ctx.fillStyle = bar
    ctx.fillRect(0, 0, W, BAR)
    ctx.fillStyle = 'rgb(0 0 0 / 0.12)'
    ctx.fillRect(0, BAR - 2, W, 2)
    // Window controls.
    ;['#ee6a5f', '#f5be4f', '#62c554'].forEach((c, i) => {
      ctx.fillStyle = c
      ctx.beginPath()
      ctx.arc(90 + i * 46, 46, 15, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = 'rgb(0 0 0 / 0.14)'
      ctx.lineWidth = 1.5
      ctx.stroke()
    })
    // The tab: lifted, lighter, with the page's title.
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.roundRect(250, 16, 470, 58, 14)
    ctx.fill()
    ctx.fillStyle = '#16161a'
    ctx.beginPath()
    ctx.roundRect(276, 33, 24, 24, 6)
    ctx.fill()
    ctx.font = `500 23px ${sans}`
    ctx.fillStyle = '#2b2b30'
    ctx.fillText('Ryan Amarit — Design Engineer', 316, 54, 380)
    // Toolbar: back / forward / reload, then the address bar.
    ctx.strokeStyle = '#6d6c72'
    ctx.lineWidth = 3.5
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    const chev = (x: number, d: number) => {
      ctx.beginPath()
      ctx.moveTo(x + 7 * d, 99)
      ctx.lineTo(x - 5 * d, 111)
      ctx.lineTo(x + 7 * d, 123)
      ctx.stroke()
    }
    chev(76, 1)
    chev(124, -1)
    ctx.beginPath()
    ctx.arc(184, 111, 13, -0.3, Math.PI * 1.55)
    ctx.stroke()
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.roundRect(236, 89, 1200, 46, 23)
    ctx.fill()
    ctx.strokeStyle = 'rgb(0 0 0 / 0.08)'
    ctx.lineWidth = 2
    ctx.stroke()
    // Padlock.
    ctx.strokeStyle = '#5f5e64'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(268, 106, 7, Math.PI, 0)
    ctx.stroke()
    ctx.fillStyle = '#5f5e64'
    ctx.fillRect(259, 106, 18, 14)
    ctx.font = `400 24px ${sans}`
    ctx.fillStyle = '#26262b'
    ctx.fillText('ryanamarit.com', 296, 120)
  }
  const siteTex = new Texture(gl, { image: siteCanvas, generateMipmaps: true, flipY: true })

  // ── The page in the window: this section, as the page lays it out, in the current theme ──
  const display = getComputedStyle(document.documentElement).getPropertyValue('--display').trim() || sans
  const pageCanvas = document.createElement('canvas')
  pageCanvas.width = 1600
  pageCanvas.height = 950
  const pageTex = new Texture(gl, { image: pageCanvas, generateMipmaps: true, flipY: true })
  let pageKey = ''
  const drawPage = () => {
    const key = `${P === PALETTES.dark}|${size[0]}x${size[1]}`
    if (key === pageKey) return
    pageKey = key
    const ctx = pageCanvas.getContext('2d')!
    const W = pageCanvas.width
    const H = pageCanvas.height
    const k = W / Math.max(1, size[0]) // page px per CSS px, so it's laid out like the real one
    ctx.fillStyle = rgb(P.paper)
    ctx.fillRect(0, 0, W, H)
    // The giant word, faint, in the middle.
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `800 ${Math.min(W * 0.24, H * 0.42 * (W / H) * (size[1] / Math.max(1, size[0])) * 1.6)}px ${display}`
    ctx.fillStyle = rgb(P.ink, 0.07)
    ctx.fillText(page.word, W / 2, H * 0.52)
    // Header: the eyebrow and the heading, top left.
    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'
    const left = 52 * k
    ctx.fillStyle = rgb(P.accent)
    ctx.fillRect(left, 88 * k, 9 * k, 9 * k)
    ctx.font = `500 ${13 * k}px ${mono}`
    ctx.fillStyle = rgb(P.soft)
    ctx.fillText(page.eyebrow.toUpperCase().split('').join(String.fromCharCode(8202)), left + 18 * k, 98 * k)
    ctx.font = `700 ${34 * k}px ${display}`
    ctx.fillStyle = rgb(P.ink)
    ctx.fillText(page.heading, left, 145 * k)
    // The copy, bottom left, and the progress, bottom right.
    ctx.font = `400 ${14 * k}px ${mono}`
    ctx.fillStyle = rgb(P.accent)
    ctx.fillText('04 / 04', left, H - 88 * k)
    ctx.font = `400 ${15 * k}px ${sans}`
    ctx.fillStyle = rgb(P.soft)
    const words = page.body.split(' ')
    let line = ''
    let y = H - 58 * k
    for (const w of words) {
      const next = line ? `${line} ${w}` : w
      if (ctx.measureText(next).width > 380 * k && line) {
        ctx.fillText(line, left, y)
        line = w
        y += 24 * k
      } else line = next
    }
    ctx.fillText(line, left, y)
    ctx.fillStyle = rgb(P.accent)
    ctx.fillRect(W - 220 * k, H - 44 * k, 160 * k, 2 * k)
    pageTex.image = pageCanvas
    pageTex.needsUpdate = true
  }


  // ── The editor: a canvas texture, redrawn only when what it shows changes ──
  const codeCanvas = document.createElement('canvas')
  codeCanvas.width = 1280
  codeCanvas.height = 880
  const codeTex = new Texture(gl, { image: codeCanvas, generateMipmaps: false, flipY: true })
  let codeKey = ''
  const drawCode = (typed: number, caretOn: boolean, hot: number) => {
    const key = `${Math.floor(typed)}|${caretOn}|${hot}|${P === PALETTES.dark}`
    if (key === codeKey) return
    codeKey = key
    const ctx = codeCanvas.getContext('2d')!
    const W = codeCanvas.width
    const H = codeCanvas.height
    ctx.fillStyle = rgb(P.raised)
    ctx.fillRect(0, 0, W, H)
    // Title bar: three dots and the file name.
    ctx.fillStyle = rgb(lerp3(P.raised, P.ink, 0.06))
    ctx.fillRect(0, 0, W, 110)
    ;[P.parts.dot1, P.parts.dot2, P.accent].forEach((c, i) => {
      ctx.fillStyle = rgb(c)
      ctx.beginPath()
      ctx.arc(70 + i * 40, 55, 13, 0, Math.PI * 2)
      ctx.fill()
    })
    ctx.font = `500 30px ${mono}`
    ctx.fillStyle = rgb(P.soft)
    ctx.fillText('index.astro', 220, 66)

    const colors: Record<Run[1], string> = {
      kw: rgb(P.accent),
      tag: rgb(P.ink),
      attr: rgb(P.soft),
      str: rgb(lerp3(P.accent, P.ink, 0.4)),
      expr: rgb(lerp3(P.pencil, P.ink, 0.3)),
      dim: rgb(P.soft, 0.6),
      ink: rgb(P.ink),
    }
    ctx.font = `500 34px ${mono}`
    const lh = 70
    const top = 185
    let left = typed
    let caret = [100, top]
    CODE.forEach((line, row) => {
      const y = top + row * lh
      if (row === hot) {
        ctx.fillStyle = rgb(P.accent, 0.12)
        ctx.fillRect(0, y - 48, W, lh - 6)
      }
      ctx.fillStyle = rgb(P.soft, 0.5)
      ctx.fillText(String(row + 1).padStart(2, ' '), 26, y)
      let x = 100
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
      if (left > 0) caret = [100, y + lh]
    })
    if (caretOn) {
      ctx.fillStyle = rgb(P.accent)
      ctx.fillRect(caret[0] + 3, caret[1] - 34, 16, 44)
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
  const shadow = new Mesh(gl, { geometry: new Plane(gl, { width: 3.8, height: 1.2 }), program: shadowProgram })
  shadow.rotation.x = -Math.PI / 2
  shadow.position.set(0, -1.32, 0)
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
  guides.setParent(model)

  // The window's page (below its 0.3 of toolbar), for the live site on the last step.
  let windowNode: Transform | null = null
  const screenCorners: Vec3[] = []

  // ── Parts ──
  type Part = { name: string; node: Transform; home: Vec3; solid: Program; line: Program; order: number }
  const parts: Part[] = []
  const nodes = (gltf.nodes as (Transform & { name?: string })[]).filter((n) => n && n.name)
  nodes.forEach((node, i) => {
    const name = node.name as string
    node.setParent(model)
    const meshes = node.children.filter((c): c is Mesh => c instanceof Mesh)
    if (!meshes.length) return

    const geometry = meshes[0].geometry
    if (!geometry.bounds) geometry.computeBoundingBox()
    const b = geometry.bounds
    if (name === 'window') {
      windowNode = node
      const z = b.max.z + 0.002
      const top = b.max.y - 0.3
      screenCorners.push(
        new Vec3(b.min.x, top, z),
        new Vec3(b.max.x, top, z),
        new Vec3(b.max.x, b.min.y, z),
        new Vec3(b.min.x, b.min.y, z),
      )
    }
    const solid = new Program(gl, {
      vertex: solidVertex,
      fragment: solidFragment,
      transparent: true,
      cullFace: false,
      uniforms: {
        uMatcap: { value: matcap },
        uCodeMap: { value: codeTex },
        uSiteMap: { value: siteTex },
        uPageMap: { value: pageTex },
        uSite: { value: name === 'window' ? 1 : 0 },
        uColor: { value: P.parts[name] ?? P.raised },
        uPaper: { value: new Vec3() },
        uPencil: { value: P.pencil },
        uGraphite: { value: P.ink },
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

  const state: BrowserStage = {
    phase: 0,
    draw: 0,
    theme: 'dark',
    pointer: { x: 0, y: 0 },
    anchors: {},
    screen: { corners: [], on: 0 },
    setActive: (on) => (active = on),
    destroy,
  }

  // The spot, in world units on the window's plane (z = 0). Read on resize: it's pinned with the
  // canvas, so its box relative to it doesn't change while scrolling.
  let spot = { x: 0, y: 0, scale: 1 }
  let size = [1, 1]
  const resize = () => {
    const frame = canvas.parentElement!.getBoundingClientRect()
    const w = Math.max(1, frame.width)
    const h = Math.max(1, frame.height)
    renderer.setSize(w, h)
    camera.perspective({ aspect: w / h })
    camera.updateMatrixWorld()
    size = [w, h]
    const r = spots.stage.getBoundingClientRect()
    const unit = (2 * Math.tan(((camera.fov / 2) * Math.PI) / 180) * DIST) / frame.height // world units per px
    spot = {
      x: (r.left + r.width / 2 - frame.left - frame.width / 2) * unit,
      y: -(r.top + r.height / 2 - frame.top - frame.height / 2) * unit,
      scale: Math.max(0.05, Math.min((r.width * unit) / STAGE.w, (r.height * unit) / STAGE.h)),
    }
  }
  const ro = new ResizeObserver(resize)
  ro.observe(canvas.parentElement!)
  resize()

  let active = false
  let raf = 0
  const tilt = { x: 0, y: 0 }
  let codeStart: number | null = null
  const start = performance.now()
  const paper = new Vec3()
  const pencil = new Vec3()
  const ink = new Vec3()
  const at = new Vec3()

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
    // Once real and settled, the window's page is handed to the live site.
    const on = smooth(0.9, 1, m3)
    // On twos until the render lands: the clock (and so every pose and the boil) steps at 12 fps.
    const hand = render < 0.5
    const time = hand ? Math.floor(now * 12) / 12 : now
    const boil = hand ? Math.floor(now * 8) / 8 : 0

    // ── Move 1: the lines tighten · the shading becomes a value study, part by part · it turns
    //    three-quarter and the layers lift, one by one ──
    const clean = smooth(0.1, 0.6, m1)
    const structureHold = smooth(0.8, 1, m1) * (1 - smooth(0, 0.3, m2))
    // ── Move 2: paint, part by part · the layers sink home · it turns face-on · the editor ──
    const editor = smooth(0.55, 0.75, m2) * (1 - smooth(0.6, 0.75, m3))
    // ── Move 3: finish typing · pop out of the code · the real thing converges ──
    const settled = smooth(0.9, 1, m3)

    // Typing: scrubbed in as the editor appears, then typed live while you hold on Code.
    if (m2 >= 0.92 && codeStart === null) codeStart = now
    if (m2 < 0.85) codeStart = null
    const live = codeStart === null ? 0 : (now - codeStart) * 26
    const typed = Math.max(smooth(0.75, 1, m2) * 12 + live, smooth(0, 0.15, m3) * CODE_CHARS)
    const popping = ORDER.slice(0, 7).findIndex((_, i) => {
      const w = smooth(0.15 + 0.06 * i, 0.3 + 0.06 * i, m3)
      return w > 0 && w < 1
    })
    const hot = popping >= 0 ? PART_LINE[ORDER[popping]] : -1
    drawCode(Math.min(typed, CODE_CHARS), Math.floor(now * 2) % 2 === 0 || typed < CODE_CHARS, hot)

    // ── Rig: in the spot; a small push in as it becomes real ──
    const push = 1 + 0.04 * Math.sin(Math.PI * smooth(0.82, 1, m3))
    const scale = spot.scale * push
    rig.position.set(spot.x, spot.y, 0)
    rig.scale.set(scale, scale, scale)

    // ── Pose: face-on (symmetry), except the cut-away, which turns three-quarter ──
    tilt.x += (state.pointer.y * 0.06 - tilt.x) * 0.06
    tilt.y += (state.pointer.x * 0.08 - tilt.y) * 0.06
    const turn = smooth(0.55, 1, m1) * (1 - smooth(0.3, 0.8, m2))
    const yaw = -0.62 * turn + Math.sin(time * 0.5) * 0.05 * structureHold
    const pitch = 0.26 * turn
    pose.rotation.set(pitch + tilt.x, yaw + tilt.y, 0)
    pose.position.y = Math.sin(time * 0.9) * 0.03 * (1 - settled)

    shadowProgram.uniforms.uAlpha.value = mix(0.35, 0.8, smooth(0.7, 1, m3))
    const res = [(size[0] / 2) * renderer.dpr, (size[1] / 2) * renderer.dpr]
    const dpr = Math.min(window.devicePixelRatio, 2)
    P = PALETTES[state.theme]
    paper.copy(P.paper)
    pencil.copy(P.pencil)
    ink.copy(P.ink)

    // ── Ink: blue pencil → graphite clean-up → ink in the paint stage → gone in the render ──
    const lineColor = lerp3(lerp3(pencil, ink, clean), ink, smooth(0.6, 0.9, m2))
    const lineAlpha = mix(mix(0.9, 0.6, smooth(0.6, 0.9, m2)), 0, smooth(0.5, 0.85, m3))
    const wobble = mix(1, 0.35, clean)

    // Construction lines: in the sketch they're redrawn in a loop (rough in, hold, fade); in the
    // cut-away they straighten into the grid; they're gone once painting starts.
    const loop = (now % 3.2) / 3.2
    const gu = guideProgram.uniforms
    gu.uColor.value = lerp3(pencil, lerp3(ink, paper, 0.45), clean)
    gu.uAlpha.value = mix(0.4 * (1 - smooth(0.8, 1, loop)), 0.3, clean) * (1 - smooth(0, 0.25, m2)) * state.draw
    gu.uDraw.value = mix(smooth(0, 0.4, loop), 1, clean)
    gu.uWobble.value = wobble
    gu.uOvershoot.value = 1 - clean
    gu.uLoose.value = 0
    gu.uWidth.value = mix(1.1, 0.8, clean) * dpr
    gu.uRes.value = res
    gu.uTime.value = boil

    for (const part of parts) {
      const i = part.order
      let z = 0
      let px = 0
      let py = 0
      let hidden = 0 // 0 → 1 while the part is sunk into the editor: its ink goes too
      if (i >= 0) {
        // Lift one by one, float in the cut-away, sink home one by one, sink into the editor,
        // then pop back out of the code, each with a little overshoot.
        const up = backOut(smooth(0.6 + 0.03 * i, 0.82 + 0.015 * i, m1))
        const home = backOut(smooth(0.25 + 0.03 * i, 0.5 + 0.03 * i, m2))
        const bob = Math.sin(time * 1.4 + i * 0.8) * 0.04 * structureHold
        const isBlock = i < 7
        const sink = isBlock ? smooth(0.5, 0.65, m2) - backOut(smooth(0.15 + 0.06 * i, 0.3 + 0.06 * i, m3)) : 0
        z = LIFT[part.name] * (up - home) + bob - 0.07 * sink
        hidden = clamp01(sink)
        px = state.pointer.x * 0.02 * (i + 1) * settled
        py = -state.pointer.y * 0.015 * (i + 1) * settled
      }
      part.node.position.set(part.home.x + px, part.home.y + py, part.home.z + z)

      // Each stage reaches the parts one at a time, the window first.
      const k = Math.max(0, i + 1)
      const tone = smooth(0.15 + 0.04 * k, 0.4 + 0.04 * k, m1)
      const colorize = smooth(0.02 + 0.03 * k, 0.25 + 0.03 * k, m2)
      // Once real, the blocks and controls give way to the real page and chrome on the face.
      const gone = part.name === 'window' ? 0 : smooth(0.62, 0.85, m3)
      const fill = state.draw * (1 - gone)
      const su = part.solid.uniforms
      su.uPaper.value = paper
      su.uPencil.value = pencil
      su.uGraphite.value = ink
      su.uColor.value = P.parts[part.name] ?? P.raised
      su.uFill.value = fill
      su.uTone.value = tone
      su.uColorize.value = colorize
      su.uCode.value = part.name === 'window' ? editor : 0
      su.uRender.value = render
      su.uTime.value = boil
      su.uDpr.value = renderer.dpr
      su.uShine.value = settled > 0.99 ? (now * 0.2) % 1 : 0
      part.solid.depthWrite = fill > 0.98 && tone > 0.9

      const lu = part.line.uniforms
      lu.uColor.value = lineColor
      lu.uAlpha.value = lineAlpha * (1 - hidden) * (1 - gone)
      lu.uDraw.value = state.draw
      lu.uWobble.value = wobble
      lu.uOvershoot.value = mix(1, 0.3, clean)
      lu.uLoose.value = 1 - clean
      lu.uWidth.value = mix(2.4, 1.3, clean) * dpr
      lu.uRes.value = res
      lu.uTime.value = boil
    }

    // Where the labelled layers are, for the page to pin their labels to.
    model.updateMatrixWorld()
    for (const part of parts) {
      if (!LABELLED.includes(part.name)) continue
      at.set(0, 0, 0).applyMatrix4(part.node.worldMatrix)
      camera.project(at)
      state.anchors[part.name] = { x: (at.x * 0.5 + 0.5) * size[0], y: (0.5 - at.y * 0.5) * size[1] }
    }

    // The window's page, for the page to lay the live site over.
    const sn = windowNode
    if (sn && on > 0) {
      state.screen.corners = screenCorners.map((c) => {
        at.copy(c).applyMatrix4(sn.worldMatrix)
        camera.project(at)
        return { x: (at.x * 0.5 + 0.5) * size[0], y: (0.5 - at.y * 0.5) * size[1] }
      })
    }
    state.screen.on = on

    drawPage()
    renderer.render({ scene, camera })
  }
  raf = requestAnimationFrame(frame)

  function destroy() {
    cancelAnimationFrame(raf)
    ro.disconnect()
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }

  return state
}
