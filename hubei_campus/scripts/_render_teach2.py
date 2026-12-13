"""二号教学楼正面机位（自动求正面那条边）"""
import json
import math
import os

import bpy

OUT = r"D:\hubei_campus\teach2_view.png"
DATA = os.environ.get("CAMPUS_DATASET") or r"D:\hubei_campus\hubei_university_campus.json"
GX, GY = -282.2, 178.2

with open(DATA, encoding="utf-8") as f:
    ds = json.load(f)
b = next(x for x in ds["buildings"] if x["display_name"] == "二号教学楼")
ring = [list(p) for p in b["outer_ring_xy"]]

s_area = 0.0
for i in range(len(ring)):
    x1, y1 = ring[i]
    x2, y2 = ring[(i + 1) % len(ring)]
    s_area += x1 * y2 - x2 * y1
if s_area < 0:
    ring.reverse()

edges = []
for i in range(len(ring)):
    x1, y1 = ring[i]
    x2, y2 = ring[(i + 1) % len(ring)]
    L = math.hypot(x2 - x1, y2 - y1)
    if L < 5:
        continue
    a = math.atan2(y2 - y1, x2 - x1)
    nx_, ny_ = math.sin(a), -math.cos(a)   # 逆时针多边形外法线
    edges.append((L, a, nx_, ny_, (x1 + x2) * 0.5, (y1 + y2) * 0.5))

cand = [e for e in edges if e[0] >= 18.0] or edges
front = max(cand, key=lambda e: e[0] * ((e[2] * (GX - e[4]) + e[3] * (GY - e[5]))
                                        / (math.hypot(GX - e[4], GY - e[5]) or 1.0)))
L, a, nx_, ny_, mx, my = front
print("FRONT edge", round(L, 1), "m  angle", round(math.degrees(a), 1))

SPEC = os.environ.get("TEACH2_SPEC") or r"D://hubei_campus//teach2_spec.json"
with open(SPEC, encoding="utf-8") as _f:
    _sp = json.load(_f)
mx, my = _sp["mid"]; nx_, ny_ = _sp["normal"]
DIST = float(os.environ.get("T2_DIST", "78"))
EYE = float(os.environ.get("T2_EYE", "26"))
LENS = float(os.environ.get("T2_LENS", "42"))
YAW = float(os.environ.get("T2_YAW", "6"))

yaw = math.radians(YAW)
dx = math.cos(yaw) * nx_ - math.sin(yaw) * ny_
dy = math.sin(yaw) * nx_ + math.cos(yaw) * ny_

scene = bpy.context.scene
for o in bpy.data.objects:
    if o.name.startswith("Landmark_MainGate"):
        o.hide_render = True

tgt = bpy.data.objects.new("T2Target", None)
tgt.location = (mx, my, 9.0)
scene.collection.objects.link(tgt)

cam_data = bpy.data.cameras.new("T2Cam")
cam_data.lens = LENS
cam_data.clip_start = 0.5
cam_data.clip_end = 8000.0
cam = bpy.data.objects.new("T2Cam", cam_data)
cam.location = (mx + dx * DIST, my + dy * DIST, EYE)
trk = cam.constraints.new(type="TRACK_TO")
trk.target = tgt
trk.track_axis = "TRACK_NEGATIVE_Z"
trk.up_axis = "UP_Y"
scene.collection.objects.link(cam)
scene.camera = cam

scene.render.engine = "BLENDER_EEVEE"
scene.render.resolution_x = 1200
scene.render.resolution_y = 900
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
