# The site's soundtrack player (src/components/SoundDeck.astro), rendered in Blender 5.3.
# Run: OUT=dir blender -b --factory-startup --python scripts/deck.py, then scripts/deck-webp.mjs.
# Renders the soundtrack deck: a graphite aluminium chassis and its moving parts as aligned sprites.
# Orthographic, straight down: 1 unit = 1 cm; the chassis spans x -8..8, y -4.8..4.8, top face z=0.
import bpy, bmesh, math, os, sys, json
from mathutils import Vector

OUT = os.environ.get('OUT', '/tmp/deck')
PREVIEW = os.environ.get('PREVIEW') == '1'
ONLY = os.environ.get('ONLY', '')
PPU = int(os.environ.get('PPU', '200')) if not PREVIEW else 30  # pixels per unit (200: sharp on 2x screens)

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
try:
    p = bpy.context.preferences.addons['cycles'].preferences
    p.compute_device_type = 'METAL'
    p.get_devices()
    for d in p.devices: d.use = True
    sc.cycles.device = 'GPU'
except Exception as e:
    print('gpu', e)
sc.cycles.samples = 48 if PREVIEW else 384
sc.cycles.use_denoising = True
sc.render.film_transparent = True
sc.view_settings.view_transform = 'AgX'
sc.view_settings.look = os.environ.get('LOOK', 'AgX - Medium High Contrast')
sc.render.image_settings.file_format = 'PNG'
sc.render.image_settings.color_mode = 'RGBA'

# ── helpers ──
def mark_sharp(bm, deg=35):
    # Only the rounded walls shade smooth; flat faces stay flat (booleans then keep them clean).
    for f in bm.faces: f.smooth = abs(f.normal.z) < 0.2
    for e in bm.edges:
        if len(e.link_faces) == 2 and e.calc_face_angle(0) > math.radians(deg):
            e.smooth = False

def rrect(name, w, h, d, r, x=0, y=0, ztop=0, segs=12):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        v.co.x *= w; v.co.y *= h; v.co.z *= d
        v.co += Vector((x, y, ztop - d / 2))
    if r > 0:
        vert = [e for e in bm.edges if abs((e.verts[0].co - e.verts[1].co).normalized().z) > 0.99]
        bmesh.ops.bevel(bm, geom=vert, offset=min(r, w / 2 - 1e-3, h / 2 - 1e-3), segments=segs, profile=0.5, affect='EDGES')
    mark_sharp(bm)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me); sc.collection.objects.link(ob)
    return ob

def cyl(name, r, d, x=0, y=0, ztop=0, segs=96):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=r, radius2=r, depth=d)
    for v in bm.verts: v.co += Vector((x, y, ztop - d / 2))
    mark_sharp(bm)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me); sc.collection.objects.link(ob)
    return ob

def cut(target, cutter):
    m = target.modifiers.new('cut', 'BOOLEAN'); m.operation = 'DIFFERENCE'; m.object = cutter
    try: m.solver = 'EXACT'
    except Exception: pass
    cutter.hide_render = True; cutter.hide_viewport = True
    return m

