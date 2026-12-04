import bpy
import os

# make sure every generated part is visible again before saving
for obj in bpy.data.objects:
    if obj.type == "MESH":
        obj.hide_render = False

desktop = os.path.join(os.path.expanduser("~"), "Desktop")
path = os.path.join(desktop, "building_20f_final.blend")
bpy.ops.wm.save_as_mainfile(filepath=path)

size = os.path.getsize(path)
print("SAVED", path, size, "bytes")
print("OBJECTS", [(o.name, len(o.data.vertices) if o.type == "MESH" else 0)
                  for o in bpy.data.objects])
