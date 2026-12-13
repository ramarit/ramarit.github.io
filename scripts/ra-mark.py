# The ra mark, rebuilt (Dec 2026) from the 32px favicon after the original vector was lost:
# solids unioned and cut in Blender, checked against the favicon pixel by pixel (cmp error ~3%).
# MODE=sil (silhouette, for the check) | beauty (FINISH=graphite|lime product shot) | svg (outline
# -> src/assets/ra-mark.svg). Run: OUT=dir MODE=svg blender -b --factory-startup --python scripts/ra-mark.py
# The ra mark, rebuilt from its favicon as solids (favicon pixel coords: x right, y down, 32x32).
import bpy, bmesh, math, os, sys
from mathutils import Vector
OUT = os.environ.get('OUT', '/tmp/ra'); MODE = os.environ.get('MODE', 'sil'); RES = int(os.environ.get('RES', '640'))
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
S = 0.1  # units per favicon pixel
# Renders are a plate (about 14% of the letter height deep); the outline checks don't care.
D = float(os.environ.get('DEPTH', '0.28' if MODE in ('beauty', 'turn') else '0.55'))
def P(x, y): return ((x - 16) * S, -(y - 16) * S)
def box(name, x0, y0, x1, y1, d=D, z=0):
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    (cx, cy) = P((x0 + x1) / 2, (y0 + y1) / 2)
    for v in bm.verts:
        v.co.x = v.co.x * (x1 - x0) * S + cx; v.co.y = v.co.y * (y1 - y0) * S + cy; v.co.z = v.co.z * d - d / 2 + z
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me); sc.collection.objects.link(ob); return ob
def ell(name, x, y, rx, ry, d=D, z=0):
    bm = bmesh.new(); bmesh.ops.create_cone(bm, cap_ends=True, segments=160, radius1=1, radius2=1, depth=d)
    (cx, cy) = P(x, y)
    for v in bm.verts: v.co.x = v.co.x * rx * S + cx; v.co.y = v.co.y * ry * S + cy; v.co.z += -d / 2 + z
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me); sc.collection.objects.link(ob); return ob
def boolean(target, other, op):
    m = target.modifiers.new(op, 'BOOLEAN'); m.operation = op; m.object = other
    try: m.solver = 'EXACT'
    except Exception: pass
    other.hide_render = True; other.hide_viewport = True

G = dict(
    rstem=(0, 6.6, 6, 26), astem=(26.9, 7.0, 32, 26),
    hump=(12.3, 12.3, 7.2, 7.2), bowl=(21.0, 14.9, 8.8, 9.9),
    rcount_box=(6, 12.5, 12.2, 27), rcount_round=(8.5, 12.5, 2.5, 2.5), rcount_top=(8.5, 10.0, 12.2, 27),
    leg=(12.2, 10.0, 18.0, 14.9), acount=(22.6, 14.8, 4.7, 5.1),
)
G.update({k: tuple(float(v) for v in os.environ[k.upper()].split(',')) for k in G if k.upper() in os.environ})
mark = box('mark', *G['rstem'])
for nm in ('astem',):
    boolean(mark, box(nm, *G[nm]), 'UNION')
boolean(mark, ell('hump', *G['hump']), 'UNION')
boolean(mark, ell('bowl', *G['bowl']), 'UNION')
# the r's right leg is straight, and is the a's left side
boolean(mark, box('leg', *G['leg']), 'UNION')
# counters cut deeper than the body, through it
boolean(mark, box('rc', *G['rcount_box'], d=D * 3, z=D), 'DIFFERENCE')
boolean(mark, box('rct', *G['rcount_top'], d=D * 3, z=D), 'DIFFERENCE')
boolean(mark, ell('rcr', *G['rcount_round'], d=D * 3, z=D), 'DIFFERENCE')
boolean(mark, ell('ac', *G['acount'], d=D * 3, z=D), 'DIFFERENCE')
# trim anything below the baseline (y 26)
boolean(mark, box('base', -5, 26, 40, 40, d=D * 3, z=D), 'DIFFERENCE')
for f in mark.data.polygons: f.use_smooth = abs(f.normal.z) < 0.2

cam_d = bpy.data.cameras.new('cam'); cam = bpy.data.objects.new('cam', cam_d); sc.collection.objects.link(cam); sc.camera = cam
sc.render.film_transparent = True
sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGBA'
if MODE == 'sil':
    # flat black silhouette, straight down, framed exactly on the favicon's 32px square
    sc.render.engine = 'BLENDER_WORKBENCH'
    sc.display.shading.light = 'FLAT'; sc.display.shading.color_type = 'SINGLE'; sc.display.shading.single_color = (0, 0, 0)
    cam_d.type = 'ORTHO'; cam_d.ortho_scale = 3.2; cam.location = (0, 0, 10)
    sc.render.resolution_x = sc.render.resolution_y = RES
    sc.render.filepath = os.path.join(OUT, 'sil.png'); bpy.ops.render.render(write_still=True)