def mat(name, base, rough, metal=0.0, bevel=0.03, bump=0.0, bump_scale=600, coat=0.0, aniso=0.0, rings=None, emit=None, trans=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; N = nt.nodes; L = nt.links
    bs = N['Principled BSDF']
    bs.inputs['Base Color'].default_value = (*base, 1)
    bs.inputs['Roughness'].default_value = rough
    bs.inputs['Metallic'].default_value = metal
    if coat: bs.inputs['Coat Weight'].default_value = coat; bs.inputs['Coat Roughness'].default_value = 0.08
    if aniso: bs.inputs['Anisotropic'].default_value = aniso
    if trans: bs.inputs['Transmission Weight'].default_value = trans
    if emit: bs.inputs['Emission Color'].default_value = (*emit[0], 1); bs.inputs['Emission Strength'].default_value = emit[1]
    normal = None
    if bevel:
        bv = N.new('ShaderNodeBevel'); bv.inputs['Radius'].default_value = bevel; bv.samples = 8
        normal = bv.outputs['Normal']
    if bump or rings:
        bp = N.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = bump or 0.15; bp.inputs['Distance'].default_value = 0.002
        if rings:
            tx = N.new('ShaderNodeTexWave'); tx.wave_type = 'RINGS'; tx.inputs['Scale'].default_value = rings
            tx.inputs['Distortion'].default_value = 0.4
            co = N.new('ShaderNodeTexCoord'); mp = N.new('ShaderNodeMapping')
            L.new(co.outputs['Object'], mp.inputs['Vector']); L.new(mp.outputs['Vector'], tx.inputs['Vector'])
            L.new(tx.outputs['Fac'], bp.inputs['Height'])
        else:
            tx = N.new('ShaderNodeTexNoise'); tx.inputs['Scale'].default_value = bump_scale; tx.inputs['Detail'].default_value = 2
            L.new(tx.outputs['Fac'], bp.inputs['Height'])
        if normal: L.new(normal, bp.inputs['Normal'])
        normal = bp.outputs['Normal']
    if normal: L.new(normal, bs.inputs['Normal'])
    return m

def use(ob, m):
    ob.data.materials.clear(); ob.data.materials.append(m); return ob

# ── materials ──
# Bead-blasted: a fine visible grain (it reads at 200 px a unit), crisp small edges (the real chamfer is geometry).
ALU = mat('alu', (0.085, 0.088, 0.094), 0.38, metal=1.0, bevel=0.022, bump=0.14, bump_scale=2600)
# The diamond-cut chamfer round the faceplate: bright, polished, brushed along its length.
CHAMFER = mat('chamfer', (0.75, 0.75, 0.77), 0.12, metal=1.0, bevel=0.0, aniso=0.8)
ALU_FLOOR = mat('alu_floor', (0.05, 0.052, 0.056), 0.46, metal=1.0, bevel=0.02, bump=0.05, bump_scale=900)
SHELL = mat('shell', (0.012, 0.012, 0.014), 0.42, bevel=0.03, coat=0.3)
WINDOW = mat('window', (0.004, 0.004, 0.005), 0.6, bevel=0.01)
PAPER = mat('paper', (0.42, 0.405, 0.375), 0.85, bevel=0.005, bump=0.08, bump_scale=200)
GLASS = mat('glass', (0.003, 0.003, 0.004), 0.04, bevel=0.01, coat=1.0)
KEY = mat('key', (0.62, 0.615, 0.6), 0.48, bevel=0.06, bump=0.02, bump_scale=400)
# The synth's keys: satin caps, and the two Ds (each octave's root) a warmer ivory.
SKEY = mat('skey', (0.64, 0.635, 0.62), 0.36, bevel=0.03, bump=0.015, bump_scale=400, coat=0.25)
SKEY_ROOT = mat('skey_root', (0.7, 0.64, 0.52), 0.36, bevel=0.03, bump=0.015, bump_scale=400, coat=0.25)
# The synth's end cheeks: darker anodising, a little glossier than the body.
CHEEKM = mat('cheek', (0.03, 0.031, 0.034), 0.3, metal=1.0, bevel=0.03, bump=0.08, bump_scale=2600)
KNOB = mat('knob', (0.55, 0.56, 0.58), 0.26, metal=1.0, bevel=0.04, rings=60)
# The volume knob's top is spun: anisotropic round its own centre (its origin is moved there).
KNOB_SPUN = mat('knob_spun', (0.6, 0.61, 0.63), 0.24, metal=1.0, bevel=0.03, aniso=0.85)
# Record's cap: a warm red-orange, the one coloured key.
REC = mat('rec', (0.62, 0.11, 0.05), 0.42, bevel=0.06, bump=0.02, bump_scale=400)
DIFF = mat('diffuser', (0.5, 0.45, 0.4), 0.7, bevel=0.0, trans=0.4)
TAPE = mat('tape', (0.06, 0.035, 0.022), 0.55, bevel=0.005, rings=180)
HUB = mat('hub', (0.7, 0.69, 0.66), 0.4, bevel=0.015)
# Jack hardware, on the rack and the synth.
NUT = mat('nut', (0.66, 0.66, 0.68), 0.3, metal=1.0, bevel=0.01)
HOLE = mat('hole', (0.002, 0.002, 0.002), 0.8, bevel=0.0)

# ── layout (shared with the page through layout.json) ──
L = {
    'deck': [-8, -4.8, 16, 9.6],
    'bay': [-7.2, -1.0, 9.4, 4.4],
    'meter': [3.0, -1.0, 4.2, 4.4],
    'keys': [-7.2, -4.2, 7.4, 2.2],
    'knob': [6.0, -3.1, 0.9],
    # The close button: a small pushbutton sunk into the faceplate's top-right corner.
    'close': [7.0, 4.08, 0.36],
}
cx_bay = L['bay'][0] + L['bay'][2] / 2
cass = {'x': cx_bay, 'y': 1.2, 'w': 8.8, 'h': 3.9}
L['window'] = [cass['x'] - 2.9, 0.1, 5.8, 1.55]
L['reels'] = [[cass['x'] - 2.05, 0.875, 0.72], [cass['x'] + 2.05, 0.875, 0.72]]
L['label'] = [cass['x'] - 4.0, 2.05, 8.0, 0.95]
# Four transport keys: Record, Play, Stop, Synth.
NKEYS, kg = 4, 0.15
kw = (7.4 - 0.3 - kg * (NKEYS - 1)) / NKEYS
L['keyrects'] = [[-7.2 + 0.15 + i * (kw + kg), -4.05, kw, 1.9] for i in range(NKEYS)]
# drawer (synth): its own slab, drawn below the deck
# The synth, in its own frame (top at y=0). Left: a backlit channel rack (one row per voice).
# Right: the keys. Two of them: two octaves for wide screens, one for phones.
def synth_layout(sw, nk):
    # End cheeks (CHEEK wide) at both ends; the channel rack, then the keys, between them.
    # At the right end, past the keys, the Keys out jack: patched up into a voice in the rack.
    kx0, kx1 = -sw / 2 + CHEEK + 5.4, sw / 2 - CHEEK - 1.5
    dw = (kx1 - kx0) / nk
    return {'drawer': [-sw / 2, -4.3, sw, 4.3], 'rack': [-sw / 2 + CHEEK + 0.4, -3.95, 4.6, 3.6],
            'jack': [round(sw / 2 - CHEEK - 0.75, 3), -1.15],
            'synthkeys': [[kx0 + i * dw + 0.06, -3.85, dw - 0.12, 3.25] for i in range(nk)], 'kx': [kx0, kx1]}
CHEEK = 0.55
SW = 24.2
_s = synth_layout(SW, 14)
L['drawer'], L['rack'], L['synthkeys'] = _s['drawer'], _s['rack'], _s['synthkeys']
KX0, KX1 = _s['kx']
SW7 = 16.2
_s7 = synth_layout(SW7, 7)
L['synthjack'] = _s['jack']
L['synth7'] = {k: _s7[k] for k in ('drawer', 'rack', 'synthkeys', 'jack')}

def rect_c(r): return r[0] + r[2] / 2, r[1] + r[3] / 2

# ── chassis ──
body = use(rrect('body', 16, 9.6, 2.2, 0.9), ALU)
# A real chamfer on the faceplate's top edge, in the polished material (slot 1).
body.data.materials.append(CHAMFER)
_bm = bmesh.new(); _bm.from_mesh(body.data); _bm.normal_update()
_top = [e for e in _bm.edges if all(abs(v.co.z) < 1e-4 for v in e.verts)
        and any(f.normal.z > 0.99 for f in e.link_faces) and any(abs(f.normal.z) < 0.5 for f in e.link_faces)]
_res = bmesh.ops.bevel(_bm, geom=_top, offset=0.12, segments=1, affect='EDGES', clamp_overlap=True)
for f in _res['faces']: f.material_index = 1
_bm.to_mesh(body.data); _bm.free()
bx, by = rect_c(L['bay'])
cut(body, rrect('c_bay', L['bay'][2], L['bay'][3], 0.7, 0.35, bx, by, 0.05))
use(rrect('bay_floor', L['bay'][2] - 0.02, L['bay'][3] - 0.02, 0.1, 0.34, bx, by, -0.62), ALU_FLOOR)
mx, my = rect_c(L['meter'])
cut(body, rrect('c_meter', L['meter'][2], L['meter'][3], 0.4, 0.35, mx, my, 0.05))
use(rrect('meter_glass', L['meter'][2] - 0.04, L['meter'][3] - 0.04, 0.1, 0.33, mx, my, -0.22), GLASS)
kx, ky = rect_c(L['keys'])
cut(body, rrect('c_keys', L['keys'][2], L['keys'][3], 0.8, 0.3, kx, ky, 0.05))
use(rrect('keys_floor', L['keys'][2] - 0.02, L['keys'][3] - 0.02, 0.1, 0.29, kx, ky, -0.7), ALU_FLOOR)
cx_, cy_, cr = L['close']
cut(body, cyl('c_close', cr + 0.1, 0.35, cx_, cy_, 0.05))
use(cyl('close_floor', cr + 0.09, 0.05, cx_, cy_, -0.29), ALU_FLOOR)
# The cap sits just below the faceplate, in its recess, rendered with it so light and shadow agree.
closecap = use(cyl('closecap', cr, 0.3, cx_, cy_, -0.07), KNOB)
kx_, ky_, kr = L['knob']
cut(body, cyl('c_knob', kr + 0.16, 0.3, kx_, ky_, 0.05))
use(cyl('knob_floor', kr + 0.15, 0.05, kx_, ky_, -0.24), ALU_FLOOR)

# cassette in the bay
shell = use(rrect('shell', cass['w'], cass['h'], 0.42, 0.22, cass['x'], cass['y'], -0.12), SHELL)
wx, wy = rect_c(L['window'])
cut(shell, rrect('c_window', L['window'][2], L['window'][3], 0.6, L['window'][3] / 2, wx, wy, 0.1))
use(rrect('window_floor', L['window'][2], L['window'][3], 0.05, L['window'][3] / 2, wx, wy, -0.4), WINDOW)
lx, ly = rect_c(L['label'])
use(rrect('label', L['label'][2], L['label'][3], 0.02, 0.06, lx, ly, -0.115), PAPER)
for i, (sx, sy) in enumerate([(cass['x'] - 3.9, cass['y'] - 1.55), (cass['x'] + 3.9, cass['y'] - 1.55)]):
    cut(shell, cyl(f'c_screw{i}', 0.09, 0.2, sx, sy, 0.0, 24))

knob = use(cyl('knob', kr, 0.75, kx_, ky_, 0.45), KNOB_SPUN)
# Fluted edge: 48 shallow flutes cut round it (its silhouette from above), smooth sides, flat top.
for t in range(48):
    a = t * math.tau / 48
    cut(knob, cyl(f'c_flute{t}', 0.045, 1.2, kx_ + math.cos(a) * (kr + 0.012), ky_ + math.sin(a) * (kr + 0.012), 0.6, 16))
_dg = bpy.context.evaluated_depsgraph_get()
_me = bpy.data.meshes.new_from_object(knob.evaluated_get(_dg))
knob.modifiers.clear(); knob.data = _me
for f in knob.data.polygons: f.use_smooth = abs(f.normal.z) < 0.5
# Origin to its centre, so the spun anisotropy turns round the knob, not the scene.
from mathutils import Matrix
knob.data.transform(Matrix.Translation((-kx_, -ky_, 0))); knob.location = (kx_, ky_, 0)

# keys (all from one model, so the page can reuse a sprite)
keys = []
for i, r in enumerate(L['keyrects']):
    k = use(rrect(f'key{i}', r[2], r[3], 0.6, 0.16, *rect_c(r), 0.12), KEY); keys.append(k)

# reels
reels = []
for i, (rx, ry, rr) in enumerate(L['reels']):
    pack = use(cyl(f'pack{i}', rr, 0.12, rx, ry, -0.3), TAPE)
    cut(pack, cyl(f'c_pack{i}', 0.34, 0.5, rx, ry, 0, 48))
    hub = use(cyl(f'hub{i}', 0.34, 0.14, rx, ry, -0.28), HUB)
    cut(hub, cyl(f'c_hub{i}', 0.2, 0.5, rx, ry, 0, 48))
    for t in range(6):
        a = t * math.pi / 3
        tooth = use(rrect(f'tooth{i}{t}', 0.07, 0.1, 0.14, 0, rx + math.cos(a) * 0.17, ry + math.sin(a) * 0.17, -0.28), HUB)
        tooth.rotation_euler.z = a + math.pi / 2
        tooth.location = (0, 0, 0)
    reels += [pack, hub]
# teeth positions need rotation about their own centres
for ob in sc.objects:
    if ob.name.startswith('tooth'):
        me = ob.data
        c = sum((v.co for v in me.vertices), Vector()) / len(me.vertices)
        a = ob.rotation_euler.z
        for v in me.vertices:
            d = v.co - c
            v.co = c + Vector((d.x * math.cos(a) - d.y * math.sin(a), d.x * math.sin(a) + d.y * math.cos(a), d.z))
        ob.rotation_euler.z = 0
        reels.append(ob)

# The ra mark, engraved into the faceplate's top-left corner (from src/assets/ra-mark.svg).
import re
def mark_solids(svg_path, x0, ytop, height, z_top, depth):
    txt = open(svg_path).read()
    vb = [float(v) for v in re.search(r'viewBox="([^"]+)"', txt).group(1).split()]
    k = height / vb[3]
    loops = []
    for sub in re.findall(r'M([^Z]+)Z', re.search(r' d="([^"]+)"', txt).group(1)):
        nums = [float(v) for v in re.findall(r'-?[\d.]+', sub)]
        loops.append([(x0 + nums[i] * k, ytop - nums[i + 1] * k) for i in range(0, len(nums), 2)])
    solids, holes = [], []
    for n, lp in enumerate(loops):
        area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(lp, lp[1:] + lp[:1])) / 2
        bm = bmesh.new()
        vs = [bm.verts.new((x, y, z_top)) for x, y in lp]
        f = bm.faces.new(vs)
        ext = bmesh.ops.extrude_face_region(bm, geom=[f])
        for v in [e for e in ext['geom'] if isinstance(e, bmesh.types.BMVert)]: v.co.z -= depth
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = bpy.data.meshes.new(f'mk{n}'); bm.to_mesh(me); bm.free()
        ob = bpy.data.objects.new(f'c_mk{n}', me); sc.collection.objects.link(ob)
        # SVG y runs down, so the outer contour's sign flips: the largest loop tells which is which.
        (solids if area < 0 else holes).append((abs(area), ob))
    return solids, holes
