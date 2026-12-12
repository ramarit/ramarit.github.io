"""
Builds the Process section's 3D browser window in Blender and exports it.

Run headless from the repo root:
  /Applications/Blender.app/Contents/MacOS/Blender -b -P scripts/blender/process_browser.py

Outputs:
  public/3d/process-browser.glb   the parts, with baked ambient occlusion in COLOR_0
  src/assets/process/browser.webp a still of the finished window (reduced-motion / no-WebGL)

A browser window as an object: a rounded slab whose face the page textures (the code editor,
then a screenshot of the site in real browser chrome), with the page's layout blocked out on
it as separate parts (nav, headline, subline, image, three work cards) and the window's own
controls (three buttons, an address bar). Every part's origin is at its own centre, so the page
can pull the layers apart and put them back. It faces Blender -Y, which the glTF exporter turns
into +Z: towards the camera. (The matcaps that light it come from process_card.py.)
"""
import math
import os

import bpy
import bmesh

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
GLB = os.path.join(ROOT, 'public', '3d', 'process-browser.glb')
STILL = os.path.join(ROOT, 'src', 'assets', 'process', 'browser.webp')
SHOT = os.path.join(ROOT, 'public', '3d', 'process-site.jpg')

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def rounded_box(name, w, h, d, radius, segments=6):
    """w (x) × h (z) × d (y), centred, corners rounded where they face the viewer."""
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= w
        v.co.y *= d
        v.co.z *= h
    corners = [e for e in bm.edges if abs(e.verts[0].co.y - e.verts[1].co.y) > d * 0.5]
    bmesh.ops.bevel(bm, geom=corners, offset=min(radius, w / 2 - 1e-3, h / 2 - 1e-3), segments=segments,
                    affect='EDGES', profile=0.5)
    bm.to_mesh(mesh)
    bm.free()
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    soft = obj.modifiers.new('soft', 'BEVEL')
    soft.width = min(d * 0.3, 0.012)
    soft.segments = 2
    bpy.ops.object.modifier_apply(modifier='soft')
    obj.select_set(False)
    return obj


# The window: 3.2 × 2.2, its face at y = -D/2. The top 0.3 is the browser's toolbar.
W, H, D = 3.2, 2.2, 0.07
FACE = D / 2
BAR = 0.3
TOP = H / 2


def on_face(name, w, h, x, z, d=0.03, radius=None):
    """A block standing proud of the window's face, (x, z) its centre from the window's centre."""
    obj = rounded_box(name, w, h, d, radius if radius is not None else min(w, h) * 0.18)
    obj.location = (x, -FACE - d / 2, z)
    return obj


parts = [rounded_box('window', W, H, D, 0.13)]

# Window controls and the address bar, in the toolbar.
for i in range(3):
    bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.042, depth=0.025, rotation=(math.pi / 2, 0, 0))
    dot = bpy.context.active_object
    dot.name = f'dot{i + 1}'
    dot.location = (-W / 2 + 0.18 + i * 0.13, -FACE - 0.0125, TOP - BAR / 2)
    parts.append(dot)
parts.append(on_face('address', 1.5, 0.15, 0.15, TOP - BAR / 2, 0.02, 0.075))

# The page, blocked out: nav, headline (two lines), subline, an image, three work cards.
PAGE_TOP = TOP - BAR
parts.append(on_face('nav', 2.9, 0.09, 0, PAGE_TOP - 0.13, 0.02, 0.045))
parts.append(on_face('headline', 1.55, 0.34, -0.6, PAGE_TOP - 0.52, 0.04, 0.04))
parts.append(on_face('subline', 1.2, 0.07, -0.77, PAGE_TOP - 0.84, 0.02, 0.035))
parts.append(on_face('image', 1.12, 0.72, 0.84, PAGE_TOP - 0.6, 0.05, 0.06))
for i, x in enumerate((-1.0, 0.0, 1.0)):
    parts.append(on_face(f'card{i + 1}', 0.9, 0.5, x, PAGE_TOP - 1.37, 0.045, 0.06))

for obj in parts:
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.origin_set(type='ORIGIN_GEOMETRY', center='BOUNDS')
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(35))

# ── Bake ambient occlusion into a colour attribute ──
for obj in parts:
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    long_edges = [e for e in bm.edges if e.calc_length() > 0.14]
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
    obj.data.materials.append(bpy.data.materials.new(obj.name))
