"""
Builds the Process section's 3D card in Blender and exports it.

Run headless from the repo root:
  /Applications/Blender.app/Contents/MacOS/Blender -b -P scripts/blender/process_card.py

Outputs:
  public/3d/process-card.glb   the parts, with baked ambient occlusion in COLOR_0
  src/assets/process/card.webp a still of the finished card (reduced-motion / no-WebGL fallback)

Every part is its own object, with its origin at its own centre, so the page can explode
and reassemble them. The card stands upright facing Blender -Y, which the glTF exporter turns
into +Z: towards the camera.
"""
import math
import os
import sys

import bpy
import bmesh

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
GLB = os.path.join(ROOT, 'public', '3d', 'process-card.glb')
STILL = os.path.join(ROOT, 'src', 'assets', 'process', 'card.webp')

# ── Scene ─────────────────────────────────────────────────────────────
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

def rounded_box(name, w, h, d, radius, segments=5, front=0.0):
    """A box w (x) × h (z) × d (y), corners rounded in the card's plane, centred at its origin.
    `front` pushes it forward (towards -y), stacking it on the card face."""
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= w
        v.co.y *= d
        v.co.z *= h
    # Round only the four edges that run front-to-back (the card's corners).
    corners = [e for e in bm.edges if abs(e.verts[0].co.y - e.verts[1].co.y) > d * 0.5]
    bmesh.ops.bevel(
        bm,
        geom=corners,
        offset=min(radius, w / 2 - 1e-3, h / 2 - 1e-3),
        segments=segments,
        affect='EDGES',
        profile=0.5,
    )
    bm.to_mesh(mesh)
    bm.free()
    obj.location = (0, -front, 0)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    soft = obj.modifiers.new('soft', 'BEVEL')
    soft.width = min(d * 0.3, 0.012)
    soft.segments = 2
    bpy.ops.object.modifier_apply(modifier='soft')
    obj.select_set(False)
    return obj

def place(obj, x, z):
    obj.location.x = x
    obj.location.z = z
    return obj

# Card: 1.6 wide, 2.0 tall. Front face at y = -0.04.
W, H, D = 1.6, 2.0, 0.08
FACE = D / 2

parts = []
parts.append(rounded_box('base', W, H, D, 0.14))
thumb = place(rounded_box('thumb', 1.36, 0.86, 0.03, 0.06, front=FACE + 0.015), 0, 0.44)
title = place(rounded_box('title', 1.0, 0.13, 0.03, 0.06, front=FACE + 0.015), -0.18, -0.19)
line1 = place(rounded_box('line1', 1.2, 0.055, 0.02, 0.027, front=FACE + 0.01), -0.08, -0.38)
line2 = place(rounded_box('line2', 0.86, 0.055, 0.02, 0.027, front=FACE + 0.01), -0.25, -0.5)
button = place(rounded_box('button', 0.52, 0.17, 0.05, 0.085, front=FACE + 0.025), -0.42, -0.74)
parts += [thumb, title, line1, line2, button]

# Browser window for the launch: a frame with a top bar and three dots, wider than the card.
BW, BH = 2.7, 2.55
frame = rounded_box('browser', BW, BH, 0.05, 0.16)
frame.location = (0, 0.32, 0.05)
cut = rounded_box('browser_cut', BW - 0.16, BH - 0.42, 0.4, 0.08)
cut.location = (0, 0.32, -0.1)
boolean = frame.modifiers.new('window', 'BOOLEAN')
boolean.object = cut
boolean.operation = 'DIFFERENCE'
bpy.context.view_layer.objects.active = frame
frame.select_set(True)
bpy.ops.object.modifier_apply(modifier='window')
frame.select_set(False)
bpy.data.objects.remove(cut)
parts.append(frame)
for i in range(3):
    bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.045, depth=0.03, rotation=(math.pi / 2, 0, 0))
    dot = bpy.context.active_object
    dot.name = f'browser_dot{i + 1}'
    dot.location = (-BW / 2 + 0.2 + i * 0.14, 0.32 - 0.04, 0.05 + BH / 2 - 0.105)
    parts.append(dot)

# Every part's origin at its own geometric centre (the page explodes them from there).
for obj in parts:
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.origin_set(type='ORIGIN_GEOMETRY', center='BOUNDS')
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(35))

# ── Bake ambient occlusion into a colour attribute ────────────────────
# Subdivide flat faces first so the vertex AO has enough samples to read as soft contact shadow.
for obj in parts:
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    long_edges = [e for e in bm.edges if e.calc_length() > 0.12]
    bmesh.ops.subdivide_edges(bm, edges=long_edges, cuts=3, use_grid_fill=True)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.color_attributes.new('ao', 'FLOAT_COLOR', 'POINT')
    obj.data.color_attributes.active_color_name = 'ao'

scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 64
world = bpy.data.worlds.new('world')
scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (1, 1, 1, 1)
scene.render.bake.target = 'VERTEX_COLORS'
for obj in parts:
    mat = bpy.data.materials.new(obj.name)
    obj.data.materials.append(mat)
# The browser frame sits behind the card, so bake with everything in place: the card shadows it.
bpy.ops.object.select_all(action='DESELECT')
for obj in parts:
    obj.select_set(True)
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.bake(type='AO')
print('baked AO into', len(parts), 'parts')

