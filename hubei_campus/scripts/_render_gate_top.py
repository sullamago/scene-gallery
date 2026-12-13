"""大门区域正交俯视：核对两条车道是否压在道路上"""
import json, os
import bpy

OUT = r"D:/hubei_campus/gate_top.png"
SPEC = os.environ.get("GATE_SPEC") or r"D:/hubei_campus/gate_spec.json"
with open(SPEC, encoding="utf-8") as f:
    spec = json.load(f)
gx, gy = spec["anchor"]

scene = bpy.context.scene
cam_data = bpy.data.cameras.new("GateTopCam")
cam_data.type = "ORTHO"
cam_data.ortho_scale = float(os.environ.get("TOP_SCALE", "120"))
cam_data.clip_start = 1.0
cam_data.clip_end = 5000.0
cam = bpy.data.objects.new("GateTopCam", cam_data)
cam.location = (gx, gy, 900.0)
cam.rotation_euler = (0.0, 0.0, 0.0)
scene.collection.objects.link(cam)
scene.camera = cam

scene.render.engine = "BLENDER_EEVEE"
scene.render.resolution_x = 1100
scene.render.resolution_y = 900
scene.view_settings.view_transform = "Standard"
try: scene.eevee.taa_render_samples = 16
except Exception: pass
scene.render.filepath = OUT
bpy.ops.render.render(write_still=True)
print("RENDERED", OUT, os.path.getsize(OUT) // 1024, "KB")
