import bpy

def get_bsdf(mat):
    for n in mat.node_tree.nodes:
        if n.type == "BSDF_PRINCIPLED":
            return n
    return None


def set_pbr(mat, base, metallic, roughness, alpha=1.0,
            emission=None, emission_strength=0.0, blend=False):
    mat.use_nodes = True
    nt = mat.node_tree
    for nd in list(nt.nodes):
        if nd.type not in ("BSDF_PRINCIPLED", "OUTPUT_MATERIAL"):
            nt.nodes.remove(nd)
    b = get_bsdf(mat)
    b.inputs["Base Color"].default_value = (base[0], base[1], base[2], 1.0)
    b.inputs["Metallic"].default_value = metallic
    b.inputs["Roughness"].default_value = roughness
    b.inputs["Alpha"].default_value = alpha
    if emission is not None:
        if "Emission Color" in b.inputs:
            b.inputs["Emission Color"].default_value = (emission[0], emission[1], emission[2], 1.0)
        if "Emission Strength" in b.inputs:
            b.inputs["Emission Strength"].default_value = emission_strength
    if blend:
        try:
            mat.blend_method = 'BLEND'
        except Exception:
            pass
        try:
            mat.surface_render_method = 'BLENDED'
        except Exception:
            pass
    mat.diffuse_color = (base[0], base[1], base[2], alpha)
    return mat


# ---- remove old versions so material names stay clean ----
for _nm in ("M_Frame_Grey", "M_Glass_Blue", "M_Slab_Blue", "M_TopLight"):
    for _m in list(bpy.data.materials):
        if _m.name == _nm or _m.name.startswith(_nm + "."):
            bpy.data.materials.remove(_m)

# ---- materials (values baked into glTF) ----
mat_frame = bpy.data.materials.new("M_Frame_Grey")
set_pbr(mat_frame, (0.300, 0.330, 0.370), 0.05, 0.62, 1.0,
        (0.140, 0.163, 0.190), 0.5)
# apply PBR values after node reset so exporter sees them
_b = get_bsdf(mat_frame)
_b.inputs["Metallic"].default_value = 0.05
_b.inputs["Roughness"].default_value = 0.62

mat_glass = bpy.data.materials.new("M_Glass_Blue")
set_pbr(mat_glass, (0.071, 0.227, 0.447), 0.10, 0.15, 0.72,
        (0.227, 0.608, 0.961), 1.8, blend=True)

mat_slab = bpy.data.materials.new("M_Slab_Blue")
set_pbr(mat_slab, (0.106, 0.290, 0.525), 0.08, 0.18, 0.55,
        (0.290, 0.686, 1.0), 2.2, blend=True)

mat_toplight = bpy.data.materials.new("M_TopLight")
set_pbr(mat_toplight, (0.05, 0.10, 0.15), 0.0, 0.30, 1.0,
        (0.13, 0.91, 1.0), 4.0)

ASSIGN = {
    "COLUMNS": mat_frame,
    "BEAMS": mat_frame,
    "EXT_WALLS": mat_glass,
    "CORE_WALLS": mat_glass,
    "INT_WALLS_A": mat_glass,
    "INT_WALLS_B": mat_glass,
    "INT_WALLS_LOBBY": mat_glass,
    "SLABS": mat_slab,
}

for obj in bpy.data.objects:
    if obj.type == "MESH" and obj.name in ASSIGN:
        obj.data.materials.clear()
        obj.data.materials.append(ASSIGN[obj.name])
        print("MAT", obj.name, "->", ASSIGN[obj.name].name)

# ---- top light bands (new geometry) ----
old = bpy.data.objects.get("TOP_LIGHT")
if old:
    bpy.data.objects.remove(old, do_unlink=True)

verts, faces = [], []


def box(v, f, x0, y0, z0, x1, y1, z1):
    b = len(v)
    v.extend([(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
              (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)])
    f.extend([(b, b+1, b+2, b+3), (b+4, b+5, b+6, b+7),
              (b, b+1, b+5, b+4), (b+1, b+2, b+6, b+5),
              (b+2, b+3, b+7, b+6), (b+3, b, b+4, b+7)])


T = 0.30
X1, Y1 = 30.0, 18.0

def ring(z0, z1, t=T):
    box(verts, faces, 0, 0, z0, X1, t, z1)
    box(verts, faces, 0, Y1 - t, z0, X1, Y1, z1)
    box(verts, faces, 0, t, z0, t, Y1 - t, z1)
    box(verts, faces, X1 - t, t, z0, X1, Y1 - t, z1)

# Single parapet band only. Starts at 72.05 so it never shares a plane with
# the column tops (z=72.0) or the exterior wall faces -> no z-fighting.
ring(72.05, 72.90, t=0.42)

me = bpy.data.meshes.new("TOP_LIGHT_mesh")
me.from_pydata(verts, [], faces)
me.update()
obj = bpy.data.objects.new("TOP_LIGHT", me)
bpy.context.collection.objects.link(obj)
me.materials.append(mat_toplight)
print("TOP_LIGHT verts", len(verts), "faces", len(faces))

print("FINALIZE DONE")
