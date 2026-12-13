import bpy
from mathutils import Vector

scene = bpy.context.scene

slabs = bpy.data.objects.get("SLABS")
if slabs:
    slabs.hide_render = True
for name in ("EXT_WALLS", "INT_WALLS_A", "INT_WALLS_B", "INT_WALLS_LOBBY"):
    obj = bpy.data.objects.get(name)
    if obj:
        obj.hide_render = False

floor = 7
z_top = (floor + 1) * 3.6
z_bot = floor * 3.6

cam_data = bpy.data.cameras.new("PlanCam")
cam = bpy.data.objects.new("PlanCam", cam_data)
scene.collection.objects.link(cam)
cam.location = (15, 9, 100)
cam.rotation_euler = (Vector((15, 9, 0)) - cam.location).to_track_quat("-Z", "Y").to_euler()
cam_data.type = "ORTHO"
cam_data.ortho_scale = 37
cam_data.clip_start = 100 - z_top + 0.15
cam_data.clip_end = 100 - z_bot + 0.1
scene.camera = cam

scene.render.engine = "BLENDER_WORKBENCH"
shading = scene.display.shading
shading.light = "FLAT"
shading.color_type = "SINGLE"
shading.single_color = (0.15, 0.18, 0.22)
shading.show_shadows = False
shading.show_cavity = False
shading.background_type = "VIEWPORT"
shading.background_color = (1, 1, 1)

scene.render.resolution_x = 1100
scene.render.resolution_y = 700
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
from pathlib import Path
scene.render.filepath = str(Path(__file__).resolve().parents[1] / "cad" / "blender_floorplan.png")
bpy.ops.render.render(write_still=True)
print("FLOORPLAN DONE floor8")
