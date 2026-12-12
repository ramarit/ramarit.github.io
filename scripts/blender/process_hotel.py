"""
Builds and renders Hotel Amarit, the set of the Process section, in Blender.

Run headless from the repo root (renders on the GPU where there is one):
  /Applications/Blender.app/Contents/MacOS/Blender -b -P scripts/blender/process_hotel.py

An original grand hotel, built as a lit miniature: a pastel, symmetrical building on a hill under
mountains, and its dollhouse cross-section: four floors, one per chapter, around a lift shaft.
Everything is rendered in layers the page moves at different speeds, for depth:

  src/assets/process/hotel/curtain.webp     one velvet stage curtain (mirrored for the other)
  src/assets/process/hotel/mountains.webp   the establishing shot, back to front …
  src/assets/process/hotel/hill.webp
  src/assets/process/hotel/hotel.webp
  src/assets/process/hotel/floors.webp      the cross-section, lobby at the bottom, ballroom at top
  src/assets/process/hotel/lift.webp        the lift car's brass frame (the browser rides inside)

Pass a layer's name as an argument to render just that one, e.g. `-- floors`.
"""
import math
import os
import random
import sys

import bpy
import bmesh

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'src', 'assets', 'process', 'hotel')
os.makedirs(OUT, exist_ok=True)
ONLY = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
FUTURA = '/System/Library/Fonts/Supplemental/Futura.ttc'
random.seed(7)


def lin(hexstr):
    """sRGB hex → linear RGBA, for material colours."""
    n = int(hexstr.lstrip('#'), 16)
    c = [((n >> s) & 255) / 255 for s in (16, 8, 0)]
    return tuple((x / 12.92) if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c) + (1.0,)


PINK = '#e9a2b4'
PINK_DEEP = '#c9768d'
CREAM = '#fbf1e4'
PLUM = '#6f4a7c'
GOLD = '#d6a74a'
RED = '#9e2b3a'
SAGE = '#9db58a'
PINE = '#3f5d4b'
LILAC = '#a59bbd'
SNOW = '#f4f1f5'
INK = '#2b2321'

_mats = {}


def mat(color, rough=0.55, metal=0.0, emit=None, strength=0.0, sheen=0.0):
    key = (color, rough, metal, emit, strength, sheen)
    if key in _mats:
        return _mats[key]
    m = bpy.data.materials.new(color)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = lin(color)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if sheen:
        b.inputs['Sheen Weight'].default_value = sheen
    if emit:
        b.inputs['Emission Color'].default_value = lin(emit)
        b.inputs['Emission Strength'].default_value = strength
    _mats[key] = m
    return m


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _mats.clear()
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    try:
        prefs.compute_device_type = 'METAL'
        prefs.get_devices()
        for d in prefs.devices:
            d.use = True
        scene.cycles.device = 'GPU'
    except Exception:
        scene.cycles.device = 'CPU'
    scene.cycles.samples = 96
    scene.cycles.use_denoising = True
    scene.render.film_transparent = True
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'
    scene.render.image_settings.file_format = 'WEBP'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.render.image_settings.quality = 84
    world = bpy.data.worlds.new('w')
    scene.world = world
    world.use_nodes = True
    return scene, world


def box(x0, x1, y0, y1, z0, z1, m, bevel=0.0, name='box'):
    bpy.ops.mesh.primitive_cube_add(size=1, location=((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2))
    o = bpy.context.active_object
    o.name = name
    o.scale = (x1 - x0, y1 - y0, z1 - z0)
    bpy.ops.object.transform_apply(scale=True)
    if bevel:
        mod = o.modifiers.new('b', 'BEVEL')
        mod.width = bevel
        mod.segments = 2
    o.data.materials.append(m)
    return o


def cyl(x, y, z0, z1, r, m, verts=24):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=z1 - z0, location=(x, y, (z0 + z1) / 2))
    o = bpy.context.active_object
    o.data.materials.append(m)
    return o


