"""
Renders the studio matcaps the Process browser is lit with (gl/browser.ts).

Run headless from the repo root:
  /Applications/Blender.app/Contents/MacOS/Blender -b -P scripts/blender/matcaps.py

Writes public/3d/process-matcap.png: lighting captured on spheres, packed into one texture.
"""
import math
import os

import bpy
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))

# ── Matcaps: studio lighting captured on spheres, packed into one texture ──
# R: diffuse light (white, fully rough); G: glossy reflections (black, roughness 0.12);
# B: satin reflections (black, roughness 0.45). The page tints R by each part's colour and adds
# G or B on top, so the live card reads as rendered while staying theme-coloured.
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
