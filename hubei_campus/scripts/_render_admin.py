"""行政楼正面机位：模拟照片的压缩透视（长焦、略仰）"""
import json
import math
import os

import bpy
from mathutils import Vector

OUT = r"D:\hubei_campus\admin_view.png"

villa = next((o for o in bpy.data.objects if "行政楼" in o.name and o.type == "MESH"
              and o.name.startswith("Landmark_Admin") is False), None)
if villa is None:
    # 精模已经替换掉白膜，用 Slab 反推中心
    slab = bpy.data.objects["Landmark_Admin_Slab"]
    vs = [slab.matrix_world @ v.co for v in slab.data.vertices]
    cx = sum(v.x for v in vs) / len(vs)
    cy = sum(v.y for v in vs) / len(vs)
else:
    vs = [villa.matrix_world @ v.co for v in villa.data.vertices]
    cx = sum(v.x for v in vs) / len(vs)
    cy = sum(v.y for v in vs) / len(vs)

ANG = math.radians(49.0)
nx, ny = -math.sin(ANG), math.cos(ANG)     # 正立面法向（朝大门）
DIST = float(os.environ.get("ADMIN_DIST", "165"))
EYE = float(os.environ.get("ADMIN_EYE", "16"))
LENS = float(os.environ.get("ADMIN_LENS", "70"))
YAW_DEG = float(os.environ.get("ADMIN_YAW", "18"))

scene = bpy.context.scene
target = bpy.data.objects.new("AdminCamTarget", None)
target.location = (cx, cy, 22.0)
scene.collection.objects.link(target)

cam_data = bpy.data.cameras.new("AdminCam")
cam_data.lens = LENS
cam_data.clip_start = 0.5
cam_data.clip_end = 8000.0
cam = bpy.data.objects.new("AdminCam", cam_data)
yaw = math.radians(YAW_DEG)
dx = math.cos(yaw) * nx - math.sin(yaw) * ny
dy = math.sin(yaw) * nx + math.cos(yaw) * ny
cam.location = (cx + dx * DIST, cy + dy * DIST, EYE)
trk = cam.constraints.new(type="TRACK_TO")
trk.target = target
trk.track_axis = "TRACK_NEGATIVE_Z"
trk.up_axis = "UP_Y"
scene.collection.objects.link(cam)
scene.camera = cam

scene.render.engine = "BLENDER_EEVEE"
scene.render.resolution_x = 1200
scene.render.resolution_y = 1000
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
print("CAM", tuple(round(v, 1) for v in cam.location), "TARGET", (round(cx, 1), round(cy, 1)))