def sphere(x, y, z, r, m, seg=24):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=seg // 2, radius=r, location=(x, y, z))
    o = bpy.context.active_object
    bpy.ops.object.shade_smooth()
    o.data.materials.append(m)
    return o


def cone(x, y, z, r, h, m, verts=8):
    bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=r, depth=h, location=(x, y, z + h / 2))
    o = bpy.context.active_object
    o.data.materials.append(m)
    return o


def text(body, x, y, z, size, m, depth=0.02, align='CENTER', font=FUTURA, spacing=1.0):
    bpy.ops.object.text_add(location=(x, y, z), rotation=(math.pi / 2, 0, 0))
    o = bpy.context.active_object
    o.data.body = body
    try:
        o.data.font = bpy.data.fonts.load(font)
    except Exception:
        pass
    o.data.size = size
    o.data.extrude = depth
    o.data.align_x = align
    o.data.align_y = 'CENTER'
    o.data.space_character = spacing
    o.data.materials.append(m)
    return o


def tapered(x0, x1, y0, y1, z0, z1, inset, m):
    """A mansard roof: a box whose top is pulled in by `inset`."""
    o = box(x0, x1, y0, y1, z0, z1, m)
    for v in o.data.vertices:
        if v.co.z > (z0 + z1) / 2 - o.location.z:
            v.co.x *= 1 - 2 * inset / (x1 - x0)
            v.co.y *= 1 - 2 * inset / (y1 - y0)
    return o


def area(name, loc, target, energy, size, color='#ffffff'):
    l = bpy.data.lights.new(name, 'AREA')
    l.energy = energy
    l.size = size
    l.color = lin(color)[:3]
    o = bpy.data.objects.new(name, l)
    o.location = loc
    bpy.context.scene.collection.objects.link(o)
    t = bpy.data.objects.new(name + '_t', None)
    t.location = target
    bpy.context.scene.collection.objects.link(t)
    o.constraints.new('TRACK_TO').target = t
    return o


def render(scene, name, w, h):
    scene.render.resolution_x = w
    scene.render.resolution_y = h
    scene.render.filepath = os.path.join(OUT, f'{name}.webp')
    bpy.ops.render.render(write_still=True)
    print('wrote', name, w, h)


def want(name):
    return not ONLY or name in ONLY


# ═══ Curtain ═══════════════════════════════════════════════════════════
if want('curtain'):
    scene, world = reset()
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.02, 0.01, 0.01, 1)
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=220, y_segments=60, size=0.5)
    for v in bm.verts:
        u, t = v.co.x + 0.5, v.co.y + 0.5  # 0…1 across, bottom → top
        x = u * 6
        # Folds: deep and regular at the top where it's gathered, looser towards the hem.
        folds = math.sin(x * 4.6) * 0.32 + math.sin(x * 9.7 + 1.3) * 0.08
        sway = math.sin(x * 1.3 + t * 2) * 0.12 * (1 - t)
        v.co = (x - 3, folds * (0.75 + 0.25 * t) + sway, t * 10)
    o = bpy.data.objects.new('curtain', bpy.data.meshes.new('curtain'))
    bm.to_mesh(o.data)
    bm.free()
    scene.collection.objects.link(o)
    for p in o.data.polygons:
        p.use_smooth = True
    velvet = mat('#7a1426', 0.62, sheen=1.0)
    o.data.materials.append(velvet)
    # A gold fringe along the hem and a tie-back band of braid.
    gold = mat(GOLD, 0.32, 0.9)
    for i in range(46):
        x = -2.95 + i * 5.9 / 45
        y = math.sin((x + 3) * 4.6) * 0.32 * 0.75 + math.sin((x + 3) * 9.7 + 1.3) * 0.06 - 0.06
        cyl(x, y, -0.32, 0.12, 0.035, gold, 8)
        sphere(x, y, -0.36, 0.07, gold, 12)
    braid = bpy.data.objects.new('braid', bpy.data.curves.new('braid', 'CURVE'))
    braid.data.dimensions = '3D'
    braid.data.bevel_depth = 0.07
    sp = braid.data.splines.new('POLY')
    sp.points.add(239)
    for i, pt in enumerate(sp.points):
        x = -3 + i * 6 / 239
        pt.co = (x, math.sin((x + 3) * 4.6) * 0.32 * 0.75 + math.sin((x + 3) * 9.7 + 1.3) * 0.06 - 0.06, 0.16, 1)
    braid.data.materials.append(gold)
    scene.collection.objects.link(braid)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = 10.45
    cam.location = (0, -20, 4.8)
    cam.rotation_euler = (math.pi / 2, 0, 0)
    scene.collection.objects.link(cam)
    scene.camera = cam
    area('key', (-9, -5, 12), (0, 0, 5), 3400, 4, '#ffe7d1')
    area('rim', (8, -2, 4), (0, 0, 4), 900, 3, '#ff9fb3')
    render(scene, 'curtain', 680, 1200)

