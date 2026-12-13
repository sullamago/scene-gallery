import bpy
from mathutils import Vector

scene = bpy.context.scene

# Hide external walls to reveal structure
for name in ("EXT_WALLS", "INT_WALLS_L1-L3", "INT_WALLS_L4-L15", "INT_WALLS_L16-L20"):
    obj = bpy.data.objects.get(name)
    if obj:
        obj.hide_render = True

# Enable material colors
for obj in bpy.data.objects:
    if obj.type == "MESH" and obj.data.materials:
        mat = obj.data.materials[0]
        mat.use_nodes = True
        principled = mat.node_tree.nodes.get("Principled BSDF")
        if principled:
            c = mat.diffuse_color
            principled.inputs["Base Color"].default_value = (c[0], c[1], c[2], 1)

# Hide slabs partially? Keep them - they show floors clearly
cam = bpy.data.objects.get("ReviewCam")
cam.location = (70, -60, 55)
target = Vector((15, 9, 36))
cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
cam.data.lens = 38

from pathlib import Path
scene.render.filepath = str(Path(__file__).resolve().parents[1] / "cad" / "blender_structure.png")
bpy.ops.render.render(write_still=True)
print("STRUCTURE RENDER DONE")