MARK_SVG = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'assets', 'ra-mark.svg')
L['mark'] = [-7.15, 4.08, 0.56]  # left x, centre y, height
if os.path.exists(MARK_SVG):
    mx0, mcy, mh = L['mark']
    solids, holes = mark_solids(MARK_SVG, mx0, mcy + mh / 2, mh, 0.06, 0.11)
    big = max(solids + holes, key=lambda t: t[0])
    if big in holes:  # orientation guess was backwards
        solids, holes = holes, solids
    cutter = solids[0][1]
    for _, ob in solids[1:]:
        m = cutter.modifiers.new('u', 'BOOLEAN'); m.operation = 'UNION'; m.object = ob; ob.hide_render = True; ob.hide_viewport = True
    for _, ob in holes:
        m = cutter.modifiers.new('h', 'BOOLEAN'); m.operation = 'DIFFERENCE'; m.object = ob; ob.hide_render = True; ob.hide_viewport = True
    cut(body, cutter)

# The synth, built where the deck is (each shot hides everything else), so it gets the same
# light. One body per layout: two octaves for wide screens, one for phones.
def cap_top(ob, off):
    # Rounds a key's top edge, so its cap catches the light like a moulded key.
    bm = bmesh.new(); bm.from_mesh(ob.data); bm.normal_update()
    zt = max(v.co.z for v in bm.verts)
    top = [e for e in bm.edges if all(abs(v.co.z - zt) < 1e-4 for v in e.verts) and len(e.link_faces) == 2
           and any(f.normal.z > 0.99 for f in e.link_faces) and any(abs(f.normal.z) < 0.5 for f in e.link_faces)]
    bmesh.ops.bevel(bm, geom=top, offset=off, segments=5, profile=0.5, affect='EDGES', clamp_overlap=True)
    for f in bm.faces: f.smooth = f.normal.z < 0.99
    bm.to_mesh(ob.data); bm.free()