# ═══ Establishing shot: mountains, hill, hotel ════════════════════════
if want('mountains') or want('hill') or want('hotel'):
    scene, world = reset()
    bg = world.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = lin('#f6d9cf')
    bg.inputs['Strength'].default_value = 1.1

    layers = {'mountains': [], 'hill': [], 'hotel': []}

    # Mountains: faceted peaks with snow caps, far behind, symmetric about the hotel.
    for x, h, r, y in [(-34, 26, 15, 90), (34, 26, 15, 90), (-18, 34, 17, 105), (18, 34, 17, 105),
                       (0, 40, 19, 120), (-52, 20, 14, 85), (52, 20, 14, 85)]:
        m = cone(x, y, -6, r, h, mat(LILAC, 0.9), 7)
        m.rotation_euler.z = random.random()
        cap = cone(x, y, -6 + h * 0.62, r * 0.38 + 0.2, h * 0.38 + 0.05, mat(SNOW, 0.8), 7)
        cap.rotation_euler.z = m.rotation_euler.z
        layers['mountains'] += [m, cap]

    # The hill: a broad flattened dome, and rows of pines down both flanks, mirrored.
    bpy.ops.mesh.primitive_uv_sphere_add(segments=96, ring_count=48, radius=1, location=(0, 8, -24))
    hill = bpy.context.active_object
    hill.scale = (70, 34, 24)
    bpy.ops.object.shade_smooth()
    hill.data.materials.append(mat(SAGE, 0.95))
    layers['hill'].append(hill)
    for side in (-1, 1):
        for row in range(4):
            for k in range(6):
                x = side * (16 + k * 5.5 + row * 2.2)
                y = -6 + row * 6 + k * 1.2
                z = -0.25 - (abs(x) - 14) ** 2 / 130 - row * 0.3
                tr = cone(x, y, z, 1.5 + random.random() * 0.4, 6 + random.random() * 2.5, mat(PINE, 0.85), 10)
                layers['hill'].append(tr)

    # The hotel: a central block with a cupola, two wings, pink with cream trim and a plum roof.
    def facade(x0, x1, floors, z_top, cols, y_front):
        objs = [box(x0, x1, y_front, 4, 0, z_top, mat(PINK, 0.7), 0.04)]
        objs.append(box(x0 - 0.25, x1 + 0.25, y_front - 0.25, 4.25, z_top - 0.1, z_top + 0.35, mat(CREAM, 0.5), 0.03))
        objs.append(box(x0 - 0.15, x1 + 0.15, y_front - 0.15, 4.1, 0, 0.9, mat(PINK_DEEP, 0.7)))
        step = (x1 - x0) / cols
        for f in range(floors):
            z = 1.8 + f * ((z_top - 2.4) / floors)
            objs.append(box(x0 - 0.1, x1 + 0.1, y_front - 0.12, y_front, z - 0.35, z - 0.25, mat(CREAM, 0.5)))
            for c in range(cols):
                cx = x0 + step * (c + 0.5)
                if f == 0 and abs(cx) < 1.6:
                    continue  # the entrance
                lit = random.random() < 0.45
                glass = mat('#3b3046', 0.2, 0, '#ffcf8a', 2.2) if lit else mat('#3b3046', 0.25)
                objs.append(box(cx - 0.42, cx + 0.42, y_front - 0.02, y_front + 0.2, z, z + 1.45, glass))
                objs.append(box(cx - 0.55, cx + 0.55, y_front - 0.1, y_front, z - 0.12, z, mat(CREAM, 0.5)))
                objs.append(box(cx - 0.55, cx + 0.55, y_front - 0.1, y_front, z + 1.45, z + 1.62, mat(CREAM, 0.5)))
        return objs

    hotel = []
    hotel += facade(-6, 6, 5, 13, 7, -4)
    hotel += facade(-15, -6, 3, 8.5, 5, -2.5)
    hotel += facade(6, 15, 3, 8.5, 5, -2.5)
    hotel.append(tapered(-6.2, 6.2, -4.2, 4.2, 13.35, 16, 1.4, mat(PLUM, 0.6)))
    hotel.append(tapered(-15.2, -5.8, -2.7, 4.2, 8.85, 10.8, 1.0, mat(PLUM, 0.6)))
    hotel.append(tapered(5.8, 15.2, -2.7, 4.2, 8.85, 10.8, 1.0, mat(PLUM, 0.6)))
    hotel.append(cyl(0, 0, 16, 18, 1.6, mat(CREAM, 0.5), 32))
    dome = sphere(0, 0, 18, 1.75, mat(PLUM, 0.45), 32)
    dome.scale.z = 0.9
    hotel.append(dome)
    hotel.append(cyl(0, 0, 19.5, 21, 0.06, mat(GOLD, 0.3, 1.0), 8))
    hotel.append(sphere(0, 0, 21, 0.22, mat(GOLD, 0.3, 1.0), 16))
    for x in (-3, 3):  # dormers
        hotel.append(box(x - 0.7, x + 0.7, -3.7, -2.6, 13.8, 15.1, mat(CREAM, 0.5)))
        hotel.append(box(x - 0.45, x + 0.45, -3.75, -3.6, 14, 14.9, mat('#3b3046', 0.2, 0, '#ffcf8a', 2.5)))
    # The entrance: doors, a plum awning, steps, and the name in gold on the roof's edge.
    hotel.append(box(-1.3, 1.3, -4.05, -3.9, 0.9, 3.9, mat('#4a2a35', 0.4)))
    hotel.append(box(-0.05, 0.05, -4.1, -4.0, 0.9, 3.9, mat(GOLD, 0.3, 1.0)))
    awning = box(-2.1, 2.1, -5.6, -4.0, 4.0, 4.25, mat(PLUM, 0.6))
    awning.rotation_euler.x = -0.22
    hotel.append(awning)
    for s in range(3):
        hotel.append(box(-2.4 + s * 0.3, 2.4 - s * 0.3, -5.4 + s * 0.45, -4, 0.3 * s - 0.3, 0.3 * s, mat(CREAM, 0.6)))
    hotel.append(text('HOTEL AMARIT', 0, -4.45, 12.15, 1.05, mat(GOLD, 0.3, 1.0), 0.08, spacing=1.15))
    for s in (-1, 1):
        x = s * 10.5
        hotel.append(cyl(x, 0.6, 10.2, 13.6, 0.05, mat(GOLD, 0.3, 1.0), 8))
        flag = box(x, x + s * 1.5, 0.58, 0.62, 12.6, 13.5, mat(RED, 0.7))
        hotel.append(flag)
        for k in range(2):
            lx = s * (3.0 + k * 0.01)
            hotel.append(cyl(lx, -5.5, -0.3, 2.6, 0.06, mat(INK, 0.4, 0.6), 10))
            hotel.append(sphere(lx, -5.5, 2.75, 0.24, mat('#fff4dc', 0.3, 0, '#ffd59a', 6), 16))
        for k in range(10):  # balustrade on the wing roofline
            bx = s * (6.6 + k * 0.85)
            hotel.append(cyl(bx, -2.65, 8.5, 9.0, 0.09, mat(CREAM, 0.5), 10))
        # Quoins up the corners of the central block.
        for k in range(10):
            z = 0.9 + k * 1.22
            hotel.append(box(s * 6 - 0.3, s * 6 + 0.3, -4.12, -3.9, z, z + 0.55, mat(CREAM, 0.5)))
    layers['hotel'] = hotel

    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.lens = 40
    cam.location = (0, -62, 7.5)
    cam.rotation_euler = (math.radians(88), 0, 0)
    scene.collection.objects.link(cam)
    scene.camera = cam
    sun = bpy.data.lights.new('sun', 'SUN')
    sun.energy = 3.6
    sun.color = lin('#fff0dc')[:3]
    sun.angle = math.radians(8)
    so = bpy.data.objects.new('sun', sun)
    so.rotation_euler = (math.radians(55), math.radians(-25), math.radians(-30))
    scene.collection.objects.link(so)

    everything = [o for objs in layers.values() for o in objs]
    for name, objs in layers.items():
        if not want(name):
            continue
        for o in everything:
            o.hide_render = o not in objs
            # Shadows still fall from the hidden layers onto this one (the hill onto the hotel's
            # base, the hotel onto the hill): keep them as shadow-only holdouts.
        render(scene, name, 2400, 1350)

