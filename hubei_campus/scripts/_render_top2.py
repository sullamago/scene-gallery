"""干净的正交俯视：只留校门 + 行政楼 + 地面，用来判断平行与居中"""
import json
import os

import bpy
from mathutils import Vector

OUT = r"D:\hubei_campus\gate_top_clean.png"
SPEC = os.environ.get("GATE_SPEC") or r"D:\hubei_campus\gate_spec.json"
with open(SPEC, encoding="utf-8") as f:
    spec = json.load(f)
gx, gy = spec["anchor"]

villa = bpy.data.objects.get("osm173043921_行政楼")
if villa is None:
    villa = next((o for o in bpy.data.objects if "行政楼" in o.name), None)
vs = [villa.matrix_world @ v.co for v in villa.data.vertices]
bc = Vector((sum(v.x for v in vs) / len(vs), sum(v.y for v in vs) / len(vs), 0.0))

cx, cy = (gx + bc.x) * 0.5, (gy + bc.y) * 0.5

KEEP = ("Landmark_MainGate", "行政楼", "Ground_Base", "Campus_Boundary_Pad")
for o in bpy.data.objects:
    if o.type in {"LIGHT", "CAMERA"}:
        continue
    o.hide_render = not any(k in o.name for k in KEEP)

scene = bpy.context.scene
cam_data = bpy.data.cameras.new("TopCam2")
cam_data.type = "ORTHO"
cam_data.ortho_scale = 150.0
cam_data.clip_start = 1.0
cam_data.clip_end = 5000.0
cam = bpy.data.objects.new("TopCam2", cam_data)
cam.location = (cx, cy, 800.0)
cam.rotation_euler = (0.0, 0.0, 0.0)
scene.collection.objects.link(cam)
scene.camera = cam

scene.render.engine = "BLENDER_EEVEE"
scene.render.resolution_x = 1100
scene.render.resolution_y = 1000
scene.view_settings.view_transform = "Standard"
try:
    scene.eevee.taa_render_samples = 16
except Exception:
    pass

scene.render.filepath = OUT
bpy.ops.render.render(write_still=True)
print("RENDERED", OUT, os.path.getsize(OUT) // 1024, "KB")
print("GATE", round(gx, 1), round(gy, 1), "BUILDING", round(bc.x, 1), round(bc.y, 1))