def build_synth(tag, sw, lay):
    body = use(rrect('drawer' + tag, sw, 4.3, 1.6, 0.6, 0, -2.15), ALU)
    parts = [body]
    k0, k1 = lay['kx']
    cut(body, rrect('c_dkeys' + tag, k1 - k0 + 0.3, 3.7, 0.8, 0.28, (k0 + k1) / 2, -2.2, 0.05))
    parts.append(use(rrect('dkeys_floor' + tag, k1 - k0 + 0.28, 3.68, 0.1, 0.27, (k0 + k1) / 2, -2.2, -0.7), ALU_FLOOR))
    rk = lay['rack']
    cut(body, rrect('c_rack' + tag, rk[2], rk[3], 0.4, 0.3, rk[0] + rk[2] / 2, rk[1] + rk[3] / 2, 0.05))
    parts.append(use(rrect('rack_glass' + tag, rk[2] - 0.04, rk[3] - 0.04, 0.1, 0.28, rk[0] + rk[2] / 2, rk[1] + rk[3] / 2, -0.22), GLASS))
    jx, jy = lay['jack']
    nut = use(cyl('snut' + tag, 0.19, 0.08, jx, jy, 0.04, 32), NUT)
    for t in range(20):
        a = t * math.tau / 20
        cut(nut, cyl(f'c_sknurl{tag}{t}', 0.018, 0.3, jx + math.cos(a) * 0.195, jy + math.sin(a) * 0.195, 0.1, 8))
    parts += [nut, use(cyl('sbush' + tag, 0.13, 0.06, jx, jy, 0.09, 32), KNOB), use(cyl('sjack' + tag, 0.085, 0.03, jx, jy, 0.105, 32), HOLE)]
    # End cheeks: standing a little proud of the top, rounded like the body.
    for side in (-1, 1):
        parts.append(use(rrect(f'cheek{tag}{side}', CHEEK, 4.3, 1.8, 0.25, side * (sw / 2 - CHEEK / 2), -2.15, 0.12), CHEEKM))
    return parts
