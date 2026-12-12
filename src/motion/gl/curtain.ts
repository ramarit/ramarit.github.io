import { Renderer, Program, Mesh, Triangle } from 'ogl'

/**
 * A pair of velvet stage curtains and their valance, drawn by one fragment shader over the whole
 * screen: no image, so it is sharp at any size and the folds really gather as it opens.
 *
 * The cloth is a row of folds across each curtain's width. Opening slides a curtain towards its
 * own side, so the same cloth fits in less room: the folds crowd and deepen, as cloth does.
 * Velvet is dark where it faces you and bright where it turns away (the pile catches the light
 * edge-on), so the shading is mostly that sheen on the folds' flanks, under a stage light from
 * above. A gold braid and fringe at the hem; the valance is a row of swags along the top.
 *
 * The same canvas carries the scene's air: the cursor leaves a soft trail of pastel haze, the
 * site's smoky cursor in the set's own colours.
 */
export type Curtain = {
  /** 0 closed … 1 open (a sliver of each left at the sides). */
  open: number
  /** 0 valance up out of sight … 1 down. */
  drop: number
  /** How much the cursor's haze shows, 0…1. */
  haze: number
  setActive: (on: boolean) => void
  destroy: () => void
}

const vertex = /* glsl */ `
attribute vec2 position;
attribute vec2 uv;
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position, 0.0, 1.0);
}
`

const fragment = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform vec2 uRes;
uniform float uOpen;
uniform float uDrop;
uniform float uSway;
uniform float uTime;
uniform float uHaze;
uniform vec3 uTrail[16]; // x, y (0…1, y down), strength

const float TAU = 6.2831853;
const vec3 L = normalize(vec3(-0.35, 0.55, 0.75)); // the stage light: above, a little left
const vec3 RED = vec3(0.30, 0.018, 0.04);
const vec3 SHEEN = vec3(0.95, 0.32, 0.36);
const vec3 GOLD = vec3(0.58, 0.40, 0.17); // antique, not new

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}

// The cloth's height across a curtain, at m (0 its outer edge … 1 its leading edge), y down.
// Uneven, like real folds: two waves beat against the main one, and they drift with height.
float cloth(float m, float y, float seed) {
  float ph = m * 8.0 * TAU;
  ph += 1.1 * sin(m * 11.0 + seed) + 0.6 * sin(m * 27.0 + seed * 3.1 + y * 1.6);
  ph += 0.25 * sin(uTime * 0.6 + m * 5.0 + seed) * (0.3 + y); // the air in the room
  return sin(ph);
}

// Velvet: pile that goes bright edge-on. n faces the viewer along +z.
vec3 velvet(vec3 n, float ao, float light) {
  float d = max(dot(n, L), 0.0);
  float edge = pow(1.0 - clamp(n.z, 0.0, 1.0), 1.6);
  vec3 c = RED * (0.35 + 0.9 * d) * ao + SHEEN * edge * (0.25 + 0.75 * d) * 0.85;
  return c * light;
}

vec3 gold(vec3 n, float light) {
  float d = max(dot(n, L), 0.0);
  float spec = pow(max(dot(reflect(-L, n), vec3(0, 0, 1)), 0.0), 18.0);
  return (GOLD * (0.3 + 0.75 * d) + vec3(1.0, 0.85, 0.6) * spec * 0.45) * min(light, 1.0);
}