bpy.ops.object.select_all(action='DESELECT')
for obj in parts:
    obj.select_set(True)
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.bake(type='AO')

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

# ── Fallback still: the finished window, the site on its face, three-quarter view ──
for obj in parts[1:]:
    obj.hide_render = obj.name not in ('dot1', 'dot2', 'dot3')

win = parts[0]
mat = bpy.data.materials.new('window_still')
win.data.materials.clear()
win.data.materials.append(mat)
mat.use_nodes = True
nodes = mat.node_tree.nodes
bsdf = nodes['Principled BSDF']
bsdf.inputs['Base Color'].default_value = (0.93, 0.93, 0.94, 1)
bsdf.inputs['Roughness'].default_value = 0.3
if os.path.exists(SHOT):
    # Project the screenshot onto the face (front-facing box projection from the object's bounds).
    tex = nodes.new('ShaderNodeTexImage')
    tex.image = bpy.data.images.load(SHOT)
    tex.extension = 'CLIP'
    coord = nodes.new('ShaderNodeTexCoord')
    mapping = nodes.new('ShaderNodeMapping')
    # Generated coords run 0…1 over the bounds; the page sits under the toolbar.
    mapping.inputs['Location'].default_value = (0, 0, 0)
    mat.node_tree.links.new(coord.outputs['Generated'], mapping.inputs['Vector'])
    sep = nodes.new('ShaderNodeSeparateXYZ')
    comb = nodes.new('ShaderNodeCombineXYZ')
    mat.node_tree.links.new(mapping.outputs['Vector'], sep.inputs['Vector'])
    mat.node_tree.links.new(sep.outputs['X'], comb.inputs['X'])
    scale = nodes.new('ShaderNodeMath')
    scale.operation = 'MULTIPLY'
    scale.inputs[1].default_value = H / (H - BAR)
    mat.node_tree.links.new(sep.outputs['Z'], scale.inputs[0])
    mat.node_tree.links.new(scale.outputs['Value'], comb.inputs['Y'])
    mat.node_tree.links.new(comb.outputs['Vector'], tex.inputs['Vector'])
    mix = nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    mat.node_tree.links.new(tex.outputs['Alpha'], mix.inputs['Factor'])
    mix.inputs['A'].default_value = (0.93, 0.93, 0.94, 1)
    mat.node_tree.links.new(tex.outputs['Color'], mix.inputs['B'])
    mat.node_tree.links.new(mix.outputs['Result'], bsdf.inputs['Base Color'])

for i, color in enumerate(((1, 0.37, 0.34, 1), (1, 0.75, 0.2, 1), (0.16, 0.78, 0.25, 1))):
    m = bpy.data.materials.new(f'dot{i}')
    m.use_nodes = True
    m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = color
    obj = bpy.data.objects[f'dot{i + 1}']
    obj.data.materials.clear()
    obj.data.materials.append(m)

cam_data = bpy.data.cameras.new('cam')
cam_data.lens = 60
cam = bpy.data.objects.new('cam', cam_data)
scene.collection.objects.link(cam)
cam.location = (2.6, -7.2, 1.0)
target = bpy.data.objects.new('target', None)
scene.collection.objects.link(target)
cam.constraints.new('TRACK_TO').target = target
scene.camera = cam

def light(name, loc, color, energy, size=2.0):
    data = bpy.data.lights.new(name, 'AREA')
    data.color = color
    data.energy = energy
    data.size = size
    obj = bpy.data.objects.new(name, data)
    obj.location = loc
    obj.constraints.new('TRACK_TO').target = target
    scene.collection.objects.link(obj)

light('key', (-2.5, -5.0, 3.5), (1, 1, 1), 500, 4.0)
light('magenta', (-4.0, 1.0, 1.0), (1.0, 0.15, 0.6), 500, 1.5)
light('cyan', (4.0, 1.0, 0.5), (0.1, 0.8, 1.0), 400, 1.5)
world.node_tree.nodes['Background'].inputs['Color'].default_value = (1, 1, 1, 1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.25
scene.render.film_transparent = True
scene.view_settings.view_transform = 'Standard'
scene.render.resolution_x = 1200
scene.render.resolution_y = 900
scene.cycles.samples = 128
scene.render.image_settings.file_format = 'WEBP'
scene.render.image_settings.color_mode = 'RGBA'
scene.render.image_settings.quality = 84
scene.render.filepath = STILL
bpy.ops.render.render(write_still=True)
print('wrote', STILL)