synth_parts = build_synth('', SW, _s)
synth7_parts = build_synth('7', SW7, _s7)
drawer, drawer7 = synth_parts[0], synth7_parts[0]
DY = 0
skeys = []
for i, r in enumerate(L['synthkeys']):
    k = use(rrect(f'skey{i}', r[2], r[3], 0.6, 0.16, rect_c(r)[0], rect_c(r)[1], 0.12), SKEY)
    cap_top(k, 0.09)
    skeys.append(k)

# ── the modular rack: a two-row case under the deck, Eurorack-style. Rails top and bottom of
#    each row, black panels screwed across them; the page prints their legends and puts live
#    knobs, lamps and patch cables on top. Bottom row: the four voices (the synth patched into
#    one) and the mixer they feed. Top row: the mix through the effects in signal order, to out. ──
RY = 0  # rendered where the deck is (each shot hides everything else), so it gets the same light
# Black panels, matte enough not to mirror the overhead band (which would turn them case-grey).
PANEL = mat('panel', (0.006, 0.006, 0.007), 0.62, metal=0.0, bevel=0.012, bump=0.04, bump_scale=1800)
# ...and a low specular: even matte, a full 4% reflection of the big overhead lights reads grey.
PANEL.node_tree.nodes['Principled BSDF'].inputs['Specular IOR Level'].default_value = 0.12
# Unlit lamps: dark lenses (lit, the page glows them).
MDIFF = mat('mdiff', (0.035, 0.035, 0.037), 0.3, bevel=0.0, trans=0.2)
RAIL = mat('rail', (0.62, 0.62, 0.64), 0.22, metal=1.0, bevel=0.01, aniso=0.7)
ROWS = [2.1, -2.1]  # each row's centre
CW, CH = 16, 9.6  # the deck's size, so the two sit side by side
WELL = [-7.6, -4.2, 15.2, 8.4]
case = use(rrect('mcase', CW, CH, 1.4, 0.7, 0, RY), ALU)
cut(case, rrect('c_mwell', WELL[2], WELL[3], 0.9, 0.25, 0, RY, 0.05))
use(rrect('mwell_floor', WELL[2] - 0.02, WELL[3] - 0.02, 0.1, 0.24, 0, RY, -0.8), ALU_FLOOR)
mparts = [case, sc.objects['mwell_floor']]
for ry in ROWS:
    for sy in (ry - 1.79, ry + 1.79):
        rail = use(rrect(f'mrail{sy}', WELL[2] - 0.04, 0.36, 0.12, 0.02, 0, RY + sy, -0.3), RAIL)
        mparts.append(rail)
