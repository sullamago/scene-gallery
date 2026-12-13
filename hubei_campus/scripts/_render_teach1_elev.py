"""二号教学楼正立面（正交）：机位来自 teach1_spec.json"""
import json, math, os
import bpy

OUT = r"D:/hubei_campus/teach1_elev.png"
SPEC = os.environ.get("TEACH2_SPEC") or r"D:/hubei_campus/teach1_spec.json"
with open(SPEC, encoding="utf-8") as f:
    sp = json.load(f)
mx, my = sp["mid"]; nx_, ny_ = sp["normal"]

for o in bpy.data.objects:
    if o.name.startswith("Landmark_MainGate"):
        o.hide_render = True

scene = bpy.context.scene
cam_data = bpy.data.cameras.new("T1Elev")
cam_data.type = "ORTHO"
cam_data.ortho_scale = float(os.environ.get("ELEV_SCALE", "70"))
cam_data.clip_start = 0.2
cam_data.clip_end = 5000.0
cam = bpy.data.objects.new("T1Elev", cam_data)
cam.location = (mx + nx_ * 8.0, my + ny_ * 8.0, 12.0)
scene.collection.objects.link(cam)
tgt = bpy.data.objects.new("T1ElevT", None)
tgt.location = (mx, my, 12.0)
scene.collection.objects.link(tgt)
trk = cam.constraints.new(type="TRACK_TO"); trk.target = tgt
trk.track_axis = "TRACK_NEGATIVE_Z"; trk.up_axis = "UP_Y"
scene.camera = cam

scene.render.engine = "BLENDER_EEVEE"
scene.render.resolution_x = 1200
scene.render.resolution_y = 780
scene.view_settings.view_transform = "Standard"
scene.view_settings.look = "None"
try: scene.eevee.taa_render_samples = 24
except Exception: pass
scene.render.filepath = OUT
bpy.ops.render.render(write_still=True)
print("RENDERED", OUT, os.path.getsize(OUT) // 1024, "KB")