# ═══ Cross-section: four floors around the lift ═══════════════════════
FLOOR = 5.0
BASE = 1.4
ROOMS = [
    # (wall, wainscot, carpet, sign)
    ('#e8a9b6', '#b9566f', '#9e2b3a', 'THE SKETCH'),
    ('#bfdccb', '#5f8f78', '#2f5d55', 'THE STRUCTURE'),
    ('#f2dea0', '#c49a3c', '#7d5a26', 'THE CODE'),
    ('#c9b6dc', '#6f4a7c', '#3f2a52', 'THE SHIP'),
]

if want('floors'):
    scene, world = reset()
    scene.cycles.samples = 64
    world.node_tree.nodes['Background'].inputs['Color'].default_value = lin('#3a2c33')
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.4
    gold = mat(GOLD, 0.28, 1.0)
    cream = mat(CREAM, 0.5)
    RW = 6.6  # half the rooms' width
    for i, (wall, wains, carpet, sign) in enumerate(ROOMS):
        z = BASE + i * FLOOR
        box(-RW, RW, 1.4, 1.7, z, z + FLOOR, mat(wall, 0.8))  # back wall
        for k in range(-14, 15):  # wallpaper stripes
            x = k * 0.46
            box(x - 0.07, x + 0.07, 1.36, 1.4, z + 1.37, z + FLOOR - 0.55, mat(wains, 0.8))
        box(-RW, RW, 1.3, 1.4, z, z + 1.25, mat(wains, 0.6))  # wainscot
        box(-RW, RW, 1.2, 1.4, z + 1.25, z + 1.37, cream)
        box(-RW, RW, 1.1, 1.4, z + FLOOR - 0.55, z + FLOOR - 0.35, cream)  # crown moulding
        for x in (-5.4, -2.6, 2.6, 5.4):  # pilasters
            box(x - 0.15, x + 0.15, 1.15, 1.4, z, z + FLOOR - 0.55, cream, 0.02)
        box(-RW - 0.2, RW + 0.2, -1.8, 1.7, z - 0.4, z, cream)  # floor slab
        box(-RW + 0.8, RW - 0.8, -1.2, 1.2, z, z + 0.03, mat(carpet, 0.9))  # carpet
        # The lift: a dark shaft between brass jambs (the car rides in front, on the page), a dial,
        # and the floor's sign.
        box(-2.1, 2.1, 1.0, 1.4, z, z + 3.3, mat('#1d1519', 0.6))
        for x in (-2.2, 2.2):
            box(x - 0.1, x + 0.1, 0.9, 1.3, z, z + 3.3, gold, 0.02)
        box(-2.3, 2.3, 0.9, 1.3, z + 3.3, z + 3.48, gold, 0.02)
        dial = cyl(0, 0, 0, 0.1, 0.3, gold, 48)
        dial.rotation_euler.x = math.pi / 2
        dial.location = (-1.9, 1.0, z + 3.85)
        box(-1.5, 1.5, 1.05, 1.3, z + 3.68, z + 4.05, mat(INK, 0.5))
        text(sign, 0, 1.02, z + 3.865, 0.24, gold, 0.01, spacing=1.25)
        # Chandeliers, mirrored.
        for x in (-4.0, 4.0):
            cyl(x, 0, z + FLOOR - 0.9, z + FLOOR - 0.4, 0.02, gold, 6)
            bpy.ops.mesh.primitive_torus_add(major_radius=0.42, minor_radius=0.035, location=(x, 0, z + FLOOR - 0.95))
            bpy.context.active_object.data.materials.append(gold)
            for k in range(8):
                a = k * math.pi / 4
                sphere(x + math.cos(a) * 0.42, math.sin(a) * 0.42, z + FLOOR - 0.85, 0.06, mat('#fff1d6', 0.3, 0, '#ffd9a0', 18), 10)
        # Each room's furniture, mirrored either side of the lift.
        for s in (-1, 1):
            if i == 0:  # lobby: reception desks, palms
                box(s * 2.9, s * 4.9, -0.6, 0.4, z, z + 1.05, mat('#7a3b2c', 0.45), 0.03)
                box(s * 2.85, s * 4.95, -0.65, 0.45, z + 1.05, z + 1.12, gold)
                sphere(s * 3.3, -0.3, z + 1.18, 0.07, gold, 12)  # the bell
                cyl(s * 5.9, 0, z, z + 0.6, 0.28, mat('#e9d9c3', 0.6))
                for k in range(7):
                    leaf = cone(s * 5.9, 0, z + 0.6, 0.08, 1.2, mat(PINE, 0.8), 6)
                    leaf.rotation_euler = (math.cos(k * 0.9) * 0.7, math.sin(k * 1.7) * 0.7, 0)
            elif i == 1:  # drafting room: tilted boards on trestles, lamps
                for x in (3.3, 5.1):
                    xx = s * x
                    box(xx - 0.5, xx + 0.5, -0.5, 0.3, z + 1.1, z + 1.16, mat('#f4efe4', 0.6)).rotation_euler.x = -0.5
                    box(xx - 0.45, xx - 0.38, -0.1, 0.0, z, z + 1.1, mat('#6b4b35', 0.5))
                    box(xx + 0.38, xx + 0.45, -0.1, 0.0, z, z + 1.1, mat('#6b4b35', 0.5))
                    cyl(xx, 0.25, z + 1.1, z + 1.9, 0.02, gold, 6)
                    cone(xx, 0.25, z + 1.75, 0.18, 0.2, mat('#2f5d55', 0.4), 16)
            elif i == 2:  # telegraph room: desks with typewriters
                for x in (3.4, 5.1):
                    xx = s * x
                    box(xx - 0.65, xx + 0.65, -0.5, 0.3, z + 0.85, z + 0.95, mat('#6b4b35', 0.45), 0.02)
                    for lx in (-0.55, 0.55):
                        box(xx + lx - 0.04, xx + lx + 0.04, -0.4, 0.2, z, z + 0.85, mat('#6b4b35', 0.5))
                    box(xx - 0.3, xx + 0.3, -0.35, 0.05, z + 0.95, z + 1.2, mat(INK, 0.35), 0.03)
                    box(xx - 0.28, xx + 0.28, -0.05, 0.02, z + 1.15, z + 1.45, mat('#f7f1e1', 0.7))
            else:  # ballroom: arched windows onto the night, little round tables
                for x in (3.4, 5.2):
                    xx = s * x
                    box(xx - 0.5, xx + 0.5, 1.33, 1.42, z + 1.0, z + 3.4, mat('#2a2347', 0.2, 0, '#5d6bb0', 0.8))
                    win = cyl(0, 0, 0, 0.09, 0.5, mat('#2a2347', 0.2, 0, '#5d6bb0', 0.8), 32)
                    win.rotation_euler.x = math.pi / 2
                    win.location = (xx, 1.38, z + 3.4)
                    cyl(xx, -0.4, z, z + 0.7, 0.05, gold, 8)
                    cyl(xx, -0.4, z + 0.7, z + 0.74, 0.35, mat(CREAM, 0.4), 24)
    # The building in section: pink outer walls, the foundation, and the roof above the ballroom.
    top = BASE + 4 * FLOOR
    for s in (-1, 1):
        box(s * RW, s * (RW + 0.6), -1.8, 1.7, 0, top, mat(PINK, 0.7))
    box(-RW - 0.6, RW + 0.6, -1.8, 1.7, 0, BASE - 0.4, mat(PINK_DEEP, 0.7))
    box(-RW - 0.8, RW + 0.8, -1.9, 1.8, top - 0.1, top + 0.3, cream)
    tapered(-RW - 0.6, RW + 0.6, -1.8, 1.7, top + 0.3, top + 2.6, 1.5, mat(PLUM, 0.6))

    WIDTH = 14.4
    H = top + 3.0
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = H
    cam.location = (0, -30, H / 2)
    cam.rotation_euler = (math.pi / 2, 0, 0)
    scene.collection.objects.link(cam)
    scene.camera = cam
    area('key', (-7, -14, H * 0.75), (0, 0, H / 2), 11000, 16, '#fff0de')
    area('fill', (9, -12, H * 0.3), (0, 0, H / 2), 3600, 14, '#ffd7e0')
    w = 2000
    render(scene, 'floors', w, round(w * H / WIDTH))
    print('floors: width', WIDTH, 'height', H, 'base', BASE, 'floor', FLOOR)

