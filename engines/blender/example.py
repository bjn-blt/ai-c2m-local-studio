"""Create a scene with Blender Python; the studio performs the selected export."""

import math

import bpy
from mathutils import Vector

bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete(use_global=False)

scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 24
scene.render.resolution_x = 640
scene.render.resolution_y = 360
scene.render.resolution_percentage = 100
scene.world.color = (0.015, 0.015, 0.015)
scene.render.fps = 24
scene.frame_start = 1
scene.frame_end = 48

material = bpy.data.materials.new("Porcelain")
material.diffuse_color = (0.86, 0.86, 0.86, 1)
bpy.ops.mesh.primitive_torus_add(major_radius=1.35, minor_radius=0.38, location=(0, 0, 1.45))
sculpture = bpy.context.object
sculpture.data.materials.append(material)
sculpture.rotation_euler = (math.radians(65), 0, 0)
sculpture.keyframe_insert(data_path="rotation_euler", frame=1)
sculpture.rotation_euler.z = math.tau
sculpture.keyframe_insert(data_path="rotation_euler", frame=48)
for polygon in sculpture.data.polygons:
    polygon.use_smooth = True

ground = bpy.data.materials.new("Charcoal")
ground.diffuse_color = (0.025, 0.025, 0.025, 1)
bpy.ops.mesh.primitive_plane_add(size=200)
bpy.context.object.data.materials.append(ground)

for location, energy, size in [((3, -4, 6), 900, 5), ((-4, 0, 4), 700, 4)]:
    bpy.ops.object.light_add(type="AREA", location=location)
    light = bpy.context.object
    light.data.energy = energy
    light.data.shape = "DISK"
    light.data.size = size
    light.rotation_euler = (Vector((0, 0, 1)) - light.location).to_track_quat("-Z", "Y").to_euler()

bpy.ops.object.camera_add(location=(5.5, -7.5, 4.5))
camera = bpy.context.object
camera.rotation_euler = (Vector((0, 0, 1.3)) - camera.location).to_track_quat("-Z", "Y").to_euler()
camera.data.type = "ORTHO"
camera.data.ortho_scale = 6.8
scene.camera = camera
scene.frame_set(1)