if MODE in ('beauty', 'turn'):
    sc.render.engine = 'CYCLES'
    try:
        pr = bpy.context.preferences.addons['cycles'].preferences; pr.compute_device_type = 'METAL'; pr.get_devices()
        for d in pr.devices: d.use = True
        sc.cycles.device = 'GPU'
    except Exception: pass
    sc.cycles.samples = 256; sc.cycles.use_denoising = True
    sc.view_settings.view_transform = 'AgX'
    # One family with the player: a dark anodised aluminium face, a polished chamfer, and side
    # walls lacquered in the theme's accent (ACCENT=lime for dark, indigo for the light theme).
    # View transform Standard, so the lacquer lands on the brand colour rather than AgX's take on it.
    sc.view_settings.view_transform = 'Standard'
    ACC = os.environ.get('ACCENT', 'lime')
    acc = {'lime': (0.658, 1.0, 0.0423), 'indigo': (0.0685, 0.0452, 1.0)}[ACC]
    def pm(name, base, rough, metal, coat=0.0, emit=0.0, grain=0, aniso=0.0):
        m = bpy.data.materials.new(name); m.use_nodes = True; N = m.node_tree.nodes; Lk = m.node_tree.links
        bs = N['Principled BSDF']
        bs.inputs['Base Color'].default_value = (*base, 1); bs.inputs['Roughness'].default_value = rough
        bs.inputs['Metallic'].default_value = metal
        if coat: bs.inputs['Coat Weight'].default_value = coat; bs.inputs['Coat Roughness'].default_value = 0.16
        if emit: bs.inputs['Emission Color'].default_value = (*base, 1); bs.inputs['Emission Strength'].default_value = emit
        if aniso: bs.inputs['Anisotropic'].default_value = aniso
        if grain:
            bp = N.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = 0.12; bp.inputs['Distance'].default_value = 0.001
            nz = N.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = grain; nz.inputs['Detail'].default_value = 2
            Lk.new(nz.outputs['Fac'], bp.inputs['Height']); Lk.new(bp.outputs['Normal'], bs.inputs['Normal'])
        return m
    FACE = pm('face', (0.055, 0.057, 0.062), 0.36, 1.0, grain=2600)
    POLISH = pm('polish', (0.92, 0.92, 0.94), 0.08, 1.0)
    ACCENT_M = pm('accent', acc, 0.28, 0.0, coat=1.0, emit=0.22)
    # Bake the booleans into one solid, then chamfer the edges round its face and back.
    dg = bpy.context.evaluated_depsgraph_get()
    solid = bpy.data.objects.new('solid', bpy.data.meshes.new_from_object(mark.evaluated_get(dg)))
    sc.collection.objects.link(solid)
    mark.hide_render = True
    # Slots first: clearing them later would reset every face's index.
    solid.data.materials.clear()
    for mm in (FACE, POLISH, ACCENT_M): solid.data.materials.append(mm)
    bm = bmesh.new(); bm.from_mesh(solid.data); bm.normal_update()
    flat = lambda f: abs(f.normal.z) > 0.99
    rim = [e for e in bm.edges if len(e.link_faces) == 2 and sum(flat(f) for f in e.link_faces) == 1]
    res = bmesh.ops.bevel(bm, geom=rim, offset=0.04, segments=3, profile=0.5, affect='EDGES', clamp_overlap=True)
    chamfer = set(res['faces']); bm.normal_update()
    for f in bm.faces:
        f.material_index = 1 if f in chamfer else (0 if flat(f) else 2)
        f.smooth = f in chamfer or abs(f.normal.z) < 0.2
    # Each surface shades on its own: split where the material changes, and at sharp corners.
    def sharp(e):
        if len(e.link_faces) != 2: return False
        a, b = e.link_faces
        return a.material_index != b.material_index or a.normal.angle(b.normal, 0) > math.radians(35)
    bmesh.ops.split_edges(bm, edges=[e for e in bm.edges if sharp(e)])
    bm.to_mesh(solid.data); bm.free()
    FIN = ACC
    if MODE == 'turn':
        # Upright, centred on its own middle, so it can spin.
        from mathutils import Matrix
        vs = [v.co.copy() for v in solid.data.vertices]
        c = Vector(((min(v.x for v in vs) + max(v.x for v in vs)) / 2, (min(v.y for v in vs) + max(v.y for v in vs)) / 2, -D / 2))
        solid.data.transform(Matrix.Translation(-c))
        solid.data.transform(Matrix.Rotation(math.pi / 2, 4, 'X'))
    # floor: the site's near-black, catching a soft shadow and a faint reflection
    fl = box('floor', -200, -200, 232, 232, d=0.1, z=-D)
    if MODE == 'turn': fl.hide_render = True
    fm = bpy.data.materials.new('floor'); fm.use_nodes = True
    fb = fm.node_tree.nodes['Principled BSDF']; fb.inputs['Base Color'].default_value = (0.004, 0.004, 0.0045, 1); fb.inputs['Roughness'].default_value = 0.35
    fl.data.materials.append(fm)
    def area(name, loc, size, power, sy=None):
        ld = bpy.data.lights.new(name, 'AREA'); ld.energy = power; ld.shape = 'RECTANGLE'; ld.size = size; ld.size_y = sy or size
        ob = bpy.data.objects.new(name, ld); sc.collection.objects.link(ob); ob.location = loc
        ob.rotation_euler = (Vector((0, 0, 0)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    area('key', (-4, -3, 6), 5, 900, 2.5)
    area('rim', (4, 5, 3), 6, 420, 1.2)
    area('top', (0, 0, 9), 8, 500)
    if MODE == 'turn':
        area('front', (-3.5, -8, 2.5), 6, 650, 3)
        area('side', (6, -3, 1.5), 4, 380, 4)
    w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True
    w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.075, 0.075, 0.08, 1)
    sc.render.film_transparent = MODE == 'turn'
    cam_d.type = 'PERSP'; cam_d.lens = 85
    cam.location = (3.4, -8.6, 3.9)
    cam.rotation_euler = (Vector((0.05, 0.05, -0.15)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.render.resolution_x = 1200; sc.render.resolution_y = 800
    if MODE == 'turn':
        # 36 frames, 10 degrees apart, camera level with the mark and a little above.
        cam.location = (0, -9.5, 1.6)
        cam.rotation_euler = (Vector((0, 0, 0)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
        sc.render.resolution_x = int(os.environ.get('TW', '480')); sc.render.resolution_y = int(os.environ.get('TH', '320'))
        sc.cycles.samples = int(os.environ.get('TS', '96'))
        for i in range(36):
            solid.rotation_euler.z = math.radians(i * 10)
            sc.render.filepath = os.path.join(OUT, f'turn-{i:02d}.png'); bpy.ops.render.render(write_still=True)
    else:
        sc.render.filepath = os.path.join(OUT, f'beauty-{FIN}.png'); bpy.ops.render.render(write_still=True)
if MODE == 'svg':
    # The mark's outline, from the top face of the evaluated solid: its boundary edges, as loops.
    dg = bpy.context.evaluated_depsgraph_get()
    me = mark.evaluated_get(dg).to_mesh()
    top = [f for f in me.polygons if f.normal.z > 0.99 and all(abs(me.vertices[v].co.z) < 1e-4 for v in f.vertices)]
    # Directed boundary edges, in each top face's winding: outer contours and holes come out
    # oppositely wound, so the nonzero fill rule fills them right however loops split at pinches.
    count = {}
    for f in top:
        for e in f.edge_keys: count[e] = count.get(e, 0) + 1
    out = {}
    for f in top:
        vs = list(f.vertices)
        for i in range(len(vs)):
            a_, b_ = vs[i], vs[(i + 1) % len(vs)]
            if count[tuple(sorted((a_, b_)))] == 1: out.setdefault(a_, []).append(b_)
    loops = []
    while any(out.values()):
        start = next(v for v, n in out.items() if n)
        loop = [start]; cur = out[start].pop()
        while cur != start:
            loop.append(cur)
            if not out.get(cur): break
            cur = out[cur].pop()
        loops.append(loop)
    # back to favicon pixel units, then scaled so the mark is 320 wide
    k = 10
    def xy(i):
        co = me.vertices[i].co
        return (co.x / S + 16) * k, (-co.y / S + 16) * k
    pts = [xy(i) for lp in loops for i in lp]
    minx = min(p[0] for p in pts); miny = min(p[1] for p in pts)
    maxx = max(p[0] for p in pts); maxy = max(p[1] for p in pts)
    d = ' '.join('M' + ' L'.join(f'{x - minx:.2f} {y - miny:.2f}' for x, y in (xy(i) for i in lp)) + ' Z' for lp in loops)
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {maxx - minx:.2f} {maxy - miny:.2f}"><title>ra</title><path fill="currentColor" fill-rule="nonzero" d="{d}"/></svg>'
    open(os.path.join(OUT, 'ra-mark.svg'), 'w').write(svg)
    print('loops', len(loops), 'points', len(pts))
print('done')