# ═══ The lift car: a brass frame (the browser rides inside it) ════════
if want('lift'):
    scene, world = reset()
    world.node_tree.nodes['Background'].inputs['Color'].default_value = lin('#3a2c33')
    gold = mat(GOLD, 0.25, 1.0)
    W, H = 4.2, 3.3
    box(-W / 2, W / 2, 0, 0.15, -0.12, 0.0, gold, 0.02)  # sill
    box(-W / 2, W / 2, 0, 0.15, H, H + 0.14, gold, 0.02)  # head
    for s in (-1, 1):
        box(s * W / 2 - 0.07, s * W / 2 + 0.07, 0, 0.15, -0.12, H + 0.14, gold, 0.02)
    # No crest: each floor's sign sits just above the car.
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = W + 0.4
    cam.location = (0, -20, (H + 0.8) / 2 - 0.12)
    cam.rotation_euler = (math.pi / 2, 0, 0)
    scene.collection.objects.link(cam)
    scene.camera = cam
    area('key', (-3, -8, H + 2), (0, 0, H / 2), 1500, 5, '#fff0de')
    area('rim', (4, -3, 1), (0, 0, H / 2), 600, 3, '#ffd7e0')
    render(scene, 'lift', 1200, round(1200 * (H + 0.8 + 0.04) / (W + 0.4)))
