import { Renderer, Program, Mesh, Triangle, Vec3, Vec4 } from 'ogl'
import { gsap } from '../core'

/**
 * The paint field: a fixed, full-screen shader behind every page.
 * Domain-warped noise reads as wet paint; the cursor drags a brush trail through it;
 * `structure` (0→1) quantizes it into a dot grid, which is the "code" half of canvas → code.
 * `assemble` (0→1) makes the paint build the page: a ring of dots closes in on the layout
 * targets (e.g. the work cards) and lands on their outlines, so the grid becomes the UI.
 */

const vertex = /* glsl */ `
attribute vec2 uv;
attribute vec2 position;
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position, 0.0, 1.0); }
`

const TRAIL = 14
const RECTS = 6

const fragment = /* glsl */ `
precision highp float;
uniform float uTime;
uniform vec2 uRes;
uniform vec3 uTrail[${TRAIL}];
uniform float uStructure;
uniform float uVel;
uniform float uIntensity;
uniform vec3 uBg;
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;
uniform vec2 uLum; // contrast guard: [min, max] relative luminance the field may reach
uniform vec4 uRects[${RECTS}]; // layout targets in uv: x0, y0, x1, y1 (empty when x1 <= x0)
uniform float uAssemble;
varying vec2 vUv;

vec2 hash(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(dot(hash(i), f), dot(hash(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
             mix(dot(hash(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)), dot(hash(i + vec2(1.0)), f - vec2(1.0)), u.x), u.y);
}
// Signed distance to a rounded box (centre c, half-size b, corner radius r).
float sdBox(vec2 p, vec2 c, vec2 b, float r) {
  vec2 q = abs(p - c) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = m * p; a *= 0.5; }
  return v;
}

void main() {
  float aspect = uRes.x / uRes.y;
  vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);

  // Assembling the page forces the grid on; otherwise Process drives it.
  float structure = max(uStructure, uAssemble * 0.95);

  // Structure: snap sample points to a grid of cells.
  float cells = mix(260.0, 46.0, structure);
  vec2 q = mix(p, (floor(p * cells) + 0.5) / cells, step(0.01, structure));

  // Layout targets: distance from this cell to the nearest one. Measured from the cell
  // centre, so the outline is drawn in whole dots.
  float dRect = 10.0;
  if (uAssemble > 0.001) {
    for (int i = 0; i < ${RECTS}; i++) {
      vec4 r = uRects[i];
      if (r.z <= r.x) continue;
      vec2 a = (r.xy - 0.5) * vec2(aspect, 1.0);
      vec2 b = (r.zw - 0.5) * vec2(aspect, 1.0);
      dRect = min(dRect, sdBox(q, (a + b) * 0.5, abs(b - a) * 0.5, 0.025));
    }
  }
  // A ring that starts wide and contracts onto the outlines as uAssemble reaches 1.
  // It settles just outside the edge, so it frames the card rather than sitting under it.
  float ringAt = 0.016 + (1.0 - uAssemble) * 0.32;
  float ring = uAssemble > 0.001 ? exp(-pow((dRect - ringAt) * 52.0, 2.0)) * smoothstep(0.0, 0.25, uAssemble) : 0.0;
  // Paint drains from open space and gathers around the targets.
  float near = 1.0 - smoothstep(0.0, 0.22, dRect);

  // Brush trail: each point pushes and inks the paint around it.
  vec2 warp = vec2(0.0);
  float ink = 0.0;
  for (int i = 0; i < ${TRAIL}; i++) {
    vec2 tp = (uTrail[i].xy - 0.5) * vec2(aspect, 1.0);
    float s = uTrail[i].z;
    vec2 d = q - tp;
    float f = s * exp(-dot(d, d) * 26.0);
    ink += f;
    warp += d * f * 0.9;
  }

  float t = uTime * 0.045;
  vec2 w = q * 1.35 + warp;
  float n1 = fbm(w + vec2(t, -t));
  float n2 = fbm(w + n1 * 1.9 + vec2(-t * 0.7, t * 0.45) + uVel * 0.15);
  float n = fbm(w + n2 * 2.3);

  vec3 col = mix(uBg, uC1, smoothstep(-0.15, 0.55, n));
  col = mix(col, uC2, smoothstep(0.25, 0.85, n2 + ink * 0.5) * 0.75);
  col = mix(col, uC3, smoothstep(0.35, 1.1, ink + n * 0.4) * 0.9);

  if (uAssemble > 0.001) {
    col = mix(col, uBg, uAssemble * 0.6 * (1.0 - near));
    col = mix(col, uC3, ring * 0.55);
  }

  // Dots: inside each cell, a disc whose size follows the paint's brightness.
  if (structure > 0.01) {
    vec2 cell = fract(p * cells) - 0.5;
    float lum = dot(col - uBg, vec3(0.299, 0.587, 0.114));
    float r = 0.08 + clamp(lum * 1.6, 0.0, 0.42) + ring * 0.08;
    float m = smoothstep(r, r - 0.06, length(cell));
    col = mix(col, mix(uBg, col * 1.15, m), structure);
  }

  float vig = smoothstep(1.25, 0.15, length(p));
  // The outline holds its strength even where the section dims the paint (Work runs at 0.5).
  // Lime on near-black reads far louder than indigo on paper, so dark gets less.
  float ringGain = mix(0.5, 0.9, step(0.5, dot(uBg, vec3(0.3333))));
  col = mix(uBg, col, max(uIntensity * vig, ring * ringGain));

  float g = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)) + uTime) * 43758.5453);
  col += (g - 0.5) * 0.04;

  // Contrast guard: text sits on top of this field everywhere, and the cursor trail can push
  // any pixel bright (dark theme) or dark (light theme). Keep luminance inside uLum so body
  // copy always holds 4.5:1, by pulling out-of-range pixels back toward the page colour.
  vec3 lin = pow(max(col, 0.0), vec3(2.2));
  vec3 bgLin = pow(uBg, vec3(2.2));
  vec3 Yw = vec3(0.2126, 0.7152, 0.0722);
  float Y = dot(lin, Yw);
  float Yb = dot(bgLin, Yw);
  if (Y > uLum.y && Y > Yb) lin = mix(lin, bgLin, clamp((Y - uLum.y) / (Y - Yb), 0.0, 1.0));
  if (Y < uLum.x && Y < Yb) lin = mix(lin, bgLin, clamp((uLum.x - Y) / (Yb - Y), 0.0, 1.0));
  col = pow(lin, vec3(1.0 / 2.2));

  gl_FragColor = vec4(col, 1.0);
}
`