PH = 3.92
GAP = 0.04
import random
random.seed(7)
JY = -1.3  # jacks, from a row's centre
VOICES = ['piano', 'vibes', 'cello', 'choir']
EFFECTS = {'beat': ['beat', 'dust'], 'tape': ['wow', 'drive'], 'tremolo': ['rate', 'depth'], 'space': ['size', 'echo']}
ROW_MODS = [
    [('beat', 3.4), ('tape', 3.4), ('tremolo', 3.4), ('space', 3.4), ('out', 0)],
    [('mix', 3.6)] + [(v, 2.8) for v in VOICES],
]
# Each row's last module takes what's left, so both rows fill the well edge to edge.
INNER = WELL[2] - 0.16
for row in ROW_MODS:
    rest = INNER - sum(w for _, w in row[:-1]) - GAP * (len(row) - 1)
    row[-1] = (row[-1][0], round(rest, 3))
modl = []
for ry, row in zip(ROWS, ROW_MODS):
    x = WELL[0] + 0.08
    for mid, w in row:
        cxm = x + w / 2
        pnl = use(rrect(f'mpanel_{mid}', w, PH, 0.16, 0.05, cxm, RY + ry, -0.12), PANEL)
        mparts.append(pnl)
        # Two screws top and bottom (one each on the narrow ones), on the rails.
        sx = [cxm] if w < 2.5 else [x + 0.32, x + w - 0.32]
        for i, sxx in enumerate(sx):
            for sy in (ry - 1.74, ry + 1.74):
                hd = use(cyl(f'mscrew_{mid}{i}{sy}', 0.1, 0.05, sxx, RY + sy, -0.09, 32), NUT)
                # Driven home by hand: each slot ends up at its own angle.
                sl = use(rrect(f'mslot_{mid}{i}{sy}', 0.13, 0.025, 0.03, 0, 0, 0, -0.075), HOLE)
                sl.location = (sxx, RY + sy, 0)
                sl.rotation_euler.z = random.uniform(0, math.pi)
                mparts += [hd, sl]
        info = {'id': mid, 'rect': [round(x, 3), round(ry - PH / 2, 3), w, PH], 'jacks': {}, 'leds': [], 'knobs': {}}
        def jack(name, jx, jy):
            # A round knurled nut, the jack's bushing standing through it, the socket sunk inside.
            nut = use(cyl(f'mnut_{mid}{name}', 0.19, 0.08, jx, RY + jy, -0.07, 32), NUT)
            for t in range(20):
                a = t * math.tau / 20
                cut(nut, cyl(f'c_knurl_{mid}{name}{t}', 0.018, 0.3, jx + math.cos(a) * 0.195, RY + jy + math.sin(a) * 0.195, 0.0, 8))
            bush = use(cyl(f'mbush_{mid}{name}', 0.13, 0.06, jx, RY + jy, -0.02, 32), KNOB)
            hole = use(cyl(f'mjack_{mid}{name}', 0.085, 0.03, jx, RY + jy, -0.005, 32), HOLE)
            mparts.extend([nut, bush, hole])
            info['jacks'][name] = [round(jx, 3), round(jy, 3)]
        def led(lx, ly):
            n = len(info['leds'])
            cut(pnl, cyl(f'c_mled_{mid}{n}', 0.09, 0.4, lx, RY + ly, 0.0, 32))
            lens = use(cyl(f'mled_{mid}{n}', 0.09, 0.05, lx, RY + ly, -0.2, 32), MDIFF)
            mparts.append(lens)
            info['leds'].append([round(lx, 3), round(ly, 3)])
        def add_knob(name, kx):
            info['knobs'][name] = [round(kx, 3), round(ry + 0.55, 3), 0.62]
        if mid == 'mix':
            # The Beat's in top-left (from straight above), Out top-right (up to Tape); the four
            # voice ins along the bottom, the
            # farthest voice nearest, so the cables nest. A lamp over each in.
            add_knob('bed', cxm)  # the drone under it all
            jack('beat', x + 0.5, ry + 1.0)  # down from the Beat, straight above
            jack('out', x + w - 0.5, ry + 1.0)  # up to Tape, above and to the right
            for k, v in enumerate(reversed(VOICES)):
                jx = x + 1.25 + k * 0.7
                jack(v, jx, ry + JY)
                led(jx, ry - 0.72)
        elif mid == 'out':
            for k in range(4): led(cxm, ry + 0.72 - k * 0.34)
            jack('in', cxm, ry + JY)
        elif mid in VOICES:
            led(x + w - 0.42, ry + 1.32)
            add_knob(mid, cxm)
            jack('keys', cxm - 0.6, ry + JY)  # from the synth
            jack('out', cxm + 0.6, ry + JY)
        else:
            led(x + w - 0.42, ry + 1.32)
            for k, name in enumerate(EFFECTS[mid]): add_knob(name, cxm + (k * 2 - 1) * 0.9)
            if mid == 'beat': jack('out', x + 0.5, ry + JY)  # makes its own: out, down to the Mix
            else: jack('in', x + 0.5, ry + JY)
            if mid != 'beat': jack('out', x + w - 0.5, ry + JY)
        modl.append(info)
        x += w + GAP
