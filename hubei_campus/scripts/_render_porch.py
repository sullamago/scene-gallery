"""入口特写：正交、正对、只框门廊"""
import math
import bpy

OUT = r"D:/hubei_campus/porch_closeup.png"
slab = bpy.data.objects["Landmark_Admin_Slab"]
vs = [slab.matrix_world @ v.co for v in slab.data.vertices]
cx = sum(v.x for v in vs) / len(vs)
cy = sum(v.y for v in vs) / len(vs)
ANG = math.radians(49.0)
nx, ny = -math.sin(ANG), math.cos(ANG)

for o in bpy.data.objects:
    if o.name.startswith("Landmark_MainGate"):
        o.hide_render = True

scene = bpy.context.scene
cam_data = bpy.data.cameras.new("PorchCam")
cam_data.type = "ORTHO"
cam_data.ortho_scale = 44.0
cam_data.clip_start = 1.0
cam_data.clip_end = 5000.0
cam = bpy.data.objects.new("PorchCam", cam_data)
cam.location = (cx + nx * 300, cy + ny * 300, 6.5)
scene.collection.objects.link(cam)
tgt = bpy.data.objects.new("PorchTgt", None)
tgt.location = (cx, cy, 6.5)
scene.collection.objects.link(tgt)
trk = cam.constraints.new(type="TRACK_TO")
trk.target = tgt
trk.track_axis = "TRACK_NEGATIVE_Z"
trk.up_axis = "UP_Y"
scene.camera = cam

scene.render.engine = "BLENDER_EEVEE"
scene.render.resolution_x = 1200
scene.render.resolution_y = 760
scene.view_settings.view_transform = "Standard"
scene.view_settings.look = "None"
try:
    scene.eevee.taa_render_samples = 24
except Exception:
    pass
scene.render.filepath = OUT
bpy.ops.render.render(write_still=True)
print("RENDERED", OUT)
