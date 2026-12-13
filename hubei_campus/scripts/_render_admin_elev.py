"""行政楼正立面（正交、临时隐藏校门），用于和照片比比例"""
import math
import os

import bpy

OUT = r"D:\hubei_campus\admin_elev.png"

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
cam_data = bpy.data.cameras.new("ElevCam")
cam_data.type = "ORTHO"
cam_data.ortho_scale = float(os.environ.get("ELEV_SCALE", "92"))
cam_data.clip_start = 1.0
cam_data.clip_end = 5000.0
cam = bpy.data.objects.new("ElevCam", cam_data)
cam.location = (cx + nx * 500, cy + ny * 500, float(os.environ.get('ELEV_Z', '24')))
scene.collection.objects.link(cam)
target = bpy.data.objects.new("ElevTarget", None)
target.location = (cx, cy, float(os.environ.get('ELEV_Z', '24')))
scene.collection.objects.link(target)
trk = cam.constraints.new(type="TRACK_TO")
trk.target = target
trk.track_axis = "TRACK_NEGATIVE_Z"
trk.up_axis = "UP_Y"
scene.camera = cam

scene.render.engine = "BLENDER_EEVEE"
scene.render.resolution_x = 1200
scene.render.resolution_y = 820
scene.view_settings.view_transform = "Standard"
scene.view_settings.look = "None"
try:
    scene.eevee.taa_render_samples = 24
    scene.eevee.use_raytracing = True
except Exception:
    pass

scene.render.filepath = OUT
bpy.ops.render.render(write_still=True)
print("RENDERED", OUT, os.path.getsize(OUT) // 1024, "KB")
