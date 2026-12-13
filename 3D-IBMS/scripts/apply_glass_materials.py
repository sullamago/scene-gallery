import bpy

def get_bsdf(mat):
    for n in mat.node_tree.nodes:
        if n.type == "BSDF_PRINCIPLED":
            return n
    return None

def make_material(name, color, metallic, roughness, transmission=0.0, alpha=1.0, ior=1.45):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    # clear extra nodes, keep BSDF + output
    for nd in list(nt.nodes):
        if nd.type not in ("BSDF_PRINCIPLED", "OUTPUT_MATERIAL"):
            nt.nodes.remove(nd)
    bsdf = get_bsdf(mat)
    bsdf.inputs["Base Color"].default_value = (color[0], color[1], color[2], 1)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Transmission Weight" in bsdf.inputs:
        bsdf.inputs["Transmission Weight"].default_value = transmission
    bsdf.inputs["Alpha"].default_value = alpha
    if "IOR" in bsdf.inputs:
        bsdf.inputs["IOR"].default_value = ior
    mat.diffuse_color = (color[0], color[1], color[2], alpha)
    # viewport / eevee blend settings
    try:
        if transmission > 0 or alpha < 1:
            mat.blend_method = "BLEND"
            mat.use_backface_culling = False
    except Exception:
        pass
    return mat

# --- Material palette: white frame + glass ---
FRAME_COLOR = (0.95, 0.95, 0.95)      # white aluminium frame
GLASS_COLOR = (0.88, 0.94, 1.0)        # near-white cool glass

mat_frame = make_material("M_Frame_White", FRAME_COLOR, 0.25, 0.35, transmission=0.0, alpha=1.0)
mat_glass = make_material("M_Glass_Clear", GLASS_COLOR, 0.0, 0.05, transmission=0.92, alpha=0.28, ior=1.45)
mat_glass_floor = make_material("M_Glass_Floor", (0.9, 0.93, 0.96), 0.0, 0.18, transmission=0.85, alpha=0.35)
mat_white_wall = make_material("M_Wall_White", (0.97, 0.97, 0.97), 0.0, 0.45, transmission=0.0, alpha=1.0)

ASSIGN = {
    "COLUMNS": mat_frame,
    "BEAMS": mat_frame,
    "EXT_WALLS": mat_glass,        # glass curtain wall (white-tinted)
    "CORE_SHELL": mat_glass,
    "CORE_LIFT": mat_glass,
    "CORE_STAIR": mat_glass,
    "CORE_STAIR_TREADS": mat_glass,
    "CORE_RISER": mat_glass,
    "SLABS": mat_glass_floor,
    "INT_WALLS_A": mat_glass,
    "INT_WALLS_B": mat_glass,
    "INT_WALLS_LOBBY": mat_glass,
}

for obj in bpy.data.objects:
    if obj.type != "MESH":
        continue
    mat = ASSIGN.get(obj.name)
    if not mat:
        continue
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    print("ASSIGNED", obj.name, "->", mat.name)

print("GLASS MATERIALS DONE")
