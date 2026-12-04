import bpy

# Restore full visibility
for name in ("EXT_WALLS", "INT_WALLS_A", "INT_WALLS_B", "INT_WALLS_LOBBY"):
    obj = bpy.data.objects.get(name)
    if obj:
        obj.hide_render = False

import os
desktop = os.path.join(os.path.expanduser("~"), "Desktop")
path = os.path.join(desktop, "building_20f.blend")
bpy.ops.wm.save_as_mainfile(filepath=path)
print("SAVED", path)