// One curtain. x is the distance in from its outer side, across the screen (0…1 of the width).
vec4 curtain(float x, float y, float seed, float light) {
  float aspect = uRes.x / uRes.y;
  // Its width: half the stage closed (overlapping a little), a sliver open. The hem trails the
  // track when it moves, and flares a little open.
  float w = mix(0.515, 0.085, uOpen);
  w += y * y * (uSway * 0.05 + uOpen * 0.03);
  if (x > w) {
    // Its shadow on whatever is behind.
    float s = exp(-(x - w) * 22.0) * 0.5 * (1.0 - uOpen * 0.4);
    return vec4(0.0, 0.0, 0.0, s);
  }
  float m = x / w;
  float e = 0.0015;
  float h = cloth(m, y, seed);
  float dh = (cloth(m + e, y, seed) - cloth(m - e, y, seed)) / (2.0 * e);
  // The same folds in less width are steeper; pinched flat into the heading at the top.
  float heading = smoothstep(0.0, 0.07, y);
  float slope = dh * 0.012 / w * heading * (1.0 + 0.6 * uOpen);
  // Pile: a fine vertical grain, crushed in places.
  float px = x * uRes.x, py = y * uRes.y;
  float grain = noise(vec2(px * 0.9, py * 0.06)) - 0.5;
  float crush = noise(vec2(m * 30.0 + seed, y * 6.0)) - 0.5;
  vec3 n = normalize(vec3(-slope + grain * 0.08, crush * 0.12, 1.0));
  float ao = 0.45 + 0.55 * (h * 0.5 + 0.5);
  // The leading edge turns back on itself: a rolled hem, darker.
  float roll = smoothstep(0.0, 0.006 * aspect, w - x);
  ao *= 0.55 + 0.45 * roll;
  vec3 c = velvet(n, ao, light);
  // The hem: a gold braid, and a fringe that hangs below it.
  float braid = smoothstep(0.952, 0.955, y) - smoothstep(0.972, 0.975, y);
  vec3 nb = normalize(vec3(-slope, sin(py * 0.9) * 0.4, 1.0));
  c = mix(c, gold(nb, light) * ao, braid);
  if (y > 0.975) {
    float strand = step(0.55, fract(px / 4.0 + noise(vec2(px * 0.2, 1.0)) * 0.5));
    float len = 0.975 + 0.025 * (0.75 + 0.25 * noise(vec2(px * 0.3, 2.0)));
    float a = strand * step(y, len);
    return vec4(gold(nb, light) * (0.45 + 0.3 * ao) * a, a);
  }
  return vec4(c, 1.0);
}

// The valance: swags across the top, each sagging between its points.
vec4 valance(vec2 uv, float light) {
  float k = 5.0;
  float u = fract(uv.x * k);
  float sag = sin(u * 3.14159);
  float top = -0.16 + 0.16 * uDrop;
  float bottom = top + 0.12 + 0.045 * sag;
  float y = uv.y;
  if (y > bottom + 0.022) return vec4(0.0);
  float py = y * uRes.y, px = uv.x * uRes.x;
  if (y > bottom) {
    // Its fringe.
    float strand = step(0.55, fract(px / 4.0 + noise(vec2(px * 0.2, 3.0)) * 0.5));
    float a = strand * step(y, bottom + 0.018 + 0.004 * noise(vec2(px * 0.3, 4.0)));
    vec3 n = vec3(0.0, 0.0, 1.0);
    return vec4(gold(n, light) * 0.6 * a, a);
  }
  // Swag folds follow the sag: horizontal bands that dip in the middle of each swag.
  float t = (y - top) / (bottom - top); // 0 top … 1 bottom edge
  float ph = (t * 6.0 + 0.3 * sin(uv.x * 40.0)) * TAU * 0.5;
  float dh = cos(ph) * (0.6 + 0.4 * t);
  float grain = noise(vec2(px * 0.08, py * 0.9)) - 0.5;
  float side = (u - 0.5) * 2.0; // the swag turns away at its ends
  vec3 n = normalize(vec3(side * 0.35 * sag + grain * 0.06, -dh * 0.9, 1.0));
  float ao = 0.5 + 0.5 * (sin(ph) * 0.5 + 0.5);
  ao *= 0.6 + 0.4 * smoothstep(0.0, 0.08, abs(u - 0.5) * 2.0 - 0.0) ; // pinched where swags meet
  vec3 c = velvet(n, ao, light * 1.1);
  float braid = smoothstep(0.88, 0.9, t);
  c = mix(c, gold(normalize(vec3(0.0, 0.4, 1.0)), light), braid);
  return vec4(c, 1.0);
}

float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; }
  return v;
}

// The cursor's haze: soft puffs along its trail, torn by drifting noise, pink into cream.
vec4 haze(vec2 uv) {
  float aspect = uRes.x / uRes.y;
  vec2 p = uv * vec2(aspect, 1.0);
  float t = uTime * 0.12;
  vec2 warp = vec2(fbm(p * 3.0 + vec2(t, -t)), fbm(p * 3.0 + vec2(-t, t) + 5.2)) - 0.5;
  float d = 0.0;
  for (int i = 0; i < 16; i++) {
    vec3 tr = uTrail[i];
    vec2 q = (uv - tr.xy) * vec2(aspect, 1.0) + warp * 0.12;
    d += tr.z * exp(-dot(q, q) * 55.0);
  }
  float body = fbm(p * 5.0 + warp * 2.0 - vec2(0.0, t * 2.0));
  float a = clamp(d * (0.35 + 0.65 * body), 0.0, 1.0) * 0.42 * uHaze;
  vec3 c = mix(vec3(1.0, 0.86, 0.88), vec3(1.0, 0.97, 0.9), body);
  return vec4(c * a, a);
}

