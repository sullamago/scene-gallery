"""用 Aerial_Camera 渲染一张 EEVEE 校验图到 D:\\hubei_campus\\preview_aerial.png"""
import os

import bpy

OUT = r"D:\hubei_campus\preview_aerial.png"

scene = bpy.context.scene
scene.render.engine = "BLENDER_EEVEE"
scene.render.resolution_x = 1500
scene.render.resolution_y = 1000
scene.render.resolution_percentage = 100
scene.render.film_transparent = False
scene.render.image_settings.file_format = "PNG"

try:
    scene.eevee.taa_render_samples = 16
except Exception:
    pass
scene.view_settings.view_transform = "Standard"
scene.view_settings.look = "None"
scene.view_settings.exposure = 0.0
scene.view_settings.gamma = 1.0
try:
    scene.eevee.use_raytracing = True
    scene.eevee.ray_tracing_options.use_denoise = True
except Exception as e:
    print("raytracing opt:", e)
try:
    scene.eevee.use_shadows = True
except Exception:
    pass

print("CAMERA", scene.camera.name if scene.camera else None)
print("ENGINE", scene.render.engine)
if scene.camera is None:
    raise RuntimeError("场景没有相机")

scene.render.filepath = OUT
bpy.ops.render.render(write_still=True)
print("RENDERED", OUT, os.path.getsize(OUT) // 1024, "KB")