# ── Export ────────────────────────────────────────────────────────────
os.makedirs(os.path.dirname(GLB), exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=GLB,
    export_format='GLB',
    use_selection=True,
    export_yup=True,
    export_apply=True,
    export_normals=True,
    export_texcoords=False,
    export_materials='NONE',
    export_vertex_color='ACTIVE',
    export_all_vertex_colors=False,
)
print('wrote', GLB, os.path.getsize(GLB), 'bytes')

# ── Fallback still: the finished card, three-quarter view ─────────────
for obj in parts:
    if obj.name.startswith('browser'):
        obj.hide_render = True
ink = (0.95, 0.94, 0.91, 1)
accent = (0.66, 1.0, 0.05, 1)
dark = (0.04, 0.04, 0.045, 1)
def flat(obj, color, rough=0.35):
    mat = obj.data.materials[0]
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = color
    bsdf.inputs['Roughness'].default_value = rough
flat(parts[0], ink)
flat(thumb, accent, 0.5)
for p in (title, line1, line2):
    flat(p, dark, 0.6)
flat(button, dark, 0.3)

cam_data = bpy.data.cameras.new('cam')
cam_data.lens = 70
cam = bpy.data.objects.new('cam', cam_data)
scene.collection.objects.link(cam)
cam.location = (1.9, -4.6, 0.8)
target = bpy.data.objects.new('target', None)
scene.collection.objects.link(target)
track = cam.constraints.new('TRACK_TO')
track.target = target
scene.camera = cam
key = bpy.data.lights.new('key', 'AREA')
key.energy = 600
key.size = 4
key_obj = bpy.data.objects.new('key', key)
key_obj.location = (-3, -4, 4)
key_obj.constraints.new('TRACK_TO').target = target
scene.collection.objects.link(key_obj)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.35
scene.render.film_transparent = True
scene.render.resolution_x = 1000
scene.render.resolution_y = 1000
scene.cycles.samples = 96
scene.render.image_settings.file_format = 'WEBP'
scene.render.image_settings.color_mode = 'RGBA'
scene.render.image_settings.quality = 82
os.makedirs(os.path.dirname(STILL), exist_ok=True)
scene.render.filepath = STILL
bpy.ops.render.render(write_still=True)
print('wrote', STILL)

# ── Matcaps: studio lighting captured on spheres, packed into one texture ──
# R: diffuse light (white, fully rough); G: glossy reflections (black, roughness 0.12);
# B: satin reflections (black, roughness 0.45). The page tints R by each part's colour and adds
# G or B on top, so the live card reads as rendered while staying theme-coloured.
import numpy as np

MATCAP = os.path.join(ROOT, 'public', '3d', 'process-matcap.png')
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 128
scene.render.resolution_x = scene.render.resolution_y = 256
scene.render.film_transparent = False
scene.view_settings.view_transform = 'Standard'
world = bpy.data.worlds.new('studio')
scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.05, 0.05, 0.055, 1)

bpy.ops.mesh.primitive_uv_sphere_add(segments=96, ring_count=48, radius=1)
ball = bpy.context.active_object
bpy.ops.object.shade_smooth()

cam_data = bpy.data.cameras.new('cam')
cam_data.type = 'ORTHO'
cam_data.ortho_scale = 2.0
cam = bpy.data.objects.new('cam', cam_data)
cam.location = (0, -5, 0)
cam.rotation_euler = (math.pi / 2, 0, 0)
scene.collection.objects.link(cam)
scene.camera = cam

def area(name, loc, size, energy, shape='RECTANGLE', size_y=None):
    light = bpy.data.lights.new(name, 'AREA')
    light.shape = shape
    light.size = size
    if size_y:
        light.size_y = size_y
    light.energy = energy
    obj = bpy.data.objects.new(name, light)
    obj.location = loc
    scene.collection.objects.link(obj)
    obj.constraints.new('TRACK_TO').target = ball
    return obj

area('key', (-2.2, -2.6, 2.6), 2.2, 420)                       # big soft box, top left
area('strip', (2.6, -1.2, 0.6), 0.35, 260, 'RECTANGLE', 3.0)  # tall strip: a crisp edge highlight
area('rim', (1.2, 2.5, 1.8), 1.5, 300)                         # behind, for the silhouette
area('fill', (0.5, -3.0, -2.2), 3.0, 70)                       # low fill so shadows aren't dead

def render_ball(color, rough, spec):
    mat = bpy.data.materials.new('m')
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = color
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Specular IOR Level'].default_value = spec
    ball.data.materials.clear()
    ball.data.materials.append(mat)
    path = os.path.join(bpy.app.tempdir, f'matcap_{len(bpy.data.materials)}.png')
    scene.render.image_settings.file_format = 'PNG'
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(path)
    px = np.array(img.pixels[:], dtype=np.float32).reshape(256, 256, 4)
    return px[..., :3].max(axis=2)

diffuse = render_ball((1, 1, 1, 1), 1.0, 0.0)
glossy = render_ball((0, 0, 0, 1), 0.12, 0.9)
satin = render_ball((0, 0, 0, 1), 0.45, 0.7)
packed = np.stack([diffuse, glossy, satin, np.ones_like(diffuse)], axis=2).clip(0, 1)
out = bpy.data.images.new('matcap', 256, 256, alpha=True)
out.pixels = packed.ravel()
out.filepath_raw = MATCAP
out.file_format = 'PNG'
out.save()
print('wrote', MATCAP, os.path.getsize(MATCAP), 'bytes')