void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y); // y down
  // The stage light: a pool from above, falling off to the corners.
  vec2 q = (uv - vec2(0.5, 0.1)) * vec2(uRes.x / uRes.y * 0.6, 1.0);
  float light = mix(0.35, 1.25, exp(-dot(q, q) * 1.6));

  vec4 left = curtain(uv.x, uv.y, 1.3, light);
  vec4 right = curtain(1.0 - uv.x, uv.y, 4.7, light);
  // The right one hangs in front where they overlap.
  vec4 col = right.a > 0.99 ? right : vec4(right.rgb + left.rgb * (1.0 - right.a), right.a + left.a * (1.0 - right.a));
  if (uDrop > 0.0) {
    vec4 v = valance(uv, light);
    col = vec4(v.rgb + col.rgb * (1.0 - v.a), v.a + col.a * (1.0 - v.a));
  }
  if (uHaze > 0.0) {
    vec4 h = haze(uv);
    col = vec4(h.rgb + col.rgb * (1.0 - h.a), h.a + col.a * (1.0 - h.a));
  }
  gl_FragColor = col;
}
`

export function createCurtain(canvas: HTMLCanvasElement): Curtain | null {
  let renderer: Renderer
  try {
    renderer = new Renderer({ canvas, dpr: Math.min(window.devicePixelRatio, 1.5), alpha: true, premultipliedAlpha: true })
  } catch {
    return null
  }
  const gl = renderer.gl
  if (!gl || gl.isContextLost()) return null
  gl.clearColor(0, 0, 0, 0)

  const program = new Program(gl, {
    vertex,
    fragment,
    transparent: true,
    uniforms: {
      uRes: { value: [1, 1] },
      uOpen: { value: 0 },
      uDrop: { value: 0 },
      uSway: { value: 0 },
      uTime: { value: 0 },
      uHaze: { value: 0 },
      uTrail: { value: new Float32Array(16 * 3) },
    },
  })
  const mesh = new Mesh(gl, { geometry: new Triangle(gl), program })

  const resize = () => {
    const r = canvas.parentElement!.getBoundingClientRect()
    renderer.setSize(Math.max(1, r.width), Math.max(1, r.height))
    program.uniforms.uRes.value = [gl.canvas.width, gl.canvas.height]
  }
  const ro = new ResizeObserver(resize)
  ro.observe(canvas.parentElement!)
  resize()

  // The trail: a point each time the cursor has travelled far enough; each fades over time.
  const trail = program.uniforms.uTrail.value as Float32Array
  let head = 0
  let lastPt = { x: -1, y: -1 }
  const onMove = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect()
    const x = (e.clientX - r.left) / Math.max(1, r.width)
    const y = (e.clientY - r.top) / Math.max(1, r.height)
    const dx = x - lastPt.x
    const dy = y - lastPt.y
    if (dx * dx + dy * dy < 0.0006) return
    lastPt = { x, y }
    head = (head + 1) % 16
    trail.set([x, y, 1], head * 3)
  }
  window.addEventListener('pointermove', onMove, { passive: true })

  let active = false
  let raf = 0
  let last = 0
  let sway = 0
  const start = performance.now()
  const state: Curtain = {
    open: 0,
    drop: 0,
    haze: 0,
    setActive: (on) => (active = on),
    destroy: () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      window.removeEventListener('pointermove', onMove)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
  const frame = () => {
    raf = requestAnimationFrame(frame)
    if (!active) return
    // The hem lags the track: how fast the curtain is moving, eased.
    sway += (Math.max(-1, Math.min(1, (state.open - last) * 30)) - sway) * 0.12
    last = state.open
    const u = program.uniforms
    u.uOpen.value = state.open
    u.uDrop.value = state.drop
    u.uSway.value = sway
    u.uTime.value = (performance.now() - start) / 1000
    u.uHaze.value = state.haze
    for (let i = 0; i < 16; i++) trail[i * 3 + 2] *= 0.975
    renderer.render({ scene: mesh })
  }
  raf = requestAnimationFrame(frame)
  return state
}