type Palette = { bg: string; c1: string; c2: string; c3: string; lum: [number, number] }
// `lum` is the contrast guard: the [min, max] relative luminance the field may reach.
// It's open ([0, 1]) because body copy now gets a frosted panel whenever the cursor glow is near
// it (see setupGlowShield in app.ts), so the trail can run at full brightness again.
// To bring the guard back (e.g. if the panels go): dark [0, 0.043] and light [0.56, 1] keep
// --ink-soft text at 4.5:1 on any pixel.
const palettes: Record<'dark' | 'light', Palette> = {
  dark: { bg: '#0a0a0b', c1: '#1c1f2b', c2: '#3b4a1a', c3: '#d4ff3a', lum: [0, 1] },
  light: { bg: '#f1eee6', c1: '#d9d3c4', c2: '#b9b1ff', c3: '#4a3cff', lum: [0, 1] },
}

function hsl(h: number, s: number, l: number) {
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return new Vec3(f(0), f(8), f(4))
}

function hex(h: string) {
  const n = parseInt(h.slice(1), 16)
  return new Vec3(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
}

export type Field = {
  /** Live uniforms other modules tween with GSAP. */
  state: { structure: number; intensity: number; vel: number; assemble: number }
  /** Elements the dots assemble onto (up to RECTS; their live rects are read each frame). */
  setTargets: (els: HTMLElement[]) => void
  /** Pull the paint toward a hue (0–360), e.g. the project in focus; null returns to the palette. */
  tint: (hue: number | null) => void
  setTheme: (theme: 'dark' | 'light') => void
  destroy: () => void
}

let instance: Field | null = null

export function getField() {
  return instance
}

export function createField(host: HTMLElement): Field | null {
  if (instance) return instance
  let renderer: Renderer
  try {
    renderer = new Renderer({
      dpr: Math.min(window.devicePixelRatio, 1.5) * 0.55, // half-res reads as soft paint and saves fill rate
      alpha: false,
      antialias: false,
      powerPreference: 'high-performance',
    })
  } catch {
    return null
  }
  const gl = renderer.gl
  if (!gl) return null
  host.appendChild(gl.canvas)
  document.documentElement.classList.add('has-gl')

  const trail = Array.from({ length: TRAIL }, () => new Vec3(0.5, 0.5, 0))
  const initialTheme = (document.documentElement.dataset.theme as 'light' | 'dark') || 'dark'
  const p = palettes[initialTheme]
  const uniforms = {
    uTime: { value: 0 },
    uRes: { value: [1, 1] },
    uTrail: { value: trail },
    uStructure: { value: 0 },
    uVel: { value: 0 },
    uIntensity: { value: 0.9 },
    uBg: { value: hex(p.bg) },
    uC1: { value: hex(p.c1) },
    uC2: { value: hex(p.c2) },
    uC3: { value: hex(p.c3) },
    uLum: { value: [...p.lum] },
    uRects: { value: Array.from({ length: RECTS }, () => new Vec4(0, 0, 0, 0)) },
    uAssemble: { value: 0 },
  }
  const program = new Program(gl, { vertex, fragment, uniforms })
  const mesh = new Mesh(gl, { geometry: new Triangle(gl), program })

  const state = { structure: 0, intensity: 0.9, vel: 0, assemble: 0 }
  let targets: HTMLElement[] = []

  // Read the targets' on-screen boxes into uv space; skip ones off screen so the
  // nearest visible cards get the slots.
  const syncRects = () => {
    const w = window.innerWidth
    const h = window.innerHeight
    let slot = 0
    for (const el of targets) {
      if (slot >= RECTS) break
      const r = el.getBoundingClientRect()
      if (r.right < -w * 0.25 || r.left > w * 1.25 || r.bottom < -h * 0.25 || r.top > h * 1.25) continue
      uniforms.uRects.value[slot++].set(r.left / w, 1 - r.bottom / h, r.right / w, 1 - r.top / h)
    }
    for (; slot < RECTS; slot++) uniforms.uRects.value[slot].set(0, 0, 0, 0)
  }

  const resize = () => {
    renderer.setSize(window.innerWidth, window.innerHeight)
    uniforms.uRes.value = [window.innerWidth, window.innerHeight]
  }
  resize()
  window.addEventListener('resize', resize)

  // Brush trail: add a point when the cursor travels far enough; strengths decay each frame.
  let head = 0
  let last = { x: -1, y: -1 }
  const onMove = (e: PointerEvent) => {
    const x = e.clientX / window.innerWidth
    const y = 1 - e.clientY / window.innerHeight
    const dx = x - last.x
    const dy = y - last.y
    if (dx * dx + dy * dy < 0.0004) return
    last = { x, y }
    head = (head + 1) % TRAIL
    trail[head].set(x, y, 1)
  }
  window.addEventListener('pointermove', onMove, { passive: true })

  let running = true
  const tick = (time: number) => {
    if (!running) return
    uniforms.uTime.value = time
    for (const t of trail) t.z *= 0.965
    uniforms.uStructure.value = state.structure
    uniforms.uIntensity.value = state.intensity
    uniforms.uVel.value += (state.vel - uniforms.uVel.value) * 0.08
    uniforms.uAssemble.value += (state.assemble - uniforms.uAssemble.value) * 0.12
    if (uniforms.uAssemble.value > 0.001 && targets.length) syncRects()
    renderer.render({ scene: mesh })
  }
  gsap.ticker.add(tick)

  const onVisibility = () => {
    running = !document.hidden
  }
  document.addEventListener('visibilitychange', onVisibility)

  let theme: 'dark' | 'light' = initialTheme
  let hue: number | null = null

  // The palette, with c1/c2 pulled toward the tint hue; c3 (the accent) stays the brand colour.
  const applyColors = (duration: number) => {
    const next = palettes[theme]
    const tinted = (base: string, l: number, sat: number, amount: number) => {
      const from = hex(base)
      if (hue === null) return from
      const to = hsl(hue, sat, l)
      return new Vec3(from.x + (to.x - from.x) * amount, from.y + (to.y - from.y) * amount, from.z + (to.z - from.z) * amount)
    }
    const dark = theme === 'dark'
    const targets = {
      uBg: hex(next.bg),
      uC1: tinted(next.c1, dark ? 0.12 : 0.86, 0.35, 0.6),
      uC2: tinted(next.c2, dark ? 0.24 : 0.74, 0.6, 0.85),
      uC3: hex(next.c3),
    }
    for (const [key, target] of Object.entries(targets) as [keyof typeof targets, Vec3][]) {
      gsap.to(uniforms[key].value, { x: target.x, y: target.y, z: target.z, duration, ease: 'snap', overwrite: true })
    }
    gsap.to(uniforms.uLum.value, { 0: next.lum[0], 1: next.lum[1], duration, ease: 'snap' })
  }

  const setTheme = (t: 'dark' | 'light') => {
    theme = t
    applyColors(0.8)
  }

  const tint = (h: number | null) => {
    if (h === hue) return
    hue = h
    applyColors(1.1)
  }

  instance = {
    state,
    setTargets(els) {
      targets = els
      if (!els.length) state.assemble = 0
    },
    tint,
    setTheme,
    destroy() {
      gsap.ticker.remove(tick)
      window.removeEventListener('resize', resize)
      window.removeEventListener('pointermove', onMove)
      document.removeEventListener('visibilitychange', onVisibility)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
      gl.canvas.remove()
      document.documentElement.classList.remove('has-gl')
      instance = null
    },
  }
  return instance
}
