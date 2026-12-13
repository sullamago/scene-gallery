import bpy

SPEC = {
    "M_Frame_Grey": dict(metal=0.05, rough=0.62, alpha=1.0),
    "M_Glass_Blue": dict(metal=0.10, rough=0.15, alpha=0.72),
    "M_Slab_Blue": dict(metal=0.08, rough=0.18, alpha=0.55),
    "M_TopLight": dict(metal=0.0, rough=0.30, alpha=1.0),
}

for name, spec in SPEC.items():
    mat = bpy.data.materials.get(name)
    if not mat:
        print("MISSING", name)
        continue
    if not mat.use_nodes:
        mat.use_nodes = True
    b = None
    for n in mat.node_tree.nodes:
        if n.type == "BSDF_PRINCIPLED":
            b = n
            break
    if not b:
        print("NO_BSDF", name)
        continue
    b.inputs["Metallic"].default_value = spec["metal"]
    b.inputs["Roughness"].default_value = spec["rough"]
    b.inputs["Alpha"].default_value = spec["alpha"]
    print("SET", name,
          "metal=", round(b.inputs["Metallic"].default_value, 3),
          "rough=", round(b.inputs["Roughness"].default_value, 3))

print("FIX DONE")
