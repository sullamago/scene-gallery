"""连廊特写：机位与门洞同高，模拟照片视角"""
import math
import bpy

OUT = r"D:/hubei_campus/connector_view.png"
CX, CY = -258.7, 105.6         # 连廊中心（builder 输出）
ANG = math.radians(-135.3)     # 连廊轴向（垂直行政楼山墙）
DIST = 27.0
EYE = 5.0

# 朝外法向取指向街道的一侧（NW），否则相机落到行政楼里
nx_, ny_ = math.cos(ANG + math.pi * 0.5), math.sin(ANG + math.pi * 0.5)

scene = bpy.context.scene
for o in bpy.data.objects:
    if o.name.startswith("Landmark_MainGate"):
        o.hide_render = True

tgt = bpy.data.objects.new("ConnT", None)
tgt.location = (CX, CY, 5.5)
scene.collection.objects.link(tgt)

cam_data = bpy.data.cameras.new("ConnCam")
cam_data.lens = 35.0
cam_data.clip_start = 0.5
cam_data.clip_end = 4000.0
cam = bpy.data.objects.new("ConnCam", cam_data)
cam.location = (CX + nx_ * DIST, CY + ny_ * DIST, EYE)
trk = cam.constraints.new(type="TRACK_TO"); trk.target = tgt
trk.track_axis = "TRACK_NEGATIVE_Z"; trk.up_axis = "UP_Y"
scene.collection.objects.link(cam)
scene.camera = cam

scene.render.engine = "BLENDER_EEVEE"
scene.render.resolution_x = 1000
scene.render.resolution_y = 900
scene.view_settings.view_transform = "Standard"
scene.view_settings.look = "None"
try: scene.eevee.taa_render_samples = 24
except Exception: pass
scene.render.filepath = OUT
bpy.ops.render.render(write_still=True)
print("RENDERED", OUT)
