"""探针 2：远端 Blender 机器的可写目录、路径约定、视口状态"""
import os
import sys

import bpy

print("PYTHON", sys.version.split()[0])
print("TEMP", os.environ.get("TEMP"))
print("USERPROFILE", os.environ.get("USERPROFILE"))
print("CWD", os.getcwd())

candidates = [
    os.path.join(os.environ.get("TEMP", ""), "hubei_campus"),
    r"D:\hubei_campus",
    r"C:\Users\Administrator\hubei_campus",
]
for path in candidates:
    if not path or len(path) < 6:
        continue
    try:
        os.makedirs(path, exist_ok=True)
        probe = os.path.join(path, "_probe.txt")
        with open(probe, "w", encoding="utf-8") as f:
            f.write("ok")
        free_gb = None
        try:
            import shutil

            free_gb = round(shutil.disk_usage(path).free / 1e9, 1)
        except Exception:
            pass
        print(f"WRITABLE {path} free={free_gb} GB")
        os.remove(probe)
    except Exception as e:
        print(f"NOT-WRITABLE {path}: {type(e).__name__}: {e}")

print("SCENE", bpy.context.scene.name, "engine", bpy.context.scene.render.engine)
print("COLLECTIONS", [c.name for c in bpy.data.collections])

try:
    area_types = [a.type for a in bpy.context.screen.areas] if bpy.context.screen else []
except Exception:
    area_types = "no screen"
print("AREAS", area_types)
