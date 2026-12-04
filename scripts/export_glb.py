import bpy

scene = bpy.context.scene

# Restore all objects visible for export
for obj in bpy.data.objects:
    if obj.type == "MESH":
        obj.hide_render = False

# Ensure materials use nodes with correct Base Color (glTF reads Principled BSDF)
for obj in bpy.data.objects:
    if obj.type != "MESH" or not obj.data.materials:
        continue
    mat = obj.data.materials[0]
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    bsdf = nodes.get("Principled BSDF")
    if bsdf is None:
        for n in nodes:
            if n.type == "BSDF_PRINCIPLED":
                bsdf = n
                break
    if bsdf:
        c = mat.diffuse_color
        bsdf.inputs["Base Color"].default_value = (c[0], c[1], c[2], 1)
        bsdf.inputs["Roughness"].default_value = 0.8
        bsdf.inputs["Metallic"].default_value = 0.0

# Remove cameras/lights so GLB contains only geometry
for obj in list(bpy.data.objects):
    if obj.type in ("CAMERA", "LIGHT"):
        bpy.data.objects.remove(obj, do_unlink=True)

# glTF export axes: Blender Z-up -> Three.js Y-up automatically handled by exporter
import os
desktop = os.path.join(os.path.expanduser("~"), "Desktop")
path = os.path.join(desktop, "building_20f.glb")
bpy.ops.export_scene.gltf(
    filepath=path,
    export_format="GLB",
    use_selection=False,
    export_apply=True,
    export_yup=True,
    export_materials="EXPORT",
)
size = os.path.getsize(path)
print("GLB EXPORTED", path, size, "bytes")