L['modular'] = {'case': [-CW / 2, -CH / 2, CW, CH], 'well': WELL, 'mods': modl}
# One knob for every module: a small skirted knob, spun top, rendered on its own and turned by the page.
MK = 0.62
mknob = use(cyl('mknob', MK * 0.78, 0.5, 0, RY, 0.4), KNOB_SPUN)
mskirt = use(cyl('mknob_skirt', MK, 0.14, 0, RY, 0.0), KNOB)
for t in range(24):
    a = t * math.tau / 24
    cut(mknob, cyl(f'c_mflute{t}', 0.03, 1.0, math.cos(a) * (MK * 0.78 + 0.01), RY + math.sin(a) * (MK * 0.78 + 0.01), 0.6, 12))
_dg = bpy.context.evaluated_depsgraph_get()
_me = bpy.data.meshes.new_from_object(mknob.evaluated_get(_dg))
mknob.modifiers.clear(); mknob.data = _me
for f in mknob.data.polygons: f.use_smooth = abs(f.normal.z) < 0.5
mknob.data.transform(Matrix.Translation((0, -(RY), 0))); mknob.location = (0, RY, 0)

# shadow catcher
floor = rrect('floor', 120, 120, 0.1, 0, 0, -10, -2.2)
floor.is_shadow_catcher = True

