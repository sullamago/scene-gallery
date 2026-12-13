"""从校外街上拍一张正门，机位对齐照片：站在门前约 58m、离地 7m 看向门顶。"""
import math
import os

import bpy

OUT = r"D:\hubei_campus\gate_view.png"

import json
_SPEC = os.environ.get("GATE_SPEC") or r"D://hubei_campus//gate_spec.json"
with open(_SPEC, encoding="utf-8") as _f:
    _s = json.load(_f)
GX, GY = _s["anchor"]
FX, FY = _s["facing"]             # 门脸朝外的单位向量（由 builder 算出）
DIST = float(os.environ.get("GATE_DIST", "88"))
EYE = float(os.environ.get("GATE_EYE", "3.0"))

scene = bpy.context.scene

target = bpy.data.objects.new("GateCamTarget", None)
target.location = (GX, GY, 7.5)
scene.collection.objects.link(target)

cam_data = bpy.data.cameras.new("GateCam")
cam_data.lens = 28.0
cam_data.clip_start = 0.5
cam_data.clip_end = 8000.0
cam = bpy.data.objects.new("GateCam", cam_data)
cam.location = (GX + FX * DIST, GY + FY * DIST, EYE)
trk = cam.constraints.new(type="TRACK_TO")
trk.target = target
trk.track_axis = "TRACK_NEGATIVE_Z"
trk.up_axis = "UP_Y"
scene.collection.objects.link(cam)
scene.camera = cam

scene.render.engine = "BLENDER_EEVEE"
scene.render.resolution_x = 1400
scene.render.resolution_y = 1000
scene.render.image_settings.file_format = "PNG"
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
print("CAM", tuple(round(v, 1) for v in cam.location))
