import bpy

m = bpy.data.materials.new("TEST_X")
m.use_nodes = True
b = [n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"][0]

names = [i.name for i in b.inputs]
print("INPUT_NAMES:", names)

b.inputs["Metallic"].default_value = 0.55
b.inputs["Roughness"].default_value = 0.33
print("READBACK metal=", b.inputs["Metallic"].default_value,
      "rough=", b.inputs["Roughness"].default_value)

# also check existing materials' real values
for mn in ("M_Frame_Grey", "M_Glass_Blue"):
    mat = bpy.data.materials.get(mn)
    if not mat:
        continue
    bb = [n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"][0]
    print(mn, "metal=", round(bb.inputs["Metallic"].default_value, 3),
          "rough=", round(bb.inputs["Roughness"].default_value, 3))

bpy.data.materials.remove(m)