# ── light: a big soft key from the top-left, a long strip for the edge glints, a faint rim ──
def area(name, loc, size, power, rot=None, target=(0, 0, 0), shape='RECTANGLE', sx=None):
    ld = bpy.data.lights.new(name, 'AREA'); ld.energy = power; ld.shape = shape
    ld.size = size; ld.size_y = sx or size
    ob = bpy.data.objects.new(name, ld); sc.collection.objects.link(ob); ob.location = loc
    d = Vector(target) - Vector(loc); ob.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    return ob
area('key', (-14, 14, 24), 18, 26000, sx=10)
area('strip', (0, 20, 9), 40, 9000, sx=2.5)
area('rim', (16, -14, 10), 14, 4000, sx=4)
# Overhead softbox, off-axis: what the flat aluminium and the glass actually mirror (a soft diagonal sheen).
area('top', (-16, 12, 34), 16, 5000, target=(0, 0, 0), sx=7)
# A long strip straight overhead, across the deck on a diagonal: the camera looks straight down,
# so the flat aluminium mirrors what's directly above it, and this lays a soft band across it.
_band = area('band', (0, 0, 30), 70, 5200, sx=2.4)
_band.rotation_euler = (0, 0, math.radians(32))
_band.visible_camera = False
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True
w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.11, 0.11, 0.12, 1)
w.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.3

cam_d = bpy.data.cameras.new('cam'); cam_d.type = 'ORTHO'
cam = bpy.data.objects.new('cam', cam_d); sc.collection.objects.link(cam); sc.camera = cam

def shoot(name, cx, cy, w, h, show, shadow=True):
    if ONLY and name not in ONLY.split(','): return
    for ob in sc.objects:
        if ob.type == 'MESH' and not ob.name.startswith('c_'):
            ob.hide_render = not (ob in show or (shadow and ob is floor))
    cam.location = (cx, cy, 40)
    cam.rotation_euler = (0, 0, 0)
    cam_d.ortho_scale = max(w, h)
    sc.render.resolution_x = round(w * PPU); sc.render.resolution_y = round(h * PPU)
    sc.render.filepath = os.path.join(OUT, name + '.png')
    bpy.ops.render.render(write_still=True)

deck_parts = [o for o in sc.objects if o.type == 'MESH' and o not in reels + keys + skeys + mparts + synth_parts + synth7_parts + [knob, floor, mknob, mskirt]
              and not o.name.startswith(('c_', 'dkeys'))]
M = 0.8  # margin for the shadow
shoot('deck', 0, 0, 16 + 2 * M, 9.6 + 2 * M, deck_parts, shadow=False)
shoot('drawer', 0, -2.15, SW + 2 * M, 4.3 + 2 * M, synth_parts, shadow=False)
shoot('drawer7', 0, -2.15, SW7 + 2 * M, 4.3 + 2 * M, synth7_parts, shadow=False)
rx, ry, rr = L['reels'][0]
# Just the hub: the tape wound on it is drawn live, so the spools can fill and empty as it plays.
shoot('reel', rx, ry, 0.8, 0.8, [o for o in reels if o.name == 'hub0' or o.name.startswith('tooth0')], shadow=False)
r = L['keyrects'][0]
shoot('key', *rect_c(r), r[2] + 0.3, r[3] + 0.3, [keys[0]], shadow=False)
use(keys[0], REC)
shoot('keyrec', *rect_c(r), r[2] + 0.3, r[3] + 0.3, [keys[0]], shadow=False)
use(keys[0], KEY)
r = L['synthkeys'][0]
shoot('synthkey', rect_c(r)[0], rect_c(r)[1], r[2] + 0.3, r[3] + 0.3, [skeys[0]], shadow=False)
use(skeys[0], SKEY_ROOT)
shoot('synthkeyroot', rect_c(r)[0], rect_c(r)[1], r[2] + 0.3, r[3] + 0.3, [skeys[0]], shadow=False)
shoot('knob', kx_, ky_, kr * 2 + 0.3, kr * 2 + 0.3, [knob], shadow=False)
shoot('modular', 0, RY, CW + 2 * M, CH + 2 * M, mparts, shadow=False)
shoot('mknob', 0, RY, MK * 2 + 0.3, MK * 2 + 0.3, [mknob, mskirt], shadow=False)
L['margin'] = M
L['modularRY'] = RY
L['drawerDY'] = DY
with open(os.path.join(OUT, 'layout.json'), 'w') as f: json.dump(L, f, indent=1)
print('done')
