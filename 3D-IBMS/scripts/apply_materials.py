import bpy

# PBR material definitions for realistic bare-shell concrete building
# (base_color_rgb, metallic, roughness)
MATERIALS = {
    "COLUMNS":        ((0.58, 0.59, 0.60), 0.0, 0.85),   # fair-faced concrete column
    "BEAMS":          ((0.55, 0.56, 0.58), 0.0, 0.88),   # concrete beam
    "SLABS":          ((0.68, 0.68, 0.69), 0.0, 0.92),   # floor slab
    "EXT_WALLS":      ((0.74, 0.75, 0.76), 0.0, 0.90),   # exterior wall
    "CORE_SHELL":     ((0.62, 0.63, 0.64), 0.0, 0.87),   # core shear wall
    "CORE_LIFT":      ((0.62, 0.63, 0.64), 0.0, 0.87),
    "CORE_STAIR":     ((0.62, 0.63, 0.64), 0.0, 0.87),
    "CORE_STAIR_TREADS": ((0.72, 0.72, 0.70), 0.0, 0.90),
    "CORE_RISER":     ((0.62, 0.63, 0.64), 0.0, 0.87),
    "INT_WALLS_LOBBY": ((0.80, 0.79, 0.76), 0.0, 0.95),  # lobby plaster
    "INT_WALLS_A":    ((0.78, 0.78, 0.77), 0.0, 0.95),   # partition A
    "INT_WALLS_B":    ((0.78, 0.78, 0.77), 0.0, 0.95),   # partition B
}

def get_bsdf(mat):
    nodes = mat.node_tree.nodes
    bsdf = nodes.get("Principled BSDF")
    if bsdf is None:
        for n in nodes:
            if n.type == "BSDF_PRINCIPLED":
                return n
    return bsdf

# Procedural concrete texture via noise -> bump + base color variation
def add_concrete_texture(mat, scale=8.0, strength=0.15):
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = get_bsdf(mat)
    if not bsdf:
        return
    noise = nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = scale
    noise.inputs["Detail"].default_value = 3.0
    noise.inputs["Roughness"].default_value = 0.7
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = strength
    bump.inputs["Distance"].default_value = 0.02
    links.new(noise.outputs["Fac"], bump.inputs["Height"])
    links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

for obj in bpy.data.objects:
    if obj.type != "MESH":
        continue
    name = obj.name
    if name not in MATERIALS:
        continue
    rgb, metallic, roughness = MATERIALS[name]

    mat = bpy.data.materials.new(name + "_PBR")
    mat.use_nodes = True
    bsdf = get_bsdf(mat)
    bsdf.inputs["Base Color"].default_value = (rgb[0], rgb[1], rgb[2], 1)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    mat.diffuse_color = (rgb[0], rgb[1], rgb[2], 1)

    # concrete micro-texture for structural elements
    if name in ("COLUMNS", "BEAMS", "SLABS", "EXT_WALLS", "CORE_WALLS"):
        add_concrete_texture(mat, scale=12.0, strength=0.12)

    obj.data.materials.clear()
    obj.data.materials.append(mat)

# Glass material for elevator shafts (subset of core geometry by separate object not available;
# keep core as concrete but slightly smoother to suggest lift lobby)
print("MATERIALS APPLIED", len(bpy.data.materials))
for o in bpy.data.objects:
    if o.type == "MESH":
        print(" ", o.name, "->", o.data.materials[0].name if o.data.materials else "NONE")
