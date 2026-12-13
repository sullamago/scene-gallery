import bpy
from mathutils import Vector

scene = bpy.context.scene

# Remove old camera and lights
for name in ("ReviewCam", "SunLight"):
    old = bpy.data.objects.get(name)
    if old:
        bpy.data.objects.remove(old, do_unlink=True)

# Camera pulled back to see whole 72m tower
cam_data = bpy.data.cameras.new("ReviewCam")
cam = bpy.data.objects.new("ReviewCam", cam_data)
scene.collection.objects.link(cam)
cam.location = (90, -80, 65)
target = Vector((15, 9, 36))
cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
cam_data.type = "PERSP"
cam_data.lens = 40
scene.camera = cam

# Sun light
sun_data = bpy.data.lights.new("SunLight", type="SUN")
sun_data.energy = 2.0
sun_data.angle = 0.1
sun = bpy.data.objects.new("SunLight", sun_data)
scene.collection.objects.link(sun)
sun.rotation_euler = (0.6, -0.5, -0.4)

# World ambient (use existing world or create one)
world = scene.world or bpy.data.worlds.new("ReviewWorld")
scene.world = world
world.color = (0.35, 0.4, 0.5)
if world.use_nodes:
    for node in world.node_tree.nodes:
        if node.type == "BACKGROUND":
            node.inputs["Color"].default_value = (0.35, 0.4, 0.5, 1)
            node.inputs["Strength"].default_value = 0.8

scene.render.engine = "BLENDER_EEVEE"
scene.render.resolution_x = 1000
scene.render.resolution_y = 900
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
from pathlib import Path
scene.render.filepath = str(Path(__file__).resolve().parents[1] / "cad" / "blender_model.png")
bpy.ops.render.render(write_still=True)
print("RENDER DONE")
