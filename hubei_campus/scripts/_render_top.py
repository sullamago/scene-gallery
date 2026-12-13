"""正交俯视图：只看校门与行政楼是否平行（无透视畸变）"""
import json
import os

import bpy
from mathutils import Vector

OUT = r"D:\hubei_campus\gate_top.png"
SPEC = os.environ.get("GATE_SPEC") or r"D:\hubei_campus\gate_spec.json"
with open(SPEC, encoding="utf-8") as f:
    spec = json.load(f)

gx, gy = spec["anchor"]
# 行政楼中心
villa = bpy.data.objects.get("osm173043921_行政楼")
if villa is None:
    villa = next((o for o in bpy.data.objects if "行政楼" in o.name), None)
if villa:
    # 注意：挤出生成的对象原点在全局 (0,0)，不能取 matrix_world.translation，要用顶点质心
    vs = [villa.matrix_world @ v.co for v in villa.data.vertices]
    center = Vector((sum(v.x for v in vs) / len(vs), sum(v.y for v in vs) / len(vs), 0.0))
else:
    center = Vector((gx, gy, 0.0))
print("GATE", round(gx, 1), round(gy, 1), "BUILDING", round(center.x, 1), round(center.y, 1))

cx = (gx + center.x) * 0.5
cy = (gy + center.y) * 0.5

scene = bpy.context.scene
cam_data = bpy.data.cameras.new("TopCam")
cam_data.type = "ORTHO"
cam_data.ortho_scale = 230.0
cam_data.clip_start = 1.0
cam_data.clip_end = 5000.0
cam = bpy.data.objects.new("TopCam", cam_data)
cam.location = (cx, cy, 900.0)
cam.rotation_euler = (0.0, 0.0, 0.0)  # 正上方、朝 -Z，+Y 朝屏幕上方
scene.collection.objects.link(cam)
scene.camera = cam

scene.render.engine = "BLENDER_EEVEE"
scene.render.resolution_x = 1100
scene.render.resolution_y = 900
scene.view_settings.view_transform = "Standard"
try:
    scene.eevee.taa_render_samples = 16
except Exception:
    pass

scene.render.filepath = OUT
bpy.ops.render.render(write_still=True)
print("RENDERED", OUT, os.path.getsize(OUT) // 1024, "KB")
