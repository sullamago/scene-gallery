"""行政楼（行知楼）背面机位"""
import math, os
import bpy

OUT = r"D:/hubei_campus/admin_back.png"
slab = bpy.data.objects["Landmark_Admin_Slab"]
vs = [slab.matrix_world @ v.co for v in slab.data.vertices]
cx = sum(v.x for v in vs) / len(vs)
cy = sum(v.y for v in vs) / len(vs)

ANG = math.radians(49.0)
# 背面法向：与正立面相反（正立面朝 NW）
# 正立面朝 NW(-0.755,0.655)，背面朝东南 = (sin, -cos)
bx, by_ = math.sin(ANG), -math.cos(ANG)

DIST = float(os.environ.get("BK_DIST", "34"))
EYE = float(os.environ.get("BK_EYE", "5.5"))
LENS = float(os.environ.get("BK_LENS", "42"))

scene = bpy.context.scene
for o in bpy.data.objects:
    if o.name.startswith("Landmark_MainGate"):
        o.hide_render = True

tgt = bpy.data.objects.new("BkT", None)
tgt.location = (cx, cy, 5.5)
scene.collection.objects.link(tgt)

cam_data = bpy.data.cameras.new("BkCam")
cam_data.type = "ORTHO"
cam_data.ortho_scale = float(os.environ.get("BK_SCALE", "44"))
cam_data.clip_start = 0.2
cam_data.clip_end = 6000.0
cam = bpy.data.objects.new("BkCam", cam_data)
YAW = math.radians(float(os.environ.get("BK_YAW", "0")))
dx = math.cos(YAW) * bx - math.sin(YAW) * by_
dy = math.sin(YAW) * bx + math.cos(YAW) * by_
cam.location = (cx + dx * DIST, cy + dy * DIST, EYE)
trk = cam.constraints.new(type="TRACK_TO"); trk.target = tgt
trk.track_axis = "TRACK_NEGATIVE_Z"; trk.up_axis = "UP_Y"
scene.collection.objects.link(cam)
scene.camera = cam

scene.render.engine = "BLENDER_EEVEE"
scene.render.resolution_x = 1200
scene.render.resolution_y = 900
scene.view_settings.view_transform = "Standard"
scene.view_settings.look = "None"
try: scene.eevee.taa_render_samples = 24
except Exception: pass
scene.render.filepath = OUT
bpy.ops.render.render(write_still=True)
print("RENDERED", OUT)
