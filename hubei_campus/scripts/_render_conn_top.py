"""俯视：看两条连廊是否都接到两侧教学楼"""
import bpy

OUT = r"D:/hubei_campus/conn_top.png"
slab = bpy.data.objects["Landmark_Admin_Slab"]
vs = [slab.matrix_world @ v.co for v in slab.data.vertices]
cx = sum(v.x for v in vs) / len(vs)
cy = sum(v.y for v in vs) / len(vs)

scene = bpy.context.scene
cam_data = bpy.data.cameras.new("ConnTop")
cam_data.type = "ORTHO"
cam_data.ortho_scale = 150.0
cam_data.clip_start = 1.0
cam_data.clip_end = 4000.0
cam = bpy.data.objects.new("ConnTop", cam_data)
cam.location = (cx, cy, 600.0)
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
print("RENDERED", OUT)
